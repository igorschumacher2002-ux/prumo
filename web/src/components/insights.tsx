import { Link } from 'react-router'
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react'
import type { Any } from '../lib/api'

const TONE: Record<string, any> = { critico: [CircleAlert, 'out', 'Urgente'], atencao: [TriangleAlert, 'warn', 'Atenção'], bom: [CircleCheck, 'in', 'Bom sinal'], info: [Info, 'info', 'Informação'] }
export function InsightList({ items, compact }: { items: Any[]; compact?: boolean }) {
  return <ul className="stack" style={{ gap: compact ? 12 : 0 }}>{items.map((i) => { const [C, cls, l] = TONE[i.tone]; const body = <div className={`row top-align ${compact ? '' : 'item'}`} style={{ gap: 12 }}><C size={20} className={cls} style={{ flex: 'none', marginTop: 1 }} aria-label={l} /><div><div style={{ fontWeight: 540 }}>{i.title}</div>{!compact && <p className="muted small" style={{ marginTop: 3 }}>{i.text}</p>}</div></div>; return <li key={i.key}>{i.link ? <Link to={i.link}>{body}</Link> : body}</li> })}</ul>
}
