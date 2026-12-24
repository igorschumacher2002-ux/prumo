import postgres from 'postgres'
import type { Driver, Query } from './db.ts'

/** Postgres de verdade (Supabase ou outro servidor). */
export function pgDriver(url: string, max = 4): Driver {
  const sql = postgres(url, {
    max, idle_timeout: 20, connect_timeout: 15, prepare: false, onnotice: () => {},
    connection: { search_path: 'prumo', application_name: 'prumo' },
    types: { bigint: { to: 20, from: [20], parse: Number, serialize: String } } as any, // valores em centavos cabem com folga em Number
  })
  const on = (s: postgres.Sql | postgres.TransactionSql): Query => async (text, params) => { const r = await s.unsafe(text, params as any[]); return { rows: [...r], count: r.count } }
  return { query: on(sql), begin: (fn) => sql.begin((t) => fn(on(t))) as any, close: () => sql.end({ timeout: 3 }) }
}
