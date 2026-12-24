import { createApp } from './app.ts'
import { DB } from './db.ts'
import { pgDriver } from './pg.ts'

declare const Deno: { env: { get(k: string): string | undefined }; serve(f: (r: Request) => Response | Promise<Response>): void }

/** Entrada do servidor no Supabase (Edge Function "prumo"). O endereço público é /functions/v1/prumo/api/... */
export function start(origins: string[]) {
  const db = new DB(pgDriver(Deno.env.get('SUPABASE_DB_URL')!, 4))
  const app = createApp(db, { origins, ip: (c) => c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0].trim() ?? 'local' })
  Deno.serve((req) => {
    const url = new URL(req.url), at = url.pathname.indexOf('/api/')
    if (at > 0) { url.pathname = url.pathname.slice(at); req = new Request(url, req) }
    return app.fetch(req)
  })
}
