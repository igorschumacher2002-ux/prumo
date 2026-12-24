import { QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { AlertCircle, Check } from 'lucide-react'
import { formatMoney } from '../../../shared/money'

export type Any = Record<string, any>
export class ApiError extends Error { status: number; constructor(m: string, s: number) { super(m); this.status = s } }

const BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '')
/** Arquivos da pasta public: o site pode estar em um subcaminho, como no GitHub Pages. */
export const asset = (name: string) => import.meta.env.BASE_URL + name

export const session = {
  get token() { return localStorage.getItem('sessao') },
  set token(t: string | null) { if (t) localStorage.setItem('sessao', t); else localStorage.removeItem('sessao') },
}
async function send(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  const headers: Record<string, string> = {}, form = body instanceof FormData, token = session.token
  if (import.meta.env.VITE_API_REGION) headers['x-region'] = import.meta.env.VITE_API_REGION // roda ao lado do banco, não perto de quem chama
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined && !form) headers['Content-Type'] = 'application/json'
  let r: Response
  // Um servidor adormecido acorda com outro pedido. Repetir a gravação poderia duplicá-la; um toque à parte, não.
  const nudge = setInterval(() => { fetch(BASE + '/health', { credentials: 'omit', headers: headers['x-region'] ? { 'x-region': headers['x-region'] } : {} }).catch(() => {}) }, 3000)
  try { r = await fetch(BASE + path, { method, signal, credentials: 'omit', headers, body: form ? body : body === undefined ? undefined : JSON.stringify(body) }) } catch { throw new ApiError('Sem conexão com o servidor. Verifique sua internet e tente de novo.', 0) } finally { clearInterval(nudge) }
  if (r.ok) return r
  // Outra aba pode ter entrado de novo enquanto esta requisição estava no caminho.
  if (r.status === 401 && token && session.token === token && !/^\/auth\/(login|register)$/.test(path)) { session.token = null; client.setQueryData(['/auth/me'], null) }
  const j = await r.json().catch(() => null)
  throw new ApiError(j?.error ?? 'Não foi possível concluir. Tente novamente.', r.status)
}
export async function api<T = any>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const j = await (await send(method, path, body, signal)).json().catch(() => { throw new ApiError('Resposta inválida do servidor. Tente novamente.', 0) })
  if (j && typeof j === 'object' && typeof j.token === 'string') { const { token, ...rest } = j; session.token = token; return rest as T }
  return j as T
}
export const fetchBlob = async (path: string) => (await send('GET', path)).blob()
export function saveFile(data: Blob, name: string) {
  const a = document.createElement('a'), url = URL.createObjectURL(data)
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
export const client = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: (n, e) => n < 1 && (e as ApiError).status === 0 } } })
/** Troca o usuário atual e descarta tudo que era do anterior. */
export function setUser(me: Any | null) {
  if (!me) session.token = null
  client.setQueryData(['/auth/me'], me)
  client.removeQueries({ predicate: (q) => q.queryKey[0] !== '/auth/me' })
}
export const useGet = <T = Any,>(path: string | null) => useQuery<T>({ queryKey: [path], queryFn: () => api<T>('GET', path!, undefined, AbortSignal.timeout(12_000)), enabled: !!path, placeholderData: path ? (p) => p : undefined })
export const useList = (path: string) => useGet<Any[]>(path).data ?? []

/** Envia, avisa o usuário e recalcula tudo na tela: um lançamento afeta saldos, faturas, metas e gráficos. */
export function useAct() {
  const qc = useQueryClient(), toast = useToast(), [busy, setBusy] = useState(false), lock = useRef(false)
  const act = useCallback(async <T = Any,>(method: string, path: string, body?: unknown, ok?: string): Promise<T | null> => {
    if (lock.current) return null
    lock.current = true; setBusy(true)
    try {
      const r = await api<T>(method, path, body)
      await qc.invalidateQueries()
      if (ok) toast(ok)
      return r
    } catch (e) { toast((e as Error).message, true); return null } finally { lock.current = false; setBusy(false) }
  }, [qc, toast])
  return { act, busy }
}

const ToastCtx = createContext<(m: string, err?: boolean) => void>(() => {})
export const useToast = () => useContext(ToastCtx)
export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<{ id: number; m: string; err?: boolean }[]>([]), ref = useRef<HTMLDivElement>(null)
  const push = useCallback((m: string, err?: boolean) => {
    const id = Date.now() + Math.random()
    setList((l) => [...l.slice(-2), { id, m, err }])
    setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), err ? 6000 : 3200)
  }, [])
  useEffect(() => { // reabre como popover para ficar acima de qualquer janela modal
    const el = ref.current; if (!el) return
    if (el.matches(':popover-open')) el.hidePopover()
    if (list.length) el.showPopover()
  }, [list])
  return <ToastCtx.Provider value={push}>{children}<div className="toasts" popover="manual" ref={ref} role="status" aria-live="polite">{list.map((t) => <div key={t.id} className={`toast ${t.err ? 'err' : ''}`}>{t.err ? <AlertCircle size={18} /> : <Check size={18} />}{t.m}</div>)}</div></ToastCtx.Provider>
}

export const MeCtx = createContext<Any>(null as any)
export const useMe = () => useContext(MeCtx)
export function useMoney() {
  const { settings } = useMe()
  return (cents: number, sign = false) => settings.hideValues ? '••••' : `${sign && cents > 0 ? '+' : ''}${formatMoney(cents, settings.currency)}`
}
export const pct = (n: number | null | undefined, d = 0) => (n === null || n === undefined ? '—' : `${(n * 100).toFixed(d).replace('.', ',')}%`)
