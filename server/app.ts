import { readFileSync } from 'node:fs'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { compress } from 'hono/compress'
import { secureHeaders } from 'hono/secure-headers'
import { ZodError } from 'zod'
import { authRoutes, requireAuth } from './auth.ts'
import type { DB } from './db.ts'
import { materialize } from './entries.ts'
import { type Env, HttpError, today } from './lib.ts'
import { coreRoutes } from './routes/core.ts'
import { fileRoutes } from './routes/files.ts'

export function createApp(db: DB, dist?: string) {
  const app = new Hono<Env>()
  app.onError((e, c) => {
    if (e instanceof HttpError) return c.json({ error: e.message }, e.status as 400)
    if (e instanceof ZodError) return c.json({ error: e.issues[0]?.message ?? 'Dados inválidos', fields: Object.fromEntries(e.issues.map((i) => [i.path.join('.'), i.message])) }, 400)
    console.error(e)
    return c.json({ error: 'Algo deu errado no servidor. Tente novamente.' }, 500)
  })
  app.use(secureHeaders({ contentSecurityPolicy: { defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'blob:'], fontSrc: ["'self'", 'data:'], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"], formAction: ["'self'"] }, xFrameOptions: 'DENY' }))
  app.use(compress())

  // Bloqueia requisições de escrita vindas de outros sites (CSRF), além do cookie SameSite.
  app.use('/api/*', async (c, next) => {
    if (!['GET', 'HEAD'].includes(c.req.method)) {
      const origin = c.req.header('origin'), host = c.req.header('host')
      if (c.req.header('sec-fetch-site') === 'cross-site' || (origin && host && (!URL.canParse(origin) || new URL(origin).host !== host))) throw new HttpError(403, 'Origem não permitida')
    }
    await next()
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store')
  })
  const tooBig = () => { throw new HttpError(413, 'Arquivo muito grande') }
  const small = bodyLimit({ maxSize: 11 * 1048576, onError: tooBig }), big = bodyLimit({ maxSize: 201 * 1048576, onError: tooBig })
  app.use('/api/*', (c, next) => (c.req.path === '/api/restore' ? big : small)(c, next))

  app.get('/api/health', (c) => c.json({ ok: !!db.get('SELECT 1 ok'), app: 'prumo' }))
  app.route('/api/auth', authRoutes(db))
  app.use('/api/*', requireAuth(db))
  const done = new Map<string, string>()
  app.use('/api/*', async (c, next) => {
    // Uma vez por dia e por usuário, estende as recorrências até o horizonte de 12 meses.
    const uid = c.get('uid')
    if (done.get(uid) !== today()) { materialize(db, uid); done.set(uid, today()) }
    await next()
  })
  app.route('/api', coreRoutes(db))
  app.route('/api', fileRoutes(db))
  app.all('/api/*', () => { throw new HttpError(404, 'Recurso não encontrado') })

  if (dist) {
    app.use('/assets/*', async (c, next) => { await next(); if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable') })
    app.use('*', serveStatic({ root: dist }))
    app.get('*', (c) => c.html(readFileSync(`${dist}/index.html`, 'utf8')))
  }
  return app
}
