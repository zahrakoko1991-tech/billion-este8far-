// Minimal Express 4-compatible router for the Cloudflare Worker build.
// Scope: exactly the surface server/index.js and server/lib/*.js use:
// app.use / get / post / put / patch / delete, express.json, middleware
// with next(err), error handlers (4 args), req.params/query/headers/body,
// res.status/json/send/end/setHeader/set. Anything else throws, so a
// missing feature fails loudly in tests instead of silently.
// Bundled by cloudflare/build.mjs in place of the real `express` package.

function compile(pattern) {
  if (pattern instanceof RegExp) return null
  const names = []
  const segs = String(pattern)
    .split('/')
    .filter((s) => s.length)
    .map((seg) => {
      if (seg.startsWith(':')) {
        names.push(seg.slice(1))
        return '([^/]+)'
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    })
  const re = new RegExp(`^/${segs.join('/')}/?$`, 'i')
  return (path) => {
    const m = re.exec(path)
    if (!m) return null
    const params = {}
    names.forEach((n, i) => {
      try {
        params[n] = decodeURIComponent(m[i + 1])
      } catch {
        params[n] = m[i + 1]
      }
    })
    return params
  }
}

function prefixOk(prefix, path) {
  if (prefix === '/' || prefix === '') return true
  const p = prefix.replace(/\/+$/, '')
  return path === p || path.startsWith(`${p}/`)
}

class Res {
  constructor() {
    this.statusCode = 200
    this.headers = new Map()
    this.body = null
    this.finished = false
  }
  status(code) {
    this.statusCode = Number(code)
    return this
  }
  setHeader(name, value) {
    this.headers.set(String(name).toLowerCase(), [String(name), String(value)])
    return this
  }
  set(name, value) {
    return this.setHeader(name, value)
  }
  getHeader(name) {
    const v = this.headers.get(String(name).toLowerCase())
    return v ? v[1] : undefined
  }
  json(obj) {
    if (!this.headers.has('content-type')) this.setHeader('Content-Type', 'application/json; charset=utf-8')
    this.body = JSON.stringify(obj)
    this.finished = true
    return this
  }
  send(data) {
    if (data !== null && typeof data === 'object') return this.json(data)
    if (!this.headers.has('content-type')) this.setHeader('Content-Type', 'text/html; charset=utf-8')
    this.body = data === undefined ? '' : String(data)
    this.finished = true
    return this
  }
  end(data) {
    if (data !== undefined) this.body = String(data)
    this.finished = true
    return this
  }
  sendFile() {
    throw new Error('sendFile is not supported by the Worker shim (assets are served by the platform)')
  }
  get headersSent() {
    return this.finished
  }
}

function makeApp() {
  const stack = []
  const app = {}

  app.disable = () => app
  app.enable = () => app
  app.use = (...args) => {
    let prefix = '/'
    if (typeof args[0] === 'string') prefix = args.shift()
    for (const fn of args.flat()) {
      if (typeof fn !== 'function') throw new TypeError('app.use requires a function')
      stack.push({ kind: 'use', prefix, fn })
    }
    return app
  }
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    app[method] = (path, ...fns) => {
      const match = compile(path)
      for (const fn of fns.flat()) {
        stack.push({ kind: 'route', method: method.toUpperCase(), match, fn })
      }
      return app
    }
  }
  app.listen = (_port, _host, cb) => {
    if (typeof cb === 'function') cb()
    else if (typeof _host === 'function') _host()
    return { keepAliveTimeout: 0, headersTimeout: 0, close: (done) => done && done() }
  }

  // Runs one request through the stack. `req` must already carry body.
  app.handle = (req, res) => {
    let idx = 0
    const next = (err) => {
      while (idx < stack.length) {
        const layer = stack[idx++]
        const isErrHandler = layer.fn.length === 4
        if (layer.kind === 'route') {
          if (layer.method !== req.method) continue
          const params = layer.match ? layer.match(req.path) : null
          if (!params) continue
          req.params = params
        } else if (!prefixOk(layer.prefix, req.path)) {
          continue
        }
        if (err ? !isErrHandler : isErrHandler) continue
        try {
          if (err) layer.fn(err, req, res, next)
          else layer.fn(req, res, next)
        } catch (thrown) {
          return next(thrown)
        }
        return
      }
      if (err) {
        console.error('[error]', err)
        if (!res.finished) res.status(500).json({ error: 'Internal server error' })
      } else if (!res.finished) {
        res.status(404).json({ error: 'Not found' })
      }
    }
    next()
  }
  return app
}

function express() {
  return makeApp()
}

express.json = ({ limit = '100kb' } = {}) => {
  const max = typeof limit === 'string' ? Number(limit.replace(/kb$/i, '')) * 1024 : Number(limit)
  return (req, res, next) => {
    // Like body-parser: only JSON bodies are parsed (and size-checked).
    // Other content types are ignored, so req.body stays {}.
    const type = String(req.headers['content-type'] || '')
    if (!type.toLowerCase().startsWith('application/json')) {
      req.body = {}
      return next()
    }
    if (req.tooLarge || (req.rawBody && new TextEncoder().encode(req.rawBody).length > max)) {
      return next({ type: 'entity.too.large' })
    }
    if (!req.rawBody) {
      req.body = {}
      return next()
    }
    try {
      req.body = JSON.parse(req.rawBody)
    } catch {
      return next({ type: 'entity.parse.failed' })
    }
    return next()
  }
}

express.static = () => (_req, _res, next) => next()

export default express
export { Res }
