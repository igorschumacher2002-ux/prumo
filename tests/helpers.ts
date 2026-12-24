import { after } from 'node:test'
import { createApp } from '../server/app.ts'
import { DB } from '../server/db.ts'
import { localDriver } from '../server/local.ts'
import { pgDriver } from '../server/pg.ts'
import { setToday } from '../server/lib.ts'

/** TEST_DATABASE_URL roda os mesmos testes em um servidor Postgres; cada teste limpa o banco antes. */
async function driver() {
  const url = process.env.TEST_DATABASE_URL
  if (!url) return localDriver()
  const d = pgDriver(url, 4)
  await d.query('TRUNCATE users, attempts, config CASCADE', [])
  after(() => d.close())
  return d
}
export async function setup(today = '2026-12-10') {
  setToday(today)
  const db = new DB(await driver()), app = createApp(db)
  const client = async (email: string) => {
    const reg = await app.request('/api/auth/register', { method: 'POST', body: JSON.stringify({ name: 'Teste', email, password: 'senha-segura' }) })
    const { token } = await reg.json() as any
    const raw = (method: string, path: string, body?: any) => app.request('/api' + path, { method, headers: { authorization: `Bearer ${token}` }, body: body instanceof FormData ? body : body && JSON.stringify(body) })
    const call = async (method: string, path: string, body?: any, expected?: number): Promise<any> => {
      const r = await raw(method, path, body), j = await r.json() as any
      if (expected ? r.status !== expected : !r.ok) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(j)}`)
      return j
    }
    const cats = await call('GET', '/categories') as any[]
    const cat = (name: string, kind = 'expense', parent?: string) => cats.find((c) => c.name === name && c.kind === kind && (!parent || cats.find((p) => p.id === c.parent_id)?.name === parent)).id
    const account = (name = 'Banco', initial = 100000, extra = {}) => call('POST', '/accounts', { name, institution: '', type: 'corrente', initial_cents: initial, color: '#338ced', in_total: true, ...extra })
    const card = (extra = {}) => call('POST', '/cards', { name: 'Roxo', bank: '', brand: 'Visa', limit_cents: 500000, closing_day: 20, due_day: 5, color: '#9887ef', ...extra })
    const tx = (o: any, expected?: number) => call('POST', '/transactions', { type: 'expense', name: 'Item', amount_cents: 1000, category_id: cat('Supermercado'), date: today, status: 'pendente', description: '', notes: '', ...o }, expected)
    const list = async (q = '') => (await call('GET', `/transactions?size=200&${q}`)).items as any[]
    const balance = async (id: string) => (await call('GET', '/accounts')).find((a: any) => a.id === id).balance
    return { raw, call, cat, account, card, tx, list, balance, token }
  }
  return { db, app, client }
}
