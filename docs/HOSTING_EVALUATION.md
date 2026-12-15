# Free hosting evaluation (no card, no recurring charge)

Researched 2026-12-09. Free-tier terms change often. **Recheck each limit on the provider's
pricing page at signup**, and record the date you checked it.

Requirements (from the owner): permanent backend; persistent database; no credit card; no
recurring charge; recovery verified before any production data is stored.

## Comparison

| Option | Card needed? | Persistent data? | Sleep / idle behaviour | Free limits that matter | Backups on free tier | Verdict |
|---|---|---|---|---|---|---|
| **Cloudflare Workers + D1** | **No** (Workers Free) | **Yes** (SQLite, D1) | None: scales to zero, no cold-start sleep of stored data | 5 GB storage across account; 500 MB per database; 10 databases; **5 M rows read/day and 100 k rows written/day per account**; queries fail once a daily cap is hit (data is not deleted); resets 00:00 UTC | **Time Travel: restore to a point up to 7 days back** (Free); manual export via `wrangler d1 export` | **Recommended** (see below) |
| Neon Postgres (database only) | Stated as **not required** on the pricing page; another Neon page says a card can be added for AI credits. Confirm at signup. | **Yes** (Postgres) | Compute suspends after 5 min idle; resumes on the next query | 1 GB per project; **100 CU-hours per month per project** (a 0.25 CU compute running 24/7 uses about 400 h of allowance, so an always-busy database is suspended for the rest of the month); 5 GB egress/month | 6-hour instant restore; **1 manual snapshot**; no scheduled backups on Free | Viable only with a separate free compute host, and only for low traffic. Second choice. |
| Supabase (Postgres) | No | Yes | **Projects pause after 1 week without enough database activity**; restore manually from the dashboard | 500 MB database; 2 active projects | **None listed on Free** | Rejected: pausing and no backups |
| Oracle Cloud Always Free (VM + block volume) | **Yes** (credit or debit card for verification; a temporary hold may be placed) | Yes (200 GB block storage, 5 volume backups) | Idle instances may be reclaimed (7-day test of CPU, network, memory under 20%) | 2 Arm OCPU + 12 GB RAM; 10 TB egress | Volume backups (5) | Rejected: card required |
| Render (web + Postgres) | No | **No**: free web services have an ephemeral filesystem, so local SQLite is lost on restart or redeploy | Free web services spin down after 15 min idle; about 1 min cold start | 750 instance hours per workspace per month | Free Postgres expires after 30 days | Rejected for production. Free Postgres expires. |
| Koyeb | Yes (paid plans) | Volumes only on paid instances | Free instance scales to zero after 1 h | Free tier closed to new users since February 2026 | — | Rejected: no free tier for new accounts |
| Fly.io | **Yes**, for a usable free plan. Without a card the $1 trial credit expires after 7 days and machines stop | Yes (volumes) | Trial machines stop after 5 min | "$5 of usage every month" requires a card on file | Automatic daily volume snapshots (5 days), charged above 10 GB | Rejected: card required |

## Cloudflare Workers + D1: verified facts (checked 2026-12-09)

Source: Cloudflare developer docs (Workers pricing and limits, D1 pricing), fetched during this
review. Third-party aggregators were used only for the sign-up question.

| Item | Workers Free | Source |
|---|---|---|
| Requests | 100,000 per day, reset 00:00 UTC; over the limit returns error 1027 | developers.cloudflare.com/workers/platform/limits |
| CPU time per request | **10 ms** (waiting on D1 does not count) | same |
| Subrequests per request | 50 for `fetch()`; **1,000** to internal services such as D1 | same |
| Memory | 128 MB per isolate | same |
| Worker size | 64 MiB | same |
| D1 rows read | 5 M per day | developers.cloudflare.com/d1/platform/pricing |
| D1 rows written | 100 k per day (over the limit: errors until 00:00 UTC; data is not deleted) | same |
| D1 storage | 5 GB total, 500 MB per database, 10 databases | same |
| D1 Time Travel | 7 days on Free, 30 days on Paid | D1 limits (via aggregator; confirm on official page) |
| Card | **Stated as not required** by Cloudflare's product page (secondary sources). **Not confirmed by signing up.** | Confirm on the sign-up page |

Implications for this design:
- The 10 ms CPU limit is the biggest unknown. Local `wrangler dev` cannot measure it. The
  bootstrap route does about 8 D1 queries. Measure it on a real deployment before relying on it.
- 100,000 requests per day is shared by every user. At one sync request per user every few
  minutes, this supports a few hundred active users, not thousands. Sync batching (up to 1000
  taps per request) reduces this. Measure before launch.
- Writes are capped at 100,000 rows per day. Each contribution is one row, so this caps daily
  contributions. Going over fails requests; the app's queue keeps every tap until acknowledged.

## Recommendation

**Cloudflare Workers (backend) + Cloudflare D1 (SQLite database).**

Why:
- No credit card on the Workers Free plan, and no time limit on the free allowance.
- D1 is SQLite, the same engine the app already uses, so the schema in
  `server/migrations/001_init.sql` carries over almost unchanged.
- Data is persistent and survives restarts. Nothing is kept on an ephemeral disk.
- Built-in point-in-time recovery (Time Travel, 7 days on Free), plus a scheduled
  export for an independent copy.
- Upgrading later is a plan change, not a migration. Paid plans are billed on usage, so a
  card would be needed to move to them. Nothing moves to paid without your approval.

What it costs us (must be accepted or planned for):
- **The backend must be rewritten** from Express + `node:sqlite` to a Cloudflare Worker
  (D1 binding). The routes, validation, idempotent insert, community statistics and
  rate limiting need porting. The SQL is largely shared; the runtime is not.
- **Daily caps.** 100 k rows written per day for the whole account. Each contribution is one
  row, plus one per index it touches. This comfortably covers a community of about a few
  thousand daily contributions, and not much more. Reads are capped at 5 M rows per day.
  Measure the real rate before launch (the caps and a worked example are in
  Cloudflare's D1 pricing docs).
- **Stopping at the cap fails requests, but deletes nothing.** A busy day can stop sync until
  midnight UTC. The app's queue keeps every contribution until the server acknowledges it, so
  nothing is lost; it waits.
- The 500 MB per-database limit is the main long-term ceiling. Plan a split by
  community or by year before reaching it.

Backup plan on this platform (to implement after approval):
1. Time Travel (7 days, free) for accidental deletes and bad migrations.
2. A scheduled GitHub Actions job that runs `wrangler d1 export` and stores an encrypted
   copy off the platform. **Owner decision needed:** where the encrypted copies may be kept.
3. Restore drill: restore a copy into a scratch database and run the integrity and
   count checks before any production data is trusted.

## Runner-up

**Neon Postgres for the database, plus a free web host for the API.** Use this only if the
Cloudflare rewrite is ruled out. The database is persistent, but:
- a 0.25 CU database running 24/7 exhausts its 100 CU-hours in about 17 days, after which it
  is suspended for the rest of the month. Only low-traffic use fits.
- the API host would need its own free tier, which sleeps (Render, 1-minute cold start) and
  is not for production.

## What was verified and what was not

- Verified from provider documentation pages (search results, 2026-12-09): the limits and
  card requirements in the table above. Sources: Cloudflare D1 pricing docs
  (developers.cloudflare.com/d1/platform/pricing), Neon plan limits (neon.com/faqs/free-plan-limits-and-quotas),
  Supabase project pausing (supabase.com/docs/guides/platform/free-project-pausing),
  Oracle Always Free resources (docs.oracle.com), Render free tier (render.com/docs/free),
  Koyeb instances (koyeb.com/docs/reference/instances), Fly.io free plan (docs.fly.io/about/free-plan).
- **Not verified:** that signup works without a card on any provider. I cannot create accounts.
  Confirm this on the signup page before relying on it.
- **Conflict found:** a Neon page says that on the Free plan you "add a payment card" to buy
  AI Gateway credits, while its pricing page says "no credit card required". The database
  itself is documented as card-free. Confirm at signup.
- **Not built or deployed:** nothing was deployed. No account was created.
