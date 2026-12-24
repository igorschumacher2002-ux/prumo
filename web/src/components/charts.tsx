import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { type Any, pct, useMe, useMoney } from '../lib/api'
import { calm } from '../lib/util'

const tick = { fill: 'var(--faint)', fontSize: 12 }
const useAxis = () => { const { settings } = useMe(); return (v: number) => settings.hideValues ? '' : Math.abs(v) >= 1e8 ? `${(v / 1e8).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : Math.abs(v) >= 1e5 ? `${(v / 1e5).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : String(Math.round(v / 100)) }
export const Legend = ({ items }: { items: [string, string][] }) => <div className="legend">{items.map(([c, l]) => <span key={l}><i className="key" style={{ background: c }} />{l}</span>)}</div>

function Tip({ active, payload, label, rows }: Any) {
  if (!active || !payload?.length) return null
  return <div className="tip"><strong>{label ?? payload[0].payload.label}</strong>{rows(payload[0].payload).map(([l, v, c]: string[]) => <div key={l}><span>{c && <i className="key" style={{ background: c }} />}{l}</span><b className="num">{v}</b></div>)}</div>
}

export function IncomeExpense({ data }: { data: Any[] }) {
  const money = useMoney(), axis = useAxis()
  return <>
    <Legend items={[['var(--in-fill)', 'Receitas'], ['var(--out-fill)', 'Despesas']]} />
    <div role="img" aria-label="Gráfico de receitas e despesas por mês; os resultados estão na lista abaixo" style={{ marginTop: 10 }}>
      <ResponsiveContainer width="100%" height={250}><BarChart data={data} barGap={2} barCategoryGap="26%" margin={{ left: -8, right: 4, top: 6 }}>
        <CartesianGrid vertical={false} stroke="var(--line)" /><XAxis dataKey="label" tick={tick} tickLine={false} axisLine={false} minTickGap={6} /><YAxis tick={tick} tickLine={false} axisLine={false} tickFormatter={axis} width={58} />
        <Tooltip cursor={{ fill: 'var(--raised)', opacity: .6 }} content={<Tip rows={(d: Any) => [['Receitas', money(d.income), 'var(--in-fill)'], ['Despesas', money(d.expense), 'var(--out-fill)'], [d.saved >= 0 ? 'Economia' : 'Prejuízo', money(d.saved)]]} />} />
        <Bar dataKey="income" fill="var(--in-fill)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={!calm} animationDuration={500} /><Bar dataKey="expense" fill="var(--out-fill)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={!calm} animationDuration={500} />
      </BarChart></ResponsiveContainer>
    </div>
    <div className="months" role="list" aria-label="Resultado por mês">{data.map((d) => <div key={d.month} role="listitem"><span className="faint">{d.label}</span><b className={`num ${d.saved > 0 ? 'in' : d.saved < 0 ? 'out' : 'faint'}`} title={money(d.saved)}>{!d.income && !d.expense ? '–' : `${d.saved >= 0 ? '▲' : '▼'} ${axis(Math.abs(d.saved))}`}</b></div>)}</div>
  </>
}

export function Donut({ data, onPick, center }: { data: Any[]; onPick?: (id: string) => void; center: [string, string] }) {
  const money = useMoney(), total = data.reduce((s, d) => s + d.total, 0)
  const rest = data.slice(7), shown = rest.length ? [...data.slice(0, 7), { id: '', name: 'Demais categorias', color: '#7d8590', total: rest.reduce((s, d) => s + d.total, 0) }] : data
  return <div style={{ position: 'relative', width: 210, margin: '0 auto' }} role="img" aria-label="Distribuição por categoria; valores na lista ao lado">
    <ResponsiveContainer width="100%" height={210}><PieChart><Pie data={shown} dataKey="total" nameKey="name" innerRadius={70} outerRadius={100} paddingAngle={shown.length > 1 ? 1.5 : 0} stroke="var(--surface)" strokeWidth={2} isAnimationActive={!calm} animationDuration={600} onClick={(d: any) => { const id = d?.id ?? d?.payload?.id; if (id) onPick?.(id) }} style={{ cursor: onPick ? 'pointer' : 'default' }}>{shown.map((d) => <Cell key={d.name} fill={d.color} />)}</Pie>
      <Tooltip content={<Tip rows={(d: Any) => [[d.name, money(d.total), d.color], ['Participação', pct(d.total / total, 1)]]} />} /></PieChart></ResponsiveContainer>
    <div style={{ position: 'absolute', inset: 0, display: 'grid', placeContent: 'center', textAlign: 'center', pointerEvents: 'none', zIndex: -0 }}><span className="faint small">{center[0]}</span><strong className="num">{center[1]}</strong></div>
  </div>
}

export function Trend({ data, dataKey, name, color = 'var(--info-fill)', extra, height = 230, percent }: { data: Any[]; dataKey: string; name: string; color?: string; extra?: [string, string][]; height?: number; percent?: boolean }) {
  const money = useMoney(), axis = useAxis(), id = `g-${dataKey}`, f = (v: number) => (percent ? pct(v, 1) : money(v))
  const common = <><CartesianGrid vertical={false} stroke="var(--line)" /><XAxis dataKey="label" tick={tick} tickLine={false} axisLine={false} minTickGap={16} /><YAxis tick={tick} tickLine={false} axisLine={false} width={58} domain={[(m: number) => Math.min(0, m), (m: number) => Math.max(0, m)]} tickFormatter={percent ? (v) => pct(v) : axis} /><ReferenceLine y={0} stroke="var(--line-strong)" /><Tooltip cursor={{ stroke: 'var(--line-strong)' }} content={<Tip rows={(d: Any) => [[name, f(d[dataKey]), color], ...(extra ?? []).map(([k, l]) => [l, f(d[k])])]} />} /></>
  const dot = data.length < 3 ? { r: 4, fill: color, strokeWidth: 0 } : false
  return <div role="img" aria-label={`${name} ao longo do tempo`}><ResponsiveContainer width="100%" height={height}>{percent
    ? <LineChart data={data} margin={{ left: -8, right: 8, top: 8 }}>{common}<Line dataKey={dataKey} stroke={color} strokeWidth={2} dot={{ r: 4, fill: color, strokeWidth: 0 }} connectNulls isAnimationActive={!calm} animationDuration={500} /></LineChart>
    : <AreaChart data={data} margin={{ left: -8, right: 8, top: 8 }}><defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity=".28" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>{common}<Area dataKey={dataKey} stroke={color} strokeWidth={2} fill={`url(#${id})`} dot={dot} isAnimationActive={!calm} animationDuration={500} /></AreaChart>}</ResponsiveContainer></div>
}

/** Ranking horizontal: rótulo e valor sempre visíveis, então a cor nunca é a única pista. */
export function Ranking({ data: all, onPick, color, limit = Infinity }: { data: Any[]; onPick?: (d: Any) => void; color?: string; limit?: number }) {
  // O que passa do limite vira uma linha só: assim a lista sempre soma o total e as porcentagens são do todo.
  const rest = all.slice(limit), data = rest.length ? [...all.slice(0, limit), { id: '', name: 'Demais categorias', color: '#7d8590', total: rest.reduce((s, d) => s + d.total, 0) }] : all
  const money = useMoney(), total = data.reduce((s, d) => s + d.total, 0), max = Math.max(1, ...data.map((d) => d.total))
  return <ul className="stack" style={{ gap: 4 }}>{data.map((d) => {
    const inner = <><span className="row between"><span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}><i className="key" style={{ background: d.color ?? color ?? 'var(--info-fill)' }} />{d.name}</span><span className="num"><span className="faint small">{pct(d.total / total)}</span>{'  '}<b style={{ fontWeight: 560 }}>{money(d.total)}</b></span></span><span className="bar" style={{ height: 6, marginTop: 6 }}><i style={{ width: `${(d.total / max) * 100}%`, background: d.color ?? color ?? 'var(--info-fill)' }} /></span></>
    return <li key={d.id ?? d.key ?? d.name}>{onPick && d.id !== '' ? <button className="hover" style={{ display: 'block', width: '100%', padding: '7px 0' }} onClick={() => onPick(d)}>{inner}</button> : <div style={{ padding: '7px 0' }}>{inner}</div>}</li>
  })}</ul>
}
