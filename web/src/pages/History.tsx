import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { History as Clock, RotateCcw } from 'lucide-react'
import { formatDate } from '../../../shared/dates'
import { type Any, useAct, useGet, useMoney } from '../lib/api'
import { Confirm, Empty, Loading, STATES } from '../components/ui'

const F: Record<string, string> = { name: 'Nome', amount_cents: 'Valor', gross_cents: 'Valor bruto', date: 'Data', paid_date: 'Pagamento', status: 'Status', description: 'Descrição', notes: 'Observações', initial_cents: 'Saldo inicial', limit_cents: 'Limite', closing_day: 'Fechamento', due_day: 'Vencimento', target_cents: 'Valor desejado', deadline: 'Prazo', monthly_cents: 'Aporte mensal', installment_cents: 'Parcela', installments_total: 'Total de parcelas', institution: 'Instituição', color: 'Cor', category_id: 'Categoria', account_id: 'Conta', card_id: 'Cartão', payment_method: 'Forma de pagamento' }
const E: [string, string][] = [['', 'Tudo'], ['transactions', 'Lançamentos'], ['transfers', 'Transferências'], ['invoice_payments', 'Pagamentos de fatura'], ['accounts', 'Contas'], ['cards', 'Cartões'], ['debts', 'Dívidas'], ['goals', 'Metas'], ['categories', 'Categorias']]
const TONE: Record<string, string> = { criou: 'in', editou: 'info', excluiu: 'out', pagou: 'in', estornou: 'warn', restaurou: 'info', importou: 'in' }

export function HistoryPage() {
  const [sp, setSp] = useSearchParams(), [entity, setEntity] = useState(''), [page, setPage] = useState(1), id = sp.get('id') ?? '', money = useMoney(), { act, busy } = useAct(), [ask, setAsk] = useState<Any | null>(null), q = useGet(`/history?entity=${entity}&id=${id}&page=${page}`)
  if (!q.data) return <Loading q={q} />
  const show = (k: string, v: any) => v === null || v === '' || v === undefined ? 'vazio' : k.endsWith('_cents') ? money(v) : /date|deadline/.test(k) ? formatDate(v) : k === 'status' ? STATES[v]?.[0] ?? v : /_id$/.test(k) ? 'alterada' : String(v)
  return <>
    <div className="head"><h1>Histórico de alterações</h1><div className="row">{id && <button className="btn sm" onClick={() => setSp({})}>Ver tudo</button>}<select aria-label="Filtrar" style={{ width: 'auto' }} value={entity} onChange={(e) => { setEntity(e.target.value); setPage(1) }}>{E.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div></div>
    <section className="card flush">{q.data.items.map((h: Any) => { const diff = h.before && h.after ? Object.keys(F).filter((k) => k in h.after && h.before[k] !== h.after[k]) : []; return <div className="item" key={h.id} style={{ alignItems: 'flex-start' }}><span className={`tag ${TONE[h.action]}`} style={{ minWidth: 80, justifyContent: 'center' }}>{h.action[0].toUpperCase() + h.action.slice(1)}</span><div className="grow"><div style={{ fontWeight: 530 }}>{h.label}{h.action === 'excluiu' && h.before?.amount_cents ? <span className="muted num"> {money(h.before.amount_cents)}</span> : ''}</div>{diff.map((k) => <div key={k} className="muted small">{F[k]}: {show(k, h.before[k])} → {show(k, h.after[k])}</div>)}<div className="faint small">{new Date(h.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</div></div>{h.restorable && <button className="btn sm" onClick={() => setAsk(h)}><RotateCcw size={15} />{h.action === 'excluiu' ? 'Restaurar' : 'Voltar a esta versão'}</button>}</div> })}{!q.data.items.length && <Empty icon={Clock} title="Nenhuma alteração registrada" />}</section>
    {(page > 1 || q.data.more) && <div className="row" style={{ justifyContent: 'center' }}><button className="btn sm" disabled={page < 2} onClick={() => setPage(page - 1)}>Mais novas</button><button className="btn sm" disabled={!q.data.more} onClick={() => setPage(page + 1)}>Mais antigas</button></div>}
    {ask && <Confirm title="Restaurar?" text={`${ask.label} volta ao estado anterior a esta alteração, e os saldos são recalculados.`} action="Restaurar" busy={busy} onClose={() => setAsk(null)} onYes={async () => { if (await act('POST', `/history/${ask.id}/restore`, undefined, 'Restaurado')) setAsk(null) }} />}
  </>
}
