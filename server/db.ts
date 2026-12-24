import { AsyncLocalStorage } from 'node:async_hooks'

export type Row = Record<string, any>
export interface Result { rows: Row[]; count: number }
export type Query = (sql: string, params: unknown[]) => Promise<Result>
/** O que muda entre o Postgres do Supabase e o Postgres embutido usado localmente e nos testes. */
export interface Driver { query: Query; begin<T>(fn: (q: Query) => Promise<T>): Promise<T>; close(): Promise<void> }

/** Tabelas com dados do usuário, na ordem em que podem ser reinseridas. */
export const USER_TABLES = ['accounts', 'cards', 'categories', 'recurrences', 'invoices', 'debts', 'transactions', 'invoice_payments',
  'transfers', 'adjustments', 'goals', 'goal_contributions', 'budgets', 'attachments', 'audit_log'] as const

export const newId = () => crypto.randomUUID()
export const nowIso = () => new Date().toISOString()

/** Consultas a estas tabelas se repetem a cada linha de um lote; ficam em memória até alguém gravar nelas. */
const CACHEABLE = /^SELECT [^()]* FROM (categories|accounts|cards|invoices) WHERE/
interface Scope { uid?: string; q?: Query; bulk?: { cache: Map<string, Row[]>; pending: { table: string; rows: Row[] }[] } }

export class DB {
  driver: Driver
  private scope = new AsyncLocalStorage<Scope>()
  constructor(driver: Driver) { this.driver = driver }

  /** Tudo que rodar dentro pertence a este usuário: as gravações dele acontecem uma por vez. */
  as<T>(uid: string, fn: () => Promise<T>) { return this.scope.run({ uid }, fn) }

  private async exec(sql: string, p: unknown[]) {
    let n = 0
    return (this.scope.getStore()?.q ?? this.driver.query)(sql.replace(/\?/g, () => `$${++n}`), p.map((x) => x ?? null))
  }
  async all<T = Row>(sql: string, ...p: unknown[]): Promise<T[]> {
    const b = this.scope.getStore()?.bulk
    if (b && CACHEABLE.test(sql)) {
      const k = JSON.stringify([sql, p]), hit = b.cache.get(k)
      if (hit) return hit as T[]
      await this.flush()
      const { rows } = await this.exec(sql, p)
      b.cache.set(k, rows)
      return rows as T[]
    }
    if (b) await this.flush()
    return (await this.exec(sql, p)).rows as T[]
  }
  async get<T = Row>(sql: string, ...p: unknown[]): Promise<T | undefined> { return (await this.all<T>(sql, ...p))[0] }
  async run(sql: string, ...p: unknown[]) {
    const b = this.scope.getStore()?.bulk
    if (b) { await this.flush(); b.cache.clear() }
    return (await this.exec(sql, p)).count
  }

  /** Nomes de colunas vêm sempre do código (nunca do cliente). */
  async insert(table: string, row: Row): Promise<Row> {
    const b = this.scope.getStore()?.bulk
    if (b) {
      if (table !== 'transactions' && table !== 'audit_log') b.cache.clear()
      const last = b.pending.at(-1)
      if (last?.table === table) last.rows.push(row); else b.pending.push({ table, rows: [row] })
    } else await this.write(table, [row])
    return row
  }
  async insertMany(table: string, rows: Row[]) { await this.flush(); await this.write(table, rows) }
  private async write(table: string, rows: Row[]) {
    // Linhas com colunas diferentes não cabem no mesmo comando.
    const groups = new Map<string, Row[]>()
    for (const r of rows) { const k = Object.keys(r).join(','); groups.get(k)?.push(r) ?? groups.set(k, [r]) }
    for (const [cols, list] of groups) {
      const k = cols.split(','), size = Math.max(1, Math.floor(20000 / k.length)), one = `(${k.map(() => '?').join(',')})`
      for (let i = 0; i < list.length; i += size) {
        const part = list.slice(i, i + size)
        await this.exec(`INSERT INTO ${table} (${cols}) VALUES ${part.map(() => one).join(',')}`, part.flatMap((r) => k.map((x) => r[x])))
      }
    }
  }
  private async flush() {
    const b = this.scope.getStore()?.bulk
    if (!b?.pending.length) return
    const list = b.pending; b.pending = []
    for (const x of list) await this.write(x.table, x.rows)
  }
  async update(table: string, userId: string, id: string, row: Row) {
    const k = Object.keys(row)
    if (k.length) await this.run(`UPDATE ${table} SET ${k.map((x) => `${x}=?`).join(',')} WHERE id=? AND user_id=?`, ...k.map((x) => row[x]), id, userId)
  }

  /** Tudo ou nada. Transações do mesmo usuário esperam umas pelas outras, então uma conferência nunca fica velha antes da gravação. */
  async tx<T>(fn: () => Promise<T>): Promise<T> {
    const s = this.scope.getStore()
    if (s?.q) return fn()
    return this.driver.begin((q) => this.scope.run({ ...s, q }, async () => {
      if (s?.uid) await q('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [s.uid])
      return fn()
    }))
  }
  /** Transação que junta gravações repetidas em poucos comandos (parcelas, recorrências, importação). */
  async bulk<T>(fn: () => Promise<T>): Promise<T> {
    return this.tx(() => {
      const s = this.scope.getStore()!
      if (s.bulk) return fn()
      return this.scope.run({ ...s, bulk: { cache: new Map(), pending: [] } }, async () => { const r = await fn(); await this.flush(); return r })
    })
  }
  /** Várias leituras vendo exatamente o mesmo instante do banco. */
  async snapshot<T>(fn: () => Promise<T>): Promise<T> {
    const s = this.scope.getStore()
    if (s?.q) return fn()
    return this.driver.begin((q) => this.scope.run({ ...s, q }, async () => { await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY', []); return fn() }))
  }
}
