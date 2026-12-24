import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { secureHeaders } from 'hono/secure-headers'
import { ZodError } from 'zod'
import { authRoutes, requireAuth } from './auth.ts'
import type { DB } from './db.ts'
import { type Ctx, type Env, HttpError } from './lib.ts'
import { coreRoutes } from './routes/core.ts'
import { fileRoutes, MAX_BACKUP } from './routes/files.ts'

interface Options {
  /** Sites autorizados a chamar a API pelo navegador, além do próprio endereço. */
  origins?: string[]
  /** De onde vem o endereço de quem chama, para limitar tentativas de senha. */
  ip?: (c: Ctx) => string
}
export function createApp(db: DB, { origins = [], ip = () => 'local' }: Options = {}) {
  const app = new Hono<Env>()
  app.onError((e, c) => {
    if (e instanceof HttpError) return c.json({ error: e.message }, e.status as 400)
    if (e instanceof ZodError) return c.json({ error: e.issues[0]?.message ?? 'Dados inválidos', fields: Object.fromEntries(e.issues.map((i) => [i.path.join('.'), i.message])) }, 400)
    console.error(e)
    return c.json({ error: 'Algo deu errado no servidor. Tente novamente.' }, 500)
  })
  app.use(secureHeaders({ crossOriginResourcePolicy: 'cross-origin', contentSecurityPolicy: { defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'blob:'], fontSrc: ["'self'", 'data:'], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"], formAction: ["'self'"] }, xFrameOptions: 'DENY' }))
  // A sessão vai no cabeçalho Authorization, nunca em cookie: outro site não consegue agir em nome da pessoa.
  app.use('/api/*', cors({ origin: origins, allowMethods: ['GET', 'POST', 'PUT', 'DELETE'], allowHeaders: ['Authorization', 'Content-Type', 'x-region'], maxAge: 86400 }))
  app.use('/api/*', async (c, next) => { await next(); if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store') })
  const tooBig = () => { throw new HttpError(413, 'Arquivo muito grande') }
  const small = bodyLimit({ maxSize: 11 * 1048576, onError: tooBig }), big = bodyLimit({ maxSize: MAX_BACKUP + 1048576, onError: tooBig })
  app.use('/api/*', (c, next) => (c.req.path === '/api/restore' ? big : small)(c, next))

  app.get('/api/health', async (c) => c.json({ ok: !!await db.get('SELECT 1 ok'), app: 'prumo' }))
  app.route('/api/auth', authRoutes(db, ip))
  app.use('/api/*', requireAuth(db))
  app.route('/api', coreRoutes(db))
  app.route('/api', fileRoutes(db))
  app.all('/api/*', () => { throw new HttpError(404, 'Recurso não encontrado') })
  return app
}
