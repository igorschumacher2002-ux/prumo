import { useMemo, useState } from 'react'
import { Landmark, Pencil, Plus, Trash2 } from 'lucide-react'
import { addMonths, formatDate, monthName, monthShort } from '../../../shared/dates'
import { DEBT_TYPES } from '../../../shared/defaults'
import { type Any, pct, useAct, useGet, useList, useMe, useMoney } from '../lib/api'
import { plural } from '../lib/util'
import { Trend } from '../components/charts'
import { SettleModal, TxItem } from '../components/tx'
import { Bar, Confirm, Empty, Field, Loading, Modal, MoneyInput, Stat } from '../components/ui'

function DebtForm({ old, onClose }: { old?: Any; onClose: () => void }) {
  const { today } = useMe(), money = useMoney(), accounts = useList('/accounts').filter((a) => !a.archived), { act, busy } = useAct()
  const [f, setF] = useState<Any>(old ? { ...old, next_due: old.next?.date ?? old.next_due, rate: old.interest_rate ? String(old.interest_rate).replace('.', ',') : '' } : { type: DEBT_TYPES[0], name: '', institution: '', original_cents: 0, rate: '', installments_total: 12, installments_paid_before: 0, installment_cents: 0, start_date: today, next_due: addMonths(today, 1), account_id: '', deposit_account_id: '', notes: '' }), set = (o: Any) => setF({ ...f, ...o })
  const left = f.installments_total - (old ? old.paid_count : f.installments_paid_before)
  return <Modal title={old ? 'Editar dívida' : 'Nova dívida'} onClose={onClose} onSubmit={async () => { const { rate, ...x } = f; if (await act(old ? 'PUT' : 'POST', `/debts${old ? `/${old.id}` : ''}`, { ...x, interest_rate: rate ? Number(rate.replace(',', '.')) || 0 : null, installments_total: +f.installments_total, installments_paid_before: +f.installments_paid_before }, 'Dívida salva')) onClose() }} footer={<><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy || !f.name.trim() || !f.original_cents || !f.installment_cents}>Salvar dívida</button></>}>
    <div className="form"><Field label="Nome"><input autoFocus value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Ex.: Empréstimo do carro" /></Field><Field label="Tipo"><select value={f.type} onChange={(e) => set({ type: e.target.value })}>{DEBT_TYPES.map((t) => <option key={t}>{t}</option>)}</select></Field>
      <Field label="Instituição financeira"><input value={f.institution} onChange={(e) => set({ institution: e.target.value })} /></Field><Field label="Valor original"><MoneyInput value={f.original_cents} onChange={(v) => set({ original_cents: v })} /></Field>
      <Field label="Valor da parcela" hint={old ? 'Vale para as parcelas em aberto.' : undefined}><MoneyInput value={f.installment_cents} onChange={(v) => set({ installment_cents: v })} /></Field><Field label="Quantidade de parcelas"><input type="number" min={1} max={600} value={f.installments_total} onChange={(e) => set({ installments_total: e.target.value })} /></Field>
      {!old && <Field label="Parcelas já pagas"><input type="number" min={0} value={f.installments_paid_before} onChange={(e) => set({ installments_paid_before: e.target.value })} /></Field>}<Field label="Próximo vencimento"><input type="date" value={f.next_due} onChange={(e) => set({ next_due: e.target.value })} /></Field>
      <Field label="Juros ao mês, se souber (%)"><input inputMode="decimal" value={f.rate} onChange={(e) => set({ rate: e.target.value.replace(/[^\d.,]/g, '') })} placeholder="Ex.: 1,99" /></Field><Field label="Data de contratação"><input type="date" value={f.start_date} onChange={(e) => set({ start_date: e.target.value })} /></Field>
      <Field label="Conta para pagar as parcelas"><select value={f.account_id ?? ''} onChange={(e) => set({ account_id: e.target.value })}><option value="">Definir ao pagar</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
      {!old && <Field label="O dinheiro entrou em alguma conta?" hint="Credita o valor original sem contar como receita. Não marque se o saldo inicial já o inclui."><select value={f.deposit_account_id} onChange={(e) => set({ deposit_account_id: e.target.value })}><option value="">Não, ou já está no saldo</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>}
      <Field label="Observações" full><textarea value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>{left > 0 && f.installment_cents > 0 && <p className="full note">Faltam {plural(left, 'parcela')}, num total de {money(left * f.installment_cents)}.</p>}</div>
  </Modal>
}
function Prepay({ d, onClose }: { d: Any; onClose: () => void }) {
  const { today } = useMe(), money = useMoney(), accounts = useList('/accounts').filter((a) => !a.archived), { act, busy } = useAct(), [n, setN] = useState(1), [v, setV] = useState(d.installment_cents), [acc, setAcc] = useState('')
  const face = n * d.installment_cents
  return <Modal title="Antecipar parcelas" onClose={onClose} onSubmit={async () => { if (await act('POST', `/debts/${d.id}/prepay`, { count: n, amount_cents: v, account_id: acc || accounts[0]?.id || '', date: today }, 'Parcelas antecipadas')) onClose() }} footer={<><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy || !v || !accounts.length}>Registrar antecipação</button></>}>
    <div className="form"><p className="full muted">Quita as últimas parcelas. Informe o valor com o desconto dado pelo banco.</p><Field label="Parcelas a quitar"><input type="number" min={1} max={d.remaining_count} value={n} onChange={(e) => { const x = Math.min(d.remaining_count, Math.max(1, +e.target.value)); setN(x); setV(x * d.installment_cents) }} /></Field><Field label="Valor pago"><MoneyInput value={v} onChange={setV} /></Field><Field label="Conta"><select value={acc || accounts[0]?.id} onChange={(e) => setAcc(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>{v < face && <p className="full note">Desconto de {money(face - v)}.</p>}</div>
  </Modal>
}
function Detail({ id, onClose }: { id: string; onClose: () => void }) { const q = useGet(`/debts/${id}`); return <Modal wide title={q.data?.name ?? 'Parcelas'} onClose={onClose}>{q.data && <div style={{ marginInline: -22 }}>{q.data.items.map((t: Any) => <TxItem key={t.id} t={t} showDate />)}</div>}</Modal> }

export function Debts() {
  const q = useGet('/debts'), { today } = useMe(), money = useMoney(), { act } = useAct(), [m, setM] = useState<{ k: string; d?: Any } | null>(null), [extra, setExtra] = useState(0), d = q.data, close = () => setM(null)
  /** Simula o valor extra abatendo sempre as últimas parcelas. */
  const sim = useMemo(() => {
    if (!d?.schedule.length || !extra) return null
    const due = d.schedule.map((s: Any) => s.due); let end = due.length - 1
    for (let i = 0; i <= end; i++) { let x = extra; while (x > 0 && end > i) { const use = Math.min(x, due[end]); due[end] -= use; x -= use; if (!due[end]) end--; else break } }
    return { month: d.schedule[end].month, saved: d.schedule.length - 1 - end }
  }, [d, extra])
  if (!d) return <Loading q={q} />
  const ST: Record<string, string> = { quitada: 'in', atrasada: 'out', 'em dia': 'info' }
  return <>
    <div className="head"><h1>Dívidas e empréstimos</h1><button className="btn primary" onClick={() => setM({ k: 'form' })}><Plus size={18} />Nova dívida</button></div>
    {!d.items.length ? <div className="card"><Empty icon={Landmark} title="Nenhuma dívida cadastrada" text="Cadastre empréstimos e financiamentos para acompanhar parcelas e saber quando termina."><button className="btn primary" onClick={() => setM({ k: 'form' })}>Cadastrar dívida</button></Empty></div> : <>
      <div className="card stack"><div className="row wrap" style={{ gap: '14px 44px' }}><Stat label="Total restante" value={money(d.remaining)} tone="out" /><Stat label="Já pago" value={money(d.paid)} tone="in" /><Stat label="Total de dívidas" value={money(d.total)} /><Stat label="Quitação prevista" value={d.end_date ? monthName(d.end_date.slice(0, 7)) : 'Tudo quitado'} /></div><Bar label="Progresso de quitação" value={d.progress} color="var(--in-fill)" /><span className="muted small">{pct(d.progress)} quitado</span></div>
      <div className="g-main"><div className="stack">{d.items.map((x: Any) => <section className="card stack" key={x.id}>
        <div className="row"><div className="grow"><h2>{x.name}</h2><span className="faint small">{[x.type, x.institution, x.interest_rate ? `${String(x.interest_rate).replace('.', ',')}% ao mês` : ''].filter(Boolean).join(' · ')}</span></div><span className={`tag ${ST[x.status]}`}>{x.status[0].toUpperCase() + x.status.slice(1)}</span><button className="ico sm" aria-label={`Editar ${x.name}`} onClick={() => setM({ k: 'form', d: x })}><Pencil size={17} /></button><button className="ico sm" aria-label={`Excluir ${x.name}`} onClick={() => setM({ k: 'delete', d: x })}><Trash2 size={17} /></button></div>
        <Bar label="Parcelas pagas" value={x.progress} color="var(--in-fill)" />
        <div className="row wrap" style={{ gap: '12px 34px' }}><Stat label="Falta pagar" value={money(x.remaining)} /><Stat label="Parcelas" value={`${x.paid_count} de ${x.installments_total}`} sub={`${plural(x.remaining_count, 'restante')} de ${money(x.installment_cents)}`} /><Stat label="Valor original" value={money(x.original_cents)} />{x.interest_rate > 0 && x.remaining > 0 && <Stat label="Valor atual estimado" value={money(x.payoff)} sub="Para quitar hoje, sem os juros futuros" />}</div>
        <div className="row wrap">{x.next && <button className="btn sm primary" onClick={() => setM({ k: 'pay', d: x })}>Pagar parcela {x.next.no} ({formatDate(x.next.date)})</button>}<button className="btn sm" onClick={() => setM({ k: 'detail', d: x })}>Ver parcelas</button>{x.remaining_count > 0 && <button className="btn sm" onClick={() => setM({ k: 'prepay', d: x })}>Antecipar</button>}</div>
      </section>)}</div>
        <div className="stack"><section className="card flush"><div className="card-head"><h2>Próximos vencimentos</h2></div>{d.upcoming.map((u: Any) => <div className="item" key={u.id}><div className="grow"><div className="t">{u.name}</div><div className={`s ${u.date < today ? 'out' : ''}`}>{u.date < today ? 'Venceu' : 'Vence'} em {formatDate(u.date)}</div></div><span className="num strong">{money(u.amount_cents)}</span></div>)}{!d.upcoming.length && <Empty title="Nada em aberto" />}</section>
          {d.schedule.length > 0 && <section className="card stack"><h2>Projeção de quitação</h2><Trend data={[{ label: 'Hoje', left: d.remaining }, ...d.schedule.map((s: Any) => ({ label: monthShort(s.month), left: s.left }))]} dataKey="left" name="Saldo restante" color="var(--out-fill)" height={190} /><Field label="E se eu pagar um extra por mês?"><MoneyInput value={extra} onChange={setExtra} /></Field>{sim && <p className="note">{sim.saved ? `Terminaria por volta de ${monthName(sim.month)}, ${plural(sim.saved, 'mês', 'meses')} antes.` : 'Esse valor ainda não encurta o prazo.'} Estimativa sem descontos de juros.</p>}</section>}</div></div></>}
    {m?.k === 'form' && <DebtForm old={m.d} onClose={close} />}{m?.k === 'prepay' && <Prepay d={m.d!} onClose={close} />}{m?.k === 'detail' && <Detail id={m.d!.id} onClose={close} />}
    {m?.k === 'pay' && <SettleModal t={{ id: m.d!.next.id, name: `${m.d!.name}, parcela ${m.d!.next.no}`, date: today, amount_cents: m.d!.next.amount_cents, account_id: m.d!.account_id, type: 'expense' }} onClose={close} />}
    {m?.k === 'delete' && <Confirm title={`Excluir "${m.d!.name}"?`} text="As parcelas em aberto serão removidas. As já pagas continuam no histórico de despesas." action="Excluir dívida" onClose={close} onYes={async () => { if (await act('DELETE', `/debts/${m.d!.id}`, undefined, 'Dívida excluída')) close() }} />}
  </>
}
