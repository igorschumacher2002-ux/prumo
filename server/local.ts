import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { PGlite, types } from '@electric-sql/pglite'
import type { Driver, Query } from './db.ts'

/** Postgres embutido, gravado em uma pasta (ou só na memória). Usado no computador e nos testes. */
export async function localDriver(path?: string): Promise<Driver> {
  if (path) mkdirSync(dirname(path), { recursive: true })
  const pg = await PGlite.create(path, { parsers: { [types.INT8]: Number } })
  await pg.exec('CREATE TABLE IF NOT EXISTS public.migrations (name TEXT PRIMARY KEY)')
  const dir = resolve(import.meta.dirname, '../supabase/migrations'), done = new Set((await pg.query<{ name: string }>('SELECT name FROM public.migrations')).rows.map((r) => r.name))
  for (const f of readdirSync(dir).sort()) if (!done.has(f)) await pg.transaction(async (t) => { await t.exec(readFileSync(resolve(dir, f), 'utf8')); await t.query('INSERT INTO public.migrations VALUES ($1)', [f]) })
  await pg.exec('SET search_path TO prumo')
  const on = (x: { query: PGlite['query'] }): Query => async (sql, params) => { const r = await x.query<any>(sql, params as any[]); return { rows: r.rows, count: r.affectedRows ?? 0 } }
  return { query: on(pg), begin: (fn) => pg.transaction((t) => fn(on(t as any))) as any, close: () => pg.close() }
}
