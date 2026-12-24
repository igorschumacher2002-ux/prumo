import { QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { AlertCircle, Check } from 'lucide-react'
import { formatMoney } from '../../../shared/money'

export type Any = Record<string, any>
export class ApiError extends Error { status: number; constructor(m: string, s: number) { super(m); this.status = s } }

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let r: Response
  try {
    r = await fetch('/api' + path, { method, credentials: 'same-origin', headers: body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : undefined, body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body) })
  } catch { throw new ApiError('Sem conexão com o servidor. Verifique sua internet e tente de novo.', 0) }
  const j = await r.json().catch(() => null)
  if (!r.ok) {
    if (r.status === 401 && !path.startsWith('/auth/')) client.setQueryData(['/auth/me'], null)
    throw new ApiError(j?.error ?? 'Não foi possível concluir. Tente novamente.', r.status)
  }
  return j as T
}
export const client = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: (n, e) => n < 1 && (e as ApiError).status === 0 } } })
/** Troca o usuário atual e descarta tudo que era do anterior. */
export function setUser(me: Any | null) {
  client.setQueryData(['/auth/me'], me)
  client.removeQueries({ predicate: (q) => q.queryKey[0] !== '/auth/me' })
}
export const useGet = <T = Any,>(path: string | null) => useQuery<T>({ queryKey: [path], queryFn: () => api<T>('GET', path!), enabled: !!path, placeholderData: path ? (p) => p : undefined })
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
