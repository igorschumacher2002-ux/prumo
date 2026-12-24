import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { createMiddleware } from 'hono/factory'
import { z } from 'zod'
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../shared/defaults.ts'
import { type DB, newId, nowIso } from './db.ts'
import { bad, body, type Ctx, type Env, getSettings, HttpError, today, zName } from './lib.ts'

const scrypt = promisify(scryptCb) as (p: string, s: Buffer, n: number, o: object) => Promise<Buffer>
const COST = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }
const DAYS = 30
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  return `scrypt$${salt.toString('hex')}$${(await scrypt(password.normalize('NFKC'), salt, 32, COST)).toString('hex')}`
}
async function verify(password: string, stored: string) {
  const [, salt, hash] = stored.split('$')
  return timingSafeEqual(await scrypt(password.normalize('NFKC'), Buffer.from(salt, 'hex'), 32, COST), Buffer.from(hash, 'hex'))
}
const dummy = hashPassword(randomBytes(16).toString('hex'))

/** Limita tentativas de senha: 10 falhas por e-mail (ou 50 por IP) a cada 15 minutos. */
const fails = new Map<string, { n: number; until: number }>()
const blocked = (k: string, max: number) => { const f = fails.get(k); return !!f && f.until > Date.now() && f.n >= max }
const fail = (k: string) => {
  const f = fails.get(k)
  if (fails.size > 10000) for (const [x, v] of fails) if (v.until < Date.now()) fails.delete(x)
  if (f && f.until > Date.now()) f.n++; else fails.set(k, { n: 1, until: Date.now() + 15 * 60e3 })
}
const ip = (c: Ctx) => (process.env.TRUST_PROXY === '1' && c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim()) || (c.env as any)?.incoming?.socket?.remoteAddress || 'local'

const zPassword = z.string().min(8, 'A senha precisa de pelo menos 8 caracteres').max(200)
const zEmail = z.string().trim().toLowerCase().pipe(z.email('E-mail inválido').max(200))

function startSession(db: DB, c: Ctx, uid: string) {
  const token = randomBytes(32).toString('base64url'), age = DAYS * 86400
  db.run('DELETE FROM sessions WHERE expires_at < ?', Date.now())
  db.insert('sessions', { token_hash: sha(token), user_id: uid, expires_at: Date.now() + age * 1000 })
  const secure = process.env.COOKIE_SECURE === '1' || c.req.header('x-forwarded-proto') === 'https' || c.req.url.startsWith('https:')
  setCookie(c, 'sid', token, { httpOnly: true, sameSite: 'Lax', path: '/', maxAge: age, secure })
}
export function seedCategories(db: DB, uid: string) {
  for (const [kind, list] of [['income', INCOME_CATEGORIES], ['expense', EXPENSE_CATEGORIES]] as const)
    list.forEach((c, sort) => {
      const base = { user_id: uid, kind, icon: c.icon, color: c.color, nature: c.nature ?? 'consumo' }
      const parent = db.insert('categories', { id: newId(), ...base, parent_id: null, name: c.name, sort })
      c.subs.forEach((name, i) => db.insert('categories', { id: newId(), ...base, parent_id: parent.id, name, sort: i }))
    })
}
const me = (db: DB, uid: string) => ({ ...db.get('SELECT id, name, email, created_at FROM users WHERE id=?', uid), settings: getSettings(db, uid), today: today() })

export const requireAuth = (db: DB) => createMiddleware<Env>(async (c, next) => {
  const token = getCookie(c, 'sid')
  const s = token ? db.get('SELECT user_id, expires_at FROM sessions WHERE token_hash=?', sha(token)) : undefined
  if (!s || s.expires_at < Date.now()) throw new HttpError(401, 'Sua sessão expirou. Entre novamente.')
  c.set('uid', s.user_id)
  await next()
})

export function authRoutes(db: DB) {
  fails.clear()
  const r = new Hono<Env>()
  r.post('/register', async (c) => {
    if (process.env.ALLOW_SIGNUP === '0') throw new HttpError(403, 'Novos cadastros estão desativados neste servidor')
    const i = await body(c, z.object({ name: zName, email: zEmail, password: zPassword }))
    if (blocked(`r:${ip(c)}`, 20)) throw new HttpError(429, 'Muitos cadastros em sequência. Aguarde alguns minutos.')
    fail(`r:${ip(c)}`)
    const password_hash = await hashPassword(i.password)
    const id = db.tx(() => {
      if (db.get('SELECT 1 FROM users WHERE email=?', i.email)) throw new HttpError(409, 'Já existe uma conta com este e-mail')
      const u = db.insert('users', { id: newId(), name: i.name, email: i.email, password_hash, created_at: nowIso() })
      seedCategories(db, u.id)
      return u.id
    })
    startSession(db, c, id)
    return c.json(me(db, id), 201)
  })
  r.post('/login', async (c) => {
    const i = await body(c, z.object({ email: zEmail, password: z.string().min(1, 'Informe a senha').max(200) }))
    const ke = `e:${i.email}`, ki = `i:${ip(c)}`
    if (blocked(ke, 10) || blocked(ki, 50)) throw new HttpError(429, 'Muitas tentativas. Aguarde 15 minutos e tente de novo.')
    const u = db.get('SELECT * FROM users WHERE email=?', i.email)
    const ok = await verify(i.password, u?.password_hash ?? await dummy)
    if (!u || !ok) { fail(ke); fail(ki); throw new HttpError(401, 'E-mail ou senha incorretos') }
    fails.delete(ke)
    startSession(db, c, u.id)
    return c.json(me(db, u.id))
  })
  r.post('/logout', (c) => {
    const t = getCookie(c, 'sid')
    if (t) db.run('DELETE FROM sessions WHERE token_hash=?', sha(t))
    deleteCookie(c, 'sid', { path: '/' })
    return c.json({ ok: true })
  })
  r.use('/me', requireAuth(db)); r.use('/me/*', requireAuth(db))
  r.get('/me', (c) => c.json(me(db, c.get('uid'))))
  r.put('/me', async (c) => {
    const uid = c.get('uid'), i = await body(c, z.object({ name: zName, email: zEmail }))
    if (db.get('SELECT 1 FROM users WHERE email=? AND id<>?', i.email, uid)) throw new HttpError(409, 'Já existe uma conta com este e-mail')
    db.run('UPDATE users SET name=?, email=? WHERE id=?', i.name, i.email, uid)
    return c.json(me(db, uid))
  })
  const check = async (uid: string, password: string) => {
    const k = `p:${uid}`
    if (blocked(k, 10)) throw new HttpError(429, 'Muitas tentativas. Aguarde 15 minutos.')
    if (!(await verify(password, db.get('SELECT password_hash FROM users WHERE id=?', uid)!.password_hash))) { fail(k); bad('Senha atual incorreta') }
  }
  r.put('/me/password', async (c) => {
    const uid = c.get('uid'), i = await body(c, z.object({ current: z.string().max(200), password: zPassword }))
    await check(uid, i.current)
    db.run('UPDATE users SET password_hash=? WHERE id=?', await hashPassword(i.password), uid)
    db.run('DELETE FROM sessions WHERE user_id=?', uid) // encerra os outros aparelhos
    startSession(db, c, uid)
    return c.json({ ok: true })
  })
  r.post('/me/delete', async (c) => {
    const uid = c.get('uid'), i = await body(c, z.object({ current: z.string().max(200) }))
    await check(uid, i.current)
    // Chaves entre tabelas do próprio usuário são verificadas só no final da transação.
    db.tx(() => { db.raw.exec('PRAGMA defer_foreign_keys = ON'); db.run('DELETE FROM users WHERE id=?', uid) })
    deleteCookie(c, 'sid', { path: '/' })
    return c.json({ ok: true })
  })
  return r
}
