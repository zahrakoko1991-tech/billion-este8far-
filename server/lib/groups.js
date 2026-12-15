// Groups: create, edit, join, leave, delete, roles, requests, invitations,
// member lists, activity and statistics.
//
// Authorization model (enforced on the server; the UI only hides buttons):
//   owner  – everything in the group, including transfer and role changes
//   admin  – decides requests and invitations, removes plain members, edits
//            name/description/goal. Cannot change roles, visibility, join mode,
//            the invite code, or touch the owner.
//   member – sees members, activity and stats; contributes; may leave.
//   non-member – gets 404 for a group they cannot see (private groups are
//            invisible), never 403, so the existence of a group is not revealed.
//
// Every role check and its write happen in the same SQLite transaction, so a
// concurrent role change cannot slip between the check and the change.

import crypto from 'node:crypto'
import { getDb, tx } from '../db.js'
import { groupDetail, listGroupsFor, invalidateCommunityCache } from './queries.js'
import { areFriends, isBlockedEither, publicLabel } from './social.js'
import { notify } from './notify.js'
import { refFor, resolveRef } from './refs.js'

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no 0/O/1/I
const RANK = { owner: 3, admin: 2, member: 1 }
const MAX_MEMBERS = 500
const MAX_OWNED_GROUPS = 20
const MAX_INVITES_PER_DAY = 30

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
const fail = (status, message) => {
  throw new HttpError(status, message)
}

function makeInviteCode() {
  let out = ''
  for (const b of crypto.randomBytes(6)) out += CODE_ALPHABET[b % CODE_ALPHABET.length]
  return out
}

function audit(d, { actor, action, groupId, target = null, detail = {} }) {
  d.prepare(
    `INSERT INTO audit_log (id, created_at, actor_id, action, group_id, target_id, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), Date.now(), actor, action, groupId, target, JSON.stringify(detail))
}

export function registerGroupRoutes(app, ctx) {
  const { requireUser, authLimit, clientIp, bad, ensureUser, cleanStr, clampInt, CODE_RE, ID_RE } = ctx
  const db = getDb()
  const now = () => Date.now()

  // Wraps a handler so HttpError becomes a JSON response and anything else is
  // re-thrown to the global handler (which never leaks stack traces).
  const route = (fn) => (req, res) => {
    try {
      fn(req, res)
    } catch (err) {
      if (err instanceof HttpError) return bad(res, err.message, err.status)
      throw err
    }
  }

  const liveGroup = (id) =>
    db.prepare('SELECT * FROM groups WHERE id = ? AND deleted_at IS NULL').get(id)

  const membership = (groupId, userId) =>
    db
      .prepare(
        `SELECT m.role FROM group_members m JOIN groups g ON g.id = m.group_id
          WHERE m.group_id = ? AND m.user_id = ? AND g.deleted_at IS NULL`
      )
      .get(groupId, userId)

  // Returns the viewer's membership or throws 404 (never reveals the group exists).
  function requireMember(groupId, userId) {
    const m = membership(groupId, userId)
    if (!m) fail(404, 'Group not found')
    return m
  }

  function requireRole(groupId, userId, roles) {
    const m = requireMember(groupId, userId)
    if (!roles.includes(m.role)) fail(403, 'Your role does not allow this action')
    return m
  }

  function memberCount(groupId) {
    return Number(db.prepare('SELECT COUNT(*) AS c FROM group_members WHERE group_id = ?').get(groupId).c)
  }

  function addMember(d, groupId, userId, role = 'member') {
    if (memberCount(groupId) >= MAX_MEMBERS) fail(409, 'This group is full')
    d.prepare(
      `INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(group_id, user_id) DO NOTHING`
    ).run(groupId, userId, role, now())
  }

  function groupName(groupId) {
    return db.prepare('SELECT name FROM groups WHERE id = ?').get(groupId)?.name || ''
  }

  function userLabel(userId) {
    return publicLabel(db.prepare('SELECT display_name, nickname, privacy_mode FROM users WHERE id = ?').get(userId))
  }

  function labelFor(userId) {
    const u = db
      .prepare('SELECT display_name, nickname, privacy_mode FROM users WHERE id = ?')
      .get(userId)
    return publicLabel(u)
  }

  // Shape returned to the viewer. Invite code only for the owner.
  function viewFor(groupId, userId) {
    const detail = groupDetail(groupId, userId)
    if (!detail) return null
    const g = db
      .prepare('SELECT visibility, join_mode, description, updated_at, invite_code FROM groups WHERE id = ?')
      .get(groupId)
    const me = detail.members.find((m) => m.isViewer)
    detail.visibility = g.visibility
    detail.joinMode = g.join_mode
    detail.description = g.description
    detail.updatedAt = g.updated_at
    detail.memberCount = detail.members.length
    detail.myRole = me?.role ?? null
    // The invite code is the owner's secret. groupDetail() never includes it;
    // it is added here, only for the owner, and nowhere else.
    if (me?.role === 'owner') detail.inviteCode = g.invite_code
    if (me && (me.role === 'owner' || me.role === 'admin')) {
      detail.pendingRequests = Number(
        db
          .prepare("SELECT COUNT(*) AS c FROM group_requests WHERE group_id = ? AND status = 'pending'")
          .get(groupId).c
      )
    }
    return detail
  }

  const cleanName = (v) => cleanStr(v ?? '', 60)
  const cleanDesc = (v) => cleanStr(v ?? '', 300)
  function parseVisibility(v) {
    if (v === undefined) return undefined
    if (v !== 'public' && v !== 'private') fail(400, 'Visibility must be public or private')
    return v
  }
  function parseJoinMode(v) {
    if (v === undefined) return undefined
    if (v !== 'open' && v !== 'approval') fail(400, 'Join mode must be open or approval')
    return v
  }
  function parseGoal(v) {
    if (v === undefined) return undefined
    return clampInt(v, 1, 1_000_000_000, 1_000_000)
  }

  // ── List & discover ─────────────────────────────────────────

  app.get('/api/groups', (req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const groups = listGroupsFor(userId).map((g) => {
      const out = { ...g }
      if (g.role !== 'owner') delete out.invite_code
      return out
    })
    res.json({ groups })
  })

  // Public groups only. Private groups never appear here.
  app.get('/api/groups/discover', (req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const rows = db
      .prepare(
        `SELECT g.id, g.name, g.goal, g.description, g.join_mode, g.created_at,
                (SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id) AS members,
                COALESCE((SELECT SUM(t.amount) FROM transactions t WHERE t.group_id = g.id), 0) AS total
           FROM groups g
          WHERE g.visibility = 'public' AND g.deleted_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = g.id AND m.user_id = ?)
          ORDER BY g.created_at DESC
          LIMIT 50`
      )
      .all(userId)
    res.json({
      groups: rows.map((r) => ({
        id: r.id,
        name: r.name,
        goal: Number(r.goal),
        description: r.description,
        joinMode: r.join_mode,
        memberCount: Number(r.members),
        total: Number(r.total),
        createdAt: r.created_at
      }))
    })
  })

  // ── Create / edit / delete ──────────────────────────────────

  app.post('/api/groups', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    if (!authLimit('group-create', userId, 10)) return bad(res, 'Too many attempts. Try again later.', 429)
    ensureUser(userId)
    const name = cleanName(req.body?.name)
    if (name.length < 2) return bad(res, 'Group name must be at least 2 characters')
    const goal = parseGoal(req.body?.goal) ?? 1_000_000
    const visibility = parseVisibility(req.body?.visibility) ?? 'private'
    // Default 'open': the invite code is the credential for a private group, as before.
    const joinMode = parseJoinMode(req.body?.joinMode) ?? 'open'
    const description = cleanDesc(req.body?.description)

    const owned = Number(
      db.prepare(
        `SELECT COUNT(*) AS c FROM group_members m JOIN groups g ON g.id = m.group_id
          WHERE m.user_id = ? AND m.role = 'owner' AND g.deleted_at IS NULL`
      ).get(userId).c
    )
    if (owned >= MAX_OWNED_GROUPS) fail(409, `You can own at most ${MAX_OWNED_GROUPS} groups`)

    const id = crypto.randomUUID()
    let created = false
    for (let i = 0; i < 5 && !created; i++) {
      const inviteCode = makeInviteCode()
      try {
        tx((d) => {
          d.prepare(
            `INSERT INTO groups (id, name, goal, invite_code, created_by, created_at,
                                 visibility, join_mode, description, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(id, name, goal, inviteCode, userId, now(), visibility, joinMode, description, now())
          d.prepare(
            `INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`
          ).run(id, userId, now())
          audit(d, { actor: userId, action: 'group.create', groupId: id, detail: { visibility, joinMode } })
        })
        created = true
      } catch (err) {
        if (!(String(err.message).includes('UNIQUE') && String(err.message).includes('invite_code'))) throw err
      }
    }
    if (!created) return bad(res, 'Could not allocate invite code', 500)
    invalidateCommunityCache()
    res.status(201).json({ group: viewFor(id, userId) })
  }))

  app.patch('/api/groups/:id', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const groupId = String(req.params.id)
    const m = requireRole(groupId, userId, ['owner', 'admin'])
    const isOwner = m.role === 'owner'

    const changes = {}
    if (req.body?.name !== undefined) {
      const name = cleanName(req.body.name)
      if (name.length < 2) return bad(res, 'Group name must be at least 2 characters')
      changes.name = name
    }
    if (req.body?.description !== undefined) changes.description = cleanDesc(req.body.description)
    if (req.body?.goal !== undefined) changes.goal = parseGoal(req.body.goal)
    // Owner-only settings: a visibility or join-mode change alters who can see or enter the group.
    const visibility = parseVisibility(req.body?.visibility)
    const joinMode = parseJoinMode(req.body?.joinMode)
    if ((visibility !== undefined || joinMode !== undefined) && !isOwner) {
      fail(403, 'Only the owner can change visibility or join mode')
    }
    if (visibility !== undefined) changes.visibility = visibility
    if (joinMode !== undefined) changes.join_mode = joinMode
    if (Object.keys(changes).length === 0) return bad(res, 'Nothing to update')

    const cols = Object.keys(changes)
    tx((d) => {
      // Re-check the role inside the transaction; the earlier check was a fast path only.
      const again = d.prepare('SELECT role FROM group_members WHERE group_id = ? AND user_id = ?').get(groupId, userId)
      if (!again || (again.role !== 'owner' && again.role !== 'admin')) fail(403, 'Your role does not allow this action')
      if (!isOwner && again.role !== 'owner' && (visibility !== undefined || joinMode !== undefined)) {
        fail(403, 'Only the owner can change visibility or join mode')
      }
      d.prepare(
        `UPDATE groups SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ?
          WHERE id = ? AND deleted_at IS NULL`
      ).run(...cols.map((c) => changes[c]), now(), groupId)
      audit(d, { actor: userId, action: 'group.update', groupId, detail: { fields: cols } })
    })
    invalidateCommunityCache()
    res.json({ group: viewFor(groupId, userId) })
  }))

  // Owner-only soft delete. Contributions keep their group id for history.
  app.delete('/api/groups/:id', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const groupId = String(req.params.id)
    requireRole(groupId, userId, ['owner'])
    tx((d) => {
      const r = d.prepare(
        'UPDATE groups SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL'
      ).run(now(), now(), groupId)
      if (Number(r.changes) !== 1) fail(404, 'Group not found')
      d.prepare(
        `UPDATE group_requests SET status = 'rejected', decided_at = ?, decided_by = ?
          WHERE group_id = ? AND status = 'pending'`
      ).run(now(), userId, groupId)
      d.prepare(
        `UPDATE group_invites SET status = 'revoked', decided_at = ?
          WHERE group_id = ? AND status = 'pending'`
      ).run(now(), groupId)
      audit(d, { actor: userId, action: 'group.delete', groupId })
    })
    invalidateCommunityCache()
    res.json({ ok: true })
  }))

  // ── View ────────────────────────────────────────────────────

  app.get('/api/groups/:id', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const groupId = String(req.params.id)
    requireMember(groupId, userId)
    res.json({ group: viewFor(groupId, userId), isMember: true })
  }))

  app.get('/api/groups/:id/members', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const groupId = String(req.params.id)
    requireMember(groupId, userId)
    const detail = groupDetail(groupId, userId)
    res.json({ members: detail.members })
  }))

  app.get('/api/groups/:id/activity', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const groupId = String(req.params.id)
    requireMember(groupId, userId)
    const rows = db
      .prepare(
        `SELECT created_at, actor_id, action, target_id FROM audit_log
          WHERE group_id = ? ORDER BY created_at DESC LIMIT 50`
      )
      .all(groupId)
    res.json({
      activity: rows.map((r) => ({
        at: r.created_at,
        action: r.action,
        actor: r.actor_id ? labelFor(r.actor_id) : 'System',
        target: r.target_id ? labelFor(r.target_id) : null
      }))
    })
  }))

  app.get('/api/groups/:id/stats', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const groupId = String(req.params.id)
    requireMember(groupId, userId)
    const weekAgo = now() - 7 * 86_400_000
    const total = Number(db.prepare('SELECT COALESCE(SUM(amount),0) AS t FROM transactions WHERE group_id = ?').get(groupId).t)
    const mine = Number(
      db.prepare('SELECT COALESCE(SUM(amount),0) AS t FROM transactions WHERE group_id = ? AND user_id = ?').get(groupId, userId).t
    )
    const activeMembers = Number(
      db.prepare(
        `SELECT COUNT(DISTINCT t.user_id) AS c FROM transactions t
           JOIN group_members m ON m.group_id = t.group_id AND m.user_id = t.user_id
          WHERE t.group_id = ? AND t.created_at >= ?`
      ).get(groupId, weekAgo).c
    )
    const members = memberCount(groupId)
    const daily = db
      .prepare(
        `SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS day, SUM(amount) AS total
           FROM transactions WHERE group_id = ? AND created_at >= ?
          GROUP BY day ORDER BY day`
      )
      .all(groupId, now() - 14 * 86_400_000)
      .map((r) => ({ day: r.day, total: Number(r.total) }))
    res.json({
      stats: {
        total,
        mine,
        members,
        activeMembersLast7Days: activeMembers,
        averagePerMember: members ? Math.round(total / members) : 0,
        daily
      }
    })
  }))

  // Only the owner sees the invite code.
  app.post('/api/groups/:id/invite-code/rotate', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const groupId = String(req.params.id)
    requireRole(groupId, userId, ['owner'])
    let code = null
    for (let i = 0; i < 5 && !code; i++) {
      const next = makeInviteCode()
      try {
        tx((d) => {
          d.prepare('UPDATE groups SET invite_code = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(
            next,
            now(),
            groupId
          )
          audit(d, { actor: userId, action: 'group.code_rotated', groupId })
        })
        code = next
      } catch (err) {
        if (!String(err.message).includes('UNIQUE')) throw err
      }
    }
    if (!code) return bad(res, 'Could not rotate code', 500)
    res.json({ inviteCode: code })
  }))

  // ── Joining and leaving ─────────────────────────────────────

  // Join by invite code. Open groups: immediate. Approval groups: a request.
  app.post('/api/groups/join', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    ensureUser(userId)
    const code = cleanStr(req.body?.code ?? '', 6).toUpperCase()
    if (!CODE_RE.test(code)) return bad(res, 'Invite code must be 6 characters')
    const group = db.prepare('SELECT id, join_mode FROM groups WHERE invite_code = ? AND deleted_at IS NULL').get(code)
    if (!group) {
      // Invite codes have low entropy compared with account credentials.
      // Apply both a per-account and per-network failed-guess budget: the
      // account cap limits an individual, while the higher IP cap slows
      // distributed-account guessing without quickly blocking shared networks.
      // Successful lookups do not consume either failed-guess budget.
      const withinAccountLimit = authLimit('group-code-user', userId, 19)
      const withinNetworkLimit = authLimit('group-code-ip', clientIp(req), 100)
      if (!withinAccountLimit || !withinNetworkLimit) return bad(res, 'Too many attempts. Try again later.', 429)
      return bad(res, 'No group found for that code', 404)
    }
    joinOrRequest(res, group, userId)
  }))

  // Join a public group by id (no code needed). Private groups are not joinable this way.
  app.post('/api/groups/:id/join', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    ensureUser(userId)
    const group = liveGroup(String(req.params.id))
    if (!group || group.visibility !== 'public') return bad(res, 'Group not found', 404)
    joinOrRequest(res, { id: group.id, join_mode: group.join_mode }, userId)
  }))

  function joinOrRequest(res, group, userId) {
    if (membership(group.id, userId)) {
      return res.json({ group: viewFor(group.id, userId), status: 'member' })
    }
    if (group.join_mode === 'approval') {
      try {
        tx((d) => {
          if (isBlockedBy(group.id, userId)) fail(404, 'Group not found')
          d.prepare(
            `INSERT INTO group_requests (id, group_id, user_id, status, created_at) VALUES (?, ?, ?, 'pending', ?)`
          ).run(crypto.randomUUID(), group.id, userId, now())
          audit(d, { actor: userId, action: 'request.create', groupId: group.id, target: userId })
          const name = groupName(group.id)
          const label = userLabel(userId)
          const managers = d.prepare(
            `SELECT user_id FROM group_members WHERE group_id = ? AND role IN ('owner','admin')`
          ).all(group.id)
          for (const m of managers) notify(d, m.user_id, 'group.request', { groupName: name, label })
        })
      } catch (err) {
        if (err instanceof HttpError) return bad(res, err.message, err.status)
        if (String(err.message).includes('UNIQUE')) return bad(res, 'Request already sent', 409)
        throw err
      }
      return res.status(202).json({ status: 'requested' })
    }
    tx((d) => {
      if (isBlockedBy(group.id, userId)) fail(404, 'Group not found')
      addMember(d, group.id, userId, 'member')
      audit(d, { actor: userId, action: 'member.join', groupId: group.id, target: userId })
    })
    invalidateCommunityCache()
    res.json({ group: viewFor(group.id, userId), status: 'member' })
  }

  // A group owner who blocked someone should not be re-added by a stale code.
  // Blocks are person-to-person; here we only refuse when the owner has blocked the joiner.
  function isBlockedBy(groupId, userId) {
    const owner = db.prepare("SELECT user_id FROM group_members WHERE group_id = ? AND role = 'owner'").get(groupId)
    if (!owner) return false
    return Boolean(
      db.prepare('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?').get(owner.user_id, userId)
    )
  }

  app.post('/api/groups/:id/leave', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const groupId = String(req.params.id)
    tx((d) => {
      const m = d.prepare(
        `SELECT m.role FROM group_members m JOIN groups g ON g.id = m.group_id
          WHERE m.group_id = ? AND m.user_id = ? AND g.deleted_at IS NULL`
      ).get(groupId, userId)
      if (!m) fail(404, 'Group not found')
      if (m.role === 'owner') {
        const others = d.prepare('SELECT COUNT(*) AS c FROM group_members WHERE group_id = ? AND user_id <> ?').get(groupId, userId).c
        if (Number(others) > 0) fail(409, 'Transfer ownership before leaving, or delete the group')
        // Sole member leaving: the group has no one left to run it, so it is retired.
        d.prepare('UPDATE groups SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now(), now(), groupId)
        audit(d, { actor: userId, action: 'group.delete', groupId })
      } else {
        d.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(groupId, userId)
        audit(d, { actor: userId, action: 'member.leave', groupId, target: userId })
      }
      d.prepare(
        `UPDATE settings SET value = json_remove(value, '$.activeGroup')
          WHERE user_id = ? AND key = 'prefs' AND json_valid(value)`
      ).run(userId)
    })
    invalidateCommunityCache()
    res.json({ ok: true })
  }))

  // ── Roles and removal ───────────────────────────────────────

  // Owner sets a member to admin or back to member. Never the owner role (use transfer).
  app.put('/api/groups/:id/members/:userId/role', route((req, res) => {
    const actor = requireUser(req, res)
    if (!actor) return
    const groupId = String(req.params.id)
    const target = resolveRef(actor, req.params.userId)
    if (!target) return bad(res, 'Member not found', 404)
    const role = req.body?.role
    if (role !== 'admin' && role !== 'member') return bad(res, 'Role must be admin or member')
    if (target === actor) return bad(res, 'You cannot change your own role')
    tx((d) => {
      requireRoleIn(d, groupId, actor, ['owner'])
      const t = d.prepare('SELECT role FROM group_members WHERE group_id = ? AND user_id = ?').get(groupId, target)
      if (!t) fail(404, 'Member not found')
      if (t.role === 'owner') fail(403, 'The owner role cannot be changed here')
      const r = d.prepare(
        `UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ? AND role <> 'owner'`
      ).run(role, groupId, target)
      if (Number(r.changes) !== 1) fail(409, 'Member changed; try again')
      audit(d, { actor, action: 'role.change', groupId, target, detail: { to: role } })
      notify(d, target, 'group.role', { groupName: groupName(groupId), role })
    })
    res.json({ group: viewFor(groupId, actor) })
  }))

  // Transfer ownership: the new owner is promoted and the old owner becomes admin.
  app.post('/api/groups/:id/transfer', route((req, res) => {
    const actor = requireUser(req, res)
    if (!actor) return
    const groupId = String(req.params.id)
    const target = resolveRef(actor, req.body?.targetUserId)
    if (!target || target === actor) return bad(res, 'Choose another member')
    tx((d) => {
      requireRoleIn(d, groupId, actor, ['owner'])
      const t = d.prepare('SELECT role FROM group_members WHERE group_id = ? AND user_id = ?').get(groupId, target)
      if (!t) fail(404, 'Member not found')
      // Guard: exactly one owner row must flip. A concurrent transfer loses here.
      const a = d.prepare(
        "UPDATE group_members SET role = 'admin' WHERE group_id = ? AND user_id = ? AND role = 'owner'"
      ).run(groupId, actor)
      if (Number(a.changes) !== 1) fail(409, 'Ownership changed; try again')
      d.prepare("UPDATE group_members SET role = 'owner' WHERE group_id = ? AND user_id = ?").run(groupId, target)
      d.prepare('UPDATE groups SET created_by = ?, updated_at = ? WHERE id = ?').run(target, now(), groupId)
      audit(d, { actor, action: 'owner.transfer', groupId, target })
      notify(d, target, 'group.owner', { groupName: groupName(groupId) })
    })
    res.json({ group: viewFor(groupId, actor) })
  }))

  // Owner removes anyone but themselves. Admin removes plain members only.
  app.delete('/api/groups/:id/members/:userId', route((req, res) => {
    const actor = requireUser(req, res)
    if (!actor) return
    const groupId = String(req.params.id)
    const target = resolveRef(actor, req.params.userId)
    if (!target) return bad(res, 'Member not found', 404)
    if (target === actor) return bad(res, 'Use leave to exit the group')
    tx((d) => {
      const me = requireRoleIn(d, groupId, actor, ['owner', 'admin'])
      const t = d.prepare('SELECT role FROM group_members WHERE group_id = ? AND user_id = ?').get(groupId, target)
      if (!t) fail(404, 'Member not found')
      if (t.role === 'owner') fail(403, 'The owner cannot be removed')
      if (me.role === 'admin' && t.role !== 'member') fail(403, 'Admins can only remove members')
      d.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(groupId, target)
      audit(d, { actor, action: 'member.remove', groupId, target })
      notify(d, target, 'group.removed', { groupName: groupName(groupId) })
    })
    invalidateCommunityCache()
    res.json({ ok: true })
  }))

  function requireRoleIn(d, groupId, userId, roles) {
    const m = d
      .prepare(
        `SELECT m.role FROM group_members m JOIN groups g ON g.id = m.group_id
          WHERE m.group_id = ? AND m.user_id = ? AND g.deleted_at IS NULL`
      )
      .get(groupId, userId)
    if (!m) fail(404, 'Group not found')
    if (!roles.includes(m.role)) fail(403, 'Your role does not allow this action')
    return m
  }

  // ── Membership requests (approval groups) ───────────────────

  app.get('/api/groups/:id/requests', route((req, res) => {
    const actor = requireUser(req, res)
    if (!actor) return
    const groupId = String(req.params.id)
    requireRole(groupId, actor, ['owner', 'admin'])
    const rows = db
      .prepare(
        `SELECT id, user_id, created_at FROM group_requests
          WHERE group_id = ? AND status = 'pending' ORDER BY created_at ASC`
      )
      .all(groupId)
    res.json({
      requests: rows.map((r) => ({ id: r.id, userId: refFor(actor, r.user_id), label: labelFor(r.user_id), createdAt: r.created_at }))
    })
  }))

  app.post('/api/groups/:id/requests/:requestId/decision', route((req, res) => {
    const actor = requireUser(req, res)
    if (!actor) return
    const groupId = String(req.params.id)
    const requestId = String(req.params.requestId)
    const approve = req.body?.approve === true
    if (typeof req.body?.approve !== 'boolean') return bad(res, 'approve must be true or false')
    tx((d) => {
      requireRoleIn(d, groupId, actor, ['owner', 'admin'])
      const r = d.prepare(
        "SELECT user_id FROM group_requests WHERE id = ? AND group_id = ? AND status = 'pending'"
      ).get(requestId, groupId)
      if (!r) fail(404, 'Request not found or already decided')
      // Conditional update: a double-click or a second admin loses here.
      const upd = d.prepare(
        `UPDATE group_requests SET status = ?, decided_at = ?, decided_by = ?
          WHERE id = ? AND status = 'pending'`
      ).run(approve ? 'approved' : 'rejected', now(), actor, requestId)
      if (Number(upd.changes) !== 1) fail(409, 'Request already decided')
      if (approve) {
        if (isBlockedBy(groupId, r.user_id)) fail(403, 'This person cannot join this group')
        addMember(d, groupId, r.user_id, 'member')
      }
      audit(d, { actor, action: approve ? 'request.approve' : 'request.reject', groupId, target: r.user_id })
      notify(d, r.user_id, 'group.request_decided', { groupName: groupName(groupId), approved: approve })
    })
    invalidateCommunityCache()
    res.json({ ok: true })
  }))

  // A person withdraws their own pending request.
  app.delete('/api/groups/:id/requests/mine', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const r = db
      .prepare(
        `UPDATE group_requests SET status = 'rejected', decided_at = ?, decided_by = user_id
          WHERE group_id = ? AND user_id = ? AND status = 'pending'`
      )
      .run(now(), String(req.params.id), userId)
    if (Number(r.changes) !== 1) return bad(res, 'No pending request', 404)
    res.json({ ok: true })
  }))

  // ── Invitations (private groups, friends only) ──────────────

  // Only a friend can be invited, and only if neither side has blocked the other.
  // The response never reveals the invite code.
  app.post('/api/groups/:id/invitations', route((req, res) => {
    const actor = requireUser(req, res)
    if (!actor) return
    const sess = req.headers.authorization
    if (!sess) return bad(res, 'Sign-in required', 401)
    const groupId = String(req.params.id)
    const target = resolveRef(actor, req.body?.targetUserId)
    if (!target || target === actor) return bad(res, 'Choose a friend to invite')
    if (!authLimit('group-invite', actor, 30)) return bad(res, 'Too many invitations. Try again later.', 429)
    requireRole(groupId, actor, ['owner', 'admin'])
    if (!areFriends(actor, target)) return bad(res, 'You can only invite friends', 403)
    if (isBlockedEither(actor, target)) return bad(res, 'You cannot invite this person', 403)
    const sentToday = Number(
      db.prepare(
        `SELECT COUNT(*) AS c FROM group_invites WHERE invited_by = ? AND created_at >= ?`
      ).get(actor, now() - 86_400_000).c
    )
    if (sentToday >= MAX_INVITES_PER_DAY) return bad(res, 'Daily invitation limit reached', 429)
    try {
      tx((d) => {
        requireRoleIn(d, groupId, actor, ['owner', 'admin'])
        if (d.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?').get(groupId, target)) {
          fail(409, 'Already a member')
        }
        d.prepare(
          `INSERT INTO group_invites (id, group_id, invited_user_id, invited_by, status, created_at)
           VALUES (?, ?, ?, ?, 'pending', ?)`
        ).run(crypto.randomUUID(), groupId, target, actor, now())
        audit(d, { actor, action: 'invite.create', groupId, target })
        notify(d, target, 'group.invite', { groupName: groupName(groupId), label: userLabel(actor) })
      })
    } catch (err) {
      if (err instanceof HttpError) return bad(res, err.message, err.status)
      if (String(err.message).includes('UNIQUE')) return bad(res, 'Already invited', 409)
      throw err
    }
    res.status(201).json({ ok: true })
  }))

  app.get('/api/groups/:id/invitations', route((req, res) => {
    const actor = requireUser(req, res)
    if (!actor) return
    const groupId = String(req.params.id)
    requireRole(groupId, actor, ['owner', 'admin'])
    const rows = db
      .prepare(
        `SELECT id, invited_user_id, created_at FROM group_invites
          WHERE group_id = ? AND status = 'pending' ORDER BY created_at DESC`
      )
      .all(groupId)
    res.json({
      invitations: rows.map((r) => ({ id: r.id, userId: refFor(actor, r.invited_user_id), label: labelFor(r.invited_user_id), createdAt: r.created_at }))
    })
  }))

  app.post('/api/groups/:id/invitations/:inviteId/revoke', route((req, res) => {
    const actor = requireUser(req, res)
    if (!actor) return
    const groupId = String(req.params.id)
    tx((d) => {
      requireRoleIn(d, groupId, actor, ['owner', 'admin'])
      const r = d.prepare(
        `UPDATE group_invites SET status = 'revoked', decided_at = ?
          WHERE id = ? AND group_id = ? AND status = 'pending'`
      ).run(now(), String(req.params.inviteId), groupId)
      if (Number(r.changes) !== 1) fail(404, 'Invitation not found')
      audit(d, { actor, action: 'invite.revoke', groupId })
    })
    res.json({ ok: true })
  }))

  // The invited person's own pending invitations. Only the group name and inviter label.
  app.get('/api/invitations', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const rows = db
      .prepare(
        `SELECT i.id, i.group_id, i.invited_by, i.created_at, g.name, g.description, g.visibility
           FROM group_invites i JOIN groups g ON g.id = i.group_id
          WHERE i.invited_user_id = ? AND i.status = 'pending' AND g.deleted_at IS NULL
          ORDER BY i.created_at DESC`
      )
      .all(userId)
    res.json({
      invitations: rows.map((r) => ({
        id: r.id,
        groupId: r.group_id,
        groupName: r.name,
        description: r.description,
        invitedBy: labelFor(r.invited_by),
        createdAt: r.created_at
      }))
    })
  }))

  app.post('/api/invitations/:inviteId/:decision', route((req, res) => {
    const userId = requireUser(req, res)
    if (!userId) return
    const decision = req.params.decision
    if (decision !== 'accept' && decision !== 'decline') return bad(res, 'Not found', 404)
    tx((d) => {
      const inv = d.prepare(
        `SELECT i.id, i.group_id, i.invited_by FROM group_invites i JOIN groups g ON g.id = i.group_id
          WHERE i.id = ? AND i.invited_user_id = ? AND i.status = 'pending' AND g.deleted_at IS NULL`
      ).get(String(req.params.inviteId), userId)
      if (!inv) fail(404, 'Invitation not found')
      const upd = d.prepare(
        `UPDATE group_invites SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending'`
      ).run(decision === 'accept' ? 'accepted' : 'declined', now(), inv.id)
      if (Number(upd.changes) !== 1) fail(409, 'Invitation already answered')
      if (decision === 'accept') {
        if (isBlockedEither(userId, inv.invited_by)) fail(404, 'Invitation not found')
        addMember(d, inv.group_id, userId, 'member')
        audit(d, { actor: userId, action: 'member.join', groupId: inv.group_id, target: userId, detail: { via: 'invite' } })
      }
    })
    invalidateCommunityCache()
    res.json({ ok: true })
  }))
}
