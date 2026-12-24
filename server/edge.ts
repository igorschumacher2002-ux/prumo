import { createApp } from './app.ts'
import { DB } from './db.ts'
import { pgDriver } from './pg.ts'

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined
declare const Deno: { env: { get(k: string): string | undefined }; serve(f: (r: Request) => Response | Promise<Response>): void }

/** Entrada do servidor no Supabase (Edge Function "prumo"). O endereço público é /functions/v1/prumo/api/... */
export function start(origins: string[]) {
  const db = new DB(pgDriver(Deno.env.get('SUPABASE_DB_URL')!, 4))
  const app = createApp(db, { origins, ip: (c) => c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0].trim() ?? 'local' })
  // O ambiente do Supabase às vezes dorme com a resposta do banco já pronta e só acorda no pedido seguinte.
  // Enquanto houver pedido em andamento, um pulso curto o mantém acordado.
  let active = 0, pulse: ReturnType<typeof setInterval> | undefined
  const done = () => { if (--active === 0) { clearInterval(pulse); pulse = undefined } }
  Deno.serve((req) => {
    active++
    pulse ??= setInterval(() => {}, 25)
    const url = new URL(req.url), at = url.pathname.indexOf('/api/')
    if (at > 0) { url.pathname = url.pathname.slice(at); req = new Request(url, req) }
    const res = Promise.resolve(app.fetch(req)).finally(done)
    // Se o navegador desistir do pedido no meio, a transação ainda termina e devolve a conexão.
    if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(res.catch(() => {}))
    return res
  })
}
