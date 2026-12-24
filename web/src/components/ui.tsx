import { type FormEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import * as I from 'lucide-react'
import { monthName, ymAdd } from '../../../shared/dates'
import { formatMoney } from '../../../shared/money'
import { fold } from '../lib/util'
import { type Any, useMe } from '../lib/api'

export const ICONS: Record<string, I.LucideIcon> = {
  briefcase: I.Briefcase, clock: I.Clock, moon: I.Moon, percent: I.Percent, award: I.Award, pie: I.PieChart, cart: I.ShoppingCart, food: I.Utensils, bus: I.Bus, laptop: I.Laptop, hammer: I.Hammer, wrench: I.Wrench, tag: I.Tag, trending: I.TrendingUp, home: I.Home, users: I.Users, shield: I.Shield, undo: I.Undo2, gift: I.Gift, more: I.Shapes,
  car: I.Car, health: I.HeartPulse, education: I.GraduationCap, subscription: I.MonitorPlay, bag: I.ShoppingBag, ticket: I.Ticket, paw: I.PawPrint, receipt: I.Receipt, landmark: I.Landmark, card: I.CreditCard, target: I.Target, plane: I.Plane, phone: I.Smartphone, piggy: I.PiggyBank, coffee: I.Coffee, dumbbell: I.Dumbbell, music: I.Music, book: I.BookOpen, baby: I.Baby, zap: I.Zap,
}
export function Chip({ icon, color, sm }: { icon: string; color?: string; sm?: boolean }) {
  const C = ICONS[icon] ?? I.Shapes
  return <span className={`chip ${sm ? 'sm' : ''}`} style={{ '--c': color } as any}><C size={sm ? 15 : 19} aria-hidden /></span>
}

export function Modal({ title, onClose, children, footer, onSubmit, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; onSubmit?: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId()
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close() }, [])
  const inner = <><div className="m-head"><h2 id={id}>{title}</h2><button type="button" className="ico" onClick={onClose} aria-label="Fechar"><I.X size={20} /></button></div><div className="m-body">{children}</div>{footer && <div className="m-foot">{footer}</div>}</>
  return (
    <dialog ref={ref} className={wide ? 'wide' : ''} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); if (e.target === ref.current) onClose() }} onMouseDown={(e) => e.target === ref.current && onClose()}>
      {onSubmit ? <form noValidate onSubmit={(e: FormEvent) => { e.preventDefault(); e.stopPropagation(); onSubmit() }}>{inner}</form> : inner}
    </dialog>
  )
}
export function Confirm({ title, text, action, onYes, onClose, busy, children }: { title: string; text?: ReactNode; action: string; onYes: () => void; onClose: () => void; busy?: boolean; children?: ReactNode }) {
  return <Modal title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn add-out" disabled={busy} onClick={onYes}>{action}</button></>}><div className="stack">{text && <p className="muted">{text}</p>}{children}</div></Modal>
}

export const Field = ({ label, hint, full, children, className = '' }: { label: string; hint?: ReactNode; full?: boolean; children: ReactNode; className?: string }) =>
  <label className={`field ${full ? 'full' : ''} ${className}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>

/** Digitação como em app de banco: os números entram pelos centavos. */
export function MoneyInput({ value, onChange, autoFocus, allowNegative, ...rest }: { value: number | null; onChange: (v: number) => void; autoFocus?: boolean; allowNegative?: boolean; 'aria-label'?: string; id?: string }) {
  const { settings } = useMe(), v = value ?? 0
  return <input {...rest} inputMode="numeric" className="num" autoFocus={autoFocus} value={formatMoney(v, settings.currency)} onFocus={(e) => { const n = e.target.value.length; e.target.setSelectionRange(n, n) }}
    onKeyDown={(e) => { if (allowNegative && e.key === '-') { e.preventDefault(); onChange(-v) } }}
    onChange={(e) => { const s = e.target.value, n = Number(s.replace(/\D/g, '').slice(0, 13)); onChange(allowNegative && s.includes('-') ? -n : n) }} />
}
export const Seg = <T extends string>({ value, options, onChange, fill, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; fill?: boolean; label?: string }) =>
  <div className={`seg ${fill ? 'fill' : ''}`} role="group" aria-label={label}>{options.map(([k, l]) => <button type="button" key={k} aria-pressed={k === value} onClick={() => onChange(k)}>{l}</button>)}</div>
export const Check = ({ checked, onChange, children, hint }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; hint?: ReactNode }) =>
  <label className="check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{children}{hint && <small>{hint}</small>}</span></label>

export function CategoryPicker({ cats, kind, value, onChange, placeholder = 'Buscar categoria', topOnly, exclude }: { cats: Any[]; kind: 'income' | 'expense'; value: string; onChange: (id: string) => void; placeholder?: string; topOnly?: boolean; exclude?: string[] }) {
  const [open, setOpen] = useState(false), [q, setQ] = useState(''), [at, setAt] = useState(0), list = useRef<HTMLUListElement>(null), id = useId()
  const cur = cats.find((c) => c.id === value), parent = cur?.parent_id ? cats.find((c) => c.id === cur.parent_id) : null
  const options = useMemo(() => {
    const f = fold(q), mine = cats.filter((c) => c.kind === kind && !exclude?.includes(c.id))
    return mine.filter((c) => !c.parent_id).flatMap((p) => {
      const hit = fold(p.name).includes(f), subs = topOnly ? [] : mine.filter((c) => c.parent_id === p.id && (hit || fold(c.name).includes(f)))
      return hit || subs.length ? [p, ...subs] : []
    })
  }, [cats, kind, q, topOnly, exclude])
  useEffect(() => { setAt(q ? Math.max(0, options.findIndex((o) => fold(o.name).startsWith(fold(q)))) : 0) }, [q, open])
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: 'nearest' }) }, [at])
  const pick = (o?: Any) => { if (o) { onChange(o.id); setOpen(false); setQ('') } }
  return (
    <div className="combo">
      <input role="combobox" aria-expanded={open} aria-controls={id} aria-activedescendant={open ? `${id}-${at}` : undefined} autoComplete="off" placeholder={placeholder}
        value={open ? q : cur ? (parent ? `${parent.name} › ${cur.name}` : cur.name) : ''} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={() => { setOpen(false); setQ('') }} onChange={(e) => { setOpen(true); setQ(e.target.value) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setAt((a) => Math.min(options.length - 1, a + 1)) }
          if (e.key === 'ArrowUp') { e.preventDefault(); setAt((a) => Math.max(0, a - 1)) }
          if (e.key === 'Enter' && open) { e.preventDefault(); pick(options[at]) }
          if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false) }
        }} />
      {open && <ul role="listbox" id={id} ref={list}>{options.map((o, i) => <li key={o.id} id={`${id}-${i}`} role="option" aria-selected={i === at} className={o.parent_id ? 'sub' : ''} onMouseEnter={() => setAt(i)} onMouseDown={(e) => { e.preventDefault(); pick(o) }}>{!o.parent_id && <Chip icon={o.icon} color={o.color} sm />}{o.name}</li>)}{!options.length && <li className="muted">Nenhuma categoria encontrada</li>}</ul>}
    </div>
  )
}

export function MonthNav({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  return <div className="row" style={{ gap: 2 }}><button className="ico" aria-label="Mês anterior" onClick={() => onChange(ymAdd(month, -1))}><I.ChevronLeft size={20} /></button><strong style={{ minWidth: 142, textAlign: 'center', fontWeight: 560 }}>{monthName(month)}</strong><button className="ico" aria-label="Próximo mês" onClick={() => onChange(ymAdd(month, 1))}><I.ChevronRight size={20} /></button></div>
}
export const Bar = ({ value, color = 'var(--info-fill)', extra = 0, label }: { value: number; color?: string; extra?: number; label: string }) => {
  const a = Math.min(100, Math.max(0, value * 100)), b = Math.min(100 - a, Math.max(0, extra * 100))
  return <div className="bar" role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={label}><i style={{ width: `${a}%`, background: color }} />{b > 0 && <i style={{ width: `${b}%`, background: color, opacity: .35 }} />}</div>
}
export const Empty = ({ icon: C = I.Inbox, title, text, children }: { icon?: I.LucideIcon; title: string; text?: string; children?: ReactNode }) => <div className="empty"><C size={30} strokeWidth={1.6} aria-hidden /><h3>{title}</h3>{text && <p>{text}</p>}{children}</div>
export const Stat = ({ label, value, sub, tone = '' }: { label: string; value: ReactNode; sub?: ReactNode; tone?: string }) => <div className="stat"><span className="muted small">{label}</span><b className={`num ${tone}`}>{value}</b>{sub && <span className="faint small">{sub}</span>}</div>
export const Loading = ({ q }: { q: { error: unknown; refetch: () => void } }) => q.error ? <div className="card"><Empty icon={I.WifiOff} title="Não foi possível carregar" text={(q.error as Error).message}><button className="btn" onClick={() => q.refetch()}>Tentar de novo</button></Empty></div> : <div className="stack" aria-busy="true" aria-label="Carregando"><div className="skeleton" /><div className="skeleton" /></div>
export const STATES: Record<string, [string, string]> = { prevista: ['Prevista', 'info'], recebida: ['Recebida', 'in'], pendente: ['Pendente', 'warn'], pago: ['Pago', 'in'], atrasado: ['Atrasado', 'out'], fatura: ['Na fatura', 'info'], cancelado: ['Cancelado', ''] }
export const StateTag = ({ s, income }: { s: string; income?: boolean }) => <span className={`tag ${STATES[s]?.[1]}`}>{income && s === 'atrasado' ? 'Não recebida' : STATES[s]?.[0]}</span>
