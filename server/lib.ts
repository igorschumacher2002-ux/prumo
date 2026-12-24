import type { Context } from 'hono'
import { z } from 'zod'
import { isValidDate, todayIn } from '../shared/dates.ts'
import { type DB, newId, nowIso, type Row } from './db.ts'

export type Env = { Variables: { uid: string } }
export type Ctx = Context<Env>

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}
export const bad = (msg: string): never => { throw new HttpError(400, msg) }

let fixedToday: string | null = null
/** Usado apenas nos testes, para simular a passagem do tempo. */
export const setToday = (d: string | null) => { fixedToday = d }
export const today = () => fixedToday ?? todayIn(process.env.APP_TZ || 'America/Sao_Paulo')

export const zDate = z.string().refine(isValidDate, 'Data inválida')
export const zMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mês inválido')
export const zMoney = z.number().int().min(0).max(1e13)
export const zPositive = z.number({ error: 'Informe um valor' }).int().min(1, 'O valor deve ser maior que zero').max(1e13, 'Valor muito alto')
export const zSigned = z.number().int().min(-1e13).max(1e13)
export const zName = z.string({ error: 'Informe um nome' }).trim().min(1, 'Informe um nome').max(120, 'Nome muito longo')
export const zText = z.string().trim().max(2000).default('')
export const zColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida')
export const zId = z.string().min(1).max(64)
export const zOptId = z.preprocess((v) => v || null, zId.nullable())

export async function body<T extends z.ZodType>(c: Ctx, schema: T): Promise<z.infer<T>> {
  const json = await c.req.json().catch(() => bad('Requisição inválida'))
  return schema.parse(json)
}

/** Garante que o registro existe E pertence ao usuário. Toda chave estrangeira vinda do cliente passa por aqui. */
export async function own(db: DB, table: string, uid: string, id: string | null | undefined, label = 'Registro'): Promise<Row> {
  const row = id ? await db.get(`SELECT * FROM ${table} WHERE id=? AND user_id=?`, id, uid) : undefined
  if (!row) throw new HttpError(404, `${label} não encontrado(a)`)
  return row
}

export async function audit(db: DB, uid: string, entity: string, action: 'criou' | 'editou' | 'excluiu' | 'pagou' | 'estornou' | 'restaurou' | 'importou', label: string, before: Row | null, after: Row | null) {
  await db.insert('audit_log', {
    id: newId(), user_id: uid, entity, entity_id: (after ?? before)?.id ?? '', action, label,
    before: before && JSON.stringify(before), after: after && JSON.stringify(after), created_at: nowIso(),
  })
}

export const zSettings = z.object({
  theme: z.enum(['escuro', 'claro']).default('escuro'),
  currency: z.enum(['BRL', 'USD', 'EUR', 'GBP', 'ARS', 'PYG']).default('BRL'),
  monthStart: z.number().int().min(1).max(28).default(1),
  alertDays: z.number().int().min(0).max(30).default(3),
  alertBills: z.boolean().default(true),
  alertBudgets: z.boolean().default(true),
  alertBrowser: z.boolean().default(false),
  hideValues: z.boolean().default(false),
  filters: z.array(z.object({ name: z.string().trim().min(1).max(60), path: z.string().max(40), query: z.string().max(600) })).max(30).default([]),
})
export type Settings = z.infer<typeof zSettings>
export const getSettings = async (db: DB, uid: string): Promise<Settings> =>
  zSettings.parse(JSON.parse((await db.get('SELECT settings FROM users WHERE id=?', uid))?.settings || '{}'))
