import { Buffer } from 'node:buffer'
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { Hono } from 'hono'
import { createMiddleware } from 'hono/factory'
import { z } from 'zod'
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../shared/defaults.ts'
import { type DB, newId, nowIso, type Row } from './db.ts'
import { materialize } from './entries.ts'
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
/** Senha fictícia: um e-mail inexistente demora o mesmo que uma senha errada. */
let dummy: Promise<string> | undefined

/** Limita tentativas de senha: 10 falhas por e-mail (ou 50 por IP) a cada 15 minutos. */
const WINDOW = 15 * 60e3
const blocked = async (db: DB, k: string, max: number) => ((await db.get('SELECT n FROM attempts WHERE key=? AND until>?', k, Date.now()))?.n ?? 0) >= max
const fail = async (db: DB, k: string) => {
  const now = Date.now()
  await db.run('DELETE FROM attempts WHERE until<?', now)
  await db.run('INSERT INTO attempts (key, n, until) VALUES (?,1,?) ON CONFLICT (key) DO UPDATE SET n=attempts.n+1', k, now + WINDOW)
}

const zPassword = z.string().min(8, 'A senha precisa de pelo menos 8 caracteres').max(200)
const zEmail = z.string().trim().toLowerCase().pipe(z.email('E-mail inválido').max(200))

/** O navegador guarda só este código aleatório; o banco guarda apenas o resumo dele. */
async function startSession(db: DB, uid: string) {
  const token = randomBytes(32).toString('base64url')
  await db.run('DELETE FROM sessions WHERE expires_at < ?', Date.now())
  await db.insert('sessions', { token_hash: sha(token), user_id: uid, expires_at: Date.now() + DAYS * 86400e3 })
  return token
}
const bearer = (c: Ctx) => c.req.header('authorization')?.match(/^Bearer ([\w-]{20,200})$/)?.[1]

export async function seedCategories(db: DB, uid: string) {
  const parents: Row[] = [], subs: Row[] = []
  for (const [kind, list] of [['income', INCOME_CATEGORIES], ['expense', EXPENSE_CATEGORIES]] as const)
    list.forEach((c, sort) => {
      const base = { user_id: uid, kind, icon: c.icon, color: c.color, nature: c.nature ?? 'consumo' }, id = newId()
      parents.push({ id, ...base, parent_id: null, name: c.name, sort })
      c.subs.forEach((name, i) => subs.push({ id: newId(), ...base, parent_id: id, name, sort: i }))
    })
  await db.insertMany('categories', [...parents, ...subs])
}
const me = async (db: DB, uid: string) => ({ ...await db.get('SELECT id, name, email, created_at FROM users WHERE id=?', uid), settings: await getSettings(db, uid), today: today() })

export const requireAuth = (db: DB) => createMiddleware<Env>(async (c, next) => {
  const token = bearer(c)
  const s = token ? await db.get('SELECT s.user_id, u.recurrences_on FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?', sha(token), Date.now()) : undefined
  if (!s) throw new HttpError(401, 'Sua sessão expirou. Entre novamente.')
  c.set('uid', s.user_id)
  await db.as(s.user_id, async () => {
    // Uma vez por dia e por usuário, estende as recorrências até o horizonte de 12 meses.
    if (s.recurrences_on !== today()) { await materialize(db, s.user_id); await db.run('UPDATE users SET recurrences_on=? WHERE id=?', today(), s.user_id) }
    await next()
  })
})

export function authRoutes(db: DB, ip: (c: Ctx) => string) {
  const r = new Hono<Env>()
  const open = async () => process.env.ALLOW_SIGNUP !== '0' && (await db.get("SELECT value FROM config WHERE key='allow_signup'"))?.value !== '0'
  r.post('/register', async (c) => {
    if (!await open()) throw new HttpError(403, 'Novos cadastros estão desativados')
    const i = await body(c, z.object({ name: zName, email: zEmail, password: zPassword })), k = `r:${ip(c)}`
    if (await blocked(db, k, 20)) throw new HttpError(429, 'Muitos cadastros em sequência. Aguarde alguns minutos.')
    await fail(db, k)
    const password_hash = await hashPassword(i.password), id = newId()
    await db.tx(async () => {
      if (!await db.run('INSERT INTO users (id, name, email, password_hash, created_at) VALUES (?,?,?,?,?) ON CONFLICT (email) DO NOTHING', id, i.name, i.email, password_hash, nowIso())) throw new HttpError(409, 'Já existe uma conta com este e-mail')
      await seedCategories(db, id)
    })
    return c.json({ ...await me(db, id), token: await startSession(db, id) }, 201)
  })
  r.post('/login', async (c) => {
    const i = await body(c, z.object({ email: zEmail, password: z.string().min(1, 'Informe a senha').max(200) }))
    const ke = `e:${i.email}`, ki = `i:${ip(c)}`
    if (await blocked(db, ke, 10) || await blocked(db, ki, 50)) throw new HttpError(429, 'Muitas tentativas. Aguarde 15 minutos e tente de novo.')
    const u = await db.get('SELECT * FROM users WHERE email=?', i.email)
    const ok = await verify(i.password, u?.password_hash ?? await (dummy ??= hashPassword(randomBytes(16).toString('hex'))))
    if (!u || !ok) { await fail(db, ke); await fail(db, ki); throw new HttpError(401, 'E-mail ou senha incorretos') }
    await db.run('DELETE FROM attempts WHERE key=?', ke)
    return c.json({ ...await me(db, u.id), token: await startSession(db, u.id) })
  })
  r.post('/logout', async (c) => {
    const t = bearer(c)
    if (t) await db.run('DELETE FROM sessions WHERE token_hash=?', sha(t))
    return c.json({ ok: true })
  })
  r.use('/me/*', requireAuth(db))
  r.get('/me', async (c) => c.json(await me(db, c.get('uid'))))
  r.put('/me', async (c) => {
    const uid = c.get('uid'), i = await body(c, z.object({ name: zName, email: zEmail }))
    if (await db.get('SELECT 1 FROM users WHERE email=? AND id<>?', i.email, uid)) throw new HttpError(409, 'Já existe uma conta com este e-mail')
    await db.run('UPDATE users SET name=?, email=? WHERE id=?', i.name, i.email, uid)
    return c.json(await me(db, uid))
  })
  const check = async (uid: string, password: string) => {
    const k = `p:${uid}`
    if (await blocked(db, k, 10)) throw new HttpError(429, 'Muitas tentativas. Aguarde 15 minutos.')
    if (!(await verify(password, (await db.get('SELECT password_hash FROM users WHERE id=?', uid))!.password_hash))) { await fail(db, k); bad('Senha atual incorreta') }
  }
  r.put('/me/password', async (c) => {
    const uid = c.get('uid'), i = await body(c, z.object({ current: z.string().max(200), password: zPassword }))
    await check(uid, i.current)
    await db.run('UPDATE users SET password_hash=? WHERE id=?', await hashPassword(i.password), uid)
    await db.run('DELETE FROM sessions WHERE user_id=?', uid) // encerra os outros aparelhos
    return c.json({ token: await startSession(db, uid) })
  })
  r.post('/me/delete', async (c) => {
    const uid = c.get('uid'), i = await body(c, z.object({ current: z.string().max(200) }))
    await check(uid, i.current)
    // Chaves entre tabelas do próprio usuário são verificadas só no final da transação.
    await db.tx(async () => { await db.run('SET CONSTRAINTS ALL DEFERRED'); await db.run('DELETE FROM users WHERE id=?', uid) })
    return c.json({ ok: true })
  })
  return r
}
