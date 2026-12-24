import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { ChevronDown, Paperclip, Trash2 } from 'lucide-react'
import { formatDate, monthShort } from '../../../shared/dates'
import { PAYMENT_METHODS } from '../../../shared/defaults'
import { invoiceDates, invoiceRef } from '../../../shared/invoice'
import { api, type Any, useAct, useGet, useList, useMe, useMoney, useToast } from '../lib/api'
import { openAttachment } from '../lib/files'
import { CategoryPicker, Check, Field, Modal, MoneyInput, Seg } from './ui'

export type TxDraft = { type: 'income' | 'expense' } & Any
const FREQ: [string, string][] = [['unica', 'Não se repete'], ['semanal', 'Toda semana'], ['quinzenal', 'A cada quinzena'], ['mensal', 'Todo mês'], ['anual', 'Todo ano']]

export function TxForm({ draft, id, onClose }: { draft?: TxDraft; id?: string; onClose: () => void }) {
  const q = useGet(id ? `/transactions/${id}` : null)
  if (id && !q.data) return null
  return <Inner key={id ?? 'new'} old={q.data} draft={draft} onClose={onClose} />
}

function Inner({ old, draft, onClose }: { old?: Any; draft?: TxDraft; onClose: () => void }) {
  const { today } = useMe(), money = useMoney(), toast = useToast(), { act, busy } = useAct()
  const cats = useList('/categories'), allAcc = useList('/accounts'), allCards = useList('/cards')
  const accounts = allAcc.filter((a) => !a.archived || a.id === old?.account_id), cards = allCards.filter((c) => !c.archived || c.id === old?.card_id)
  const type = (old?.type ?? draft?.type) as 'income' | 'expense', income = type === 'income'
  const [f, setF] = useState<Any>(() => ({
    name: '', amount_cents: 0, gross_cents: null, category_id: '', date: today, paid_date: null, done: false, cancelled: false, account_id: '', card_id: '', dest_account_id: '', payment_method: null,
    description: '', notes: '', recurrence: 'unica', recurrence_end: '', installments: 1, installment_start: 1, per: false, ...draft,
    ...(old && { ...old, account_id: old.account_id ?? '', card_id: old.card_id ?? '', dest_account_id: old.dest_account_id ?? '', done: ['pago', 'recebida'].includes(old.status), cancelled: old.status === 'cancelado', recurrence: old.recurrence ?? 'unica', recurrence_end: old.recurrence_end ?? '', installments: 1 }),
  }))
  const set = (o: Any) => setF((x) => ({ ...x, ...o }))
  const [scope, setScope] = useState<'one' | 'future'>('one'), [more, setMore] = useState(!!old && !!(old.notes || old.description || old.attachments) || !!draft?.recurring)
  const [files, setFiles] = useState<File[]>([]), [err, setErr] = useState<string | null>(null)
  useEffect(() => { if (!f.account_id && !f.card_id && accounts.length) set({ account_id: accounts.find((a) => a.in_total)?.id ?? accounts[0].id }) }, [accounts.length])

  const cat = cats.find((c) => c.id === f.category_id), investment = cat?.nature === 'investimento' && !income
  const credit = !income && f.payment_method === 'credito', card = cards.find((c) => c.id === f.card_id)
  const series = !!old && (old.recurrence_id || old.installment_group), debt = !!old?.debt_id
  const count = Math.max(1, Number(f.installments) || 1), total = f.per ? f.amount_cents * count : f.amount_cents
  const invoice = useMemo(() => {
    if (!credit || !card) return null
    if (old && old.card_id === card.id && old.date === f.date) return { label: old.invoice_label, due_date: old.invoice_due }
    const d = invoiceDates(invoiceRef(f.date, card.closing_day), card.closing_day, card.due_day)
    return { label: monthShort(d.due_date.slice(0, 7)), ...d }
  }, [credit, card, f.date, old])

  async function save() {
    const fail = !f.amount_cents ? 'Informe o valor' : !f.name.trim() ? 'Informe um nome' : !f.category_id ? 'Escolha uma categoria' : !f.date ? 'Informe a data' : credit && !f.card_id ? 'Escolha o cartão' : f.done && !credit && !f.account_id ? 'Escolha a conta' : null
    if (fail) return setErr(fail)
    setErr(null)
    const body = {
      type, name: f.name, amount_cents: total, gross_cents: income ? Math.max(f.gross_cents ?? 0, total) : null, category_id: f.category_id, date: f.date, paid_date: f.done && !credit ? f.paid_date || null : null,
      status: f.cancelled ? 'cancelado' : credit ? 'fatura' : f.done ? (income ? 'recebida' : 'pago') : income ? 'prevista' : 'pendente',
      account_id: credit ? null : f.account_id || null, card_id: credit ? f.card_id : null, dest_account_id: investment ? f.dest_account_id || null : null, payment_method: f.payment_method, description: f.description, notes: f.notes,
      recurrence: f.recurrence, recurrence_end: f.recurrence_end || null, installments: count, installment_start: Math.min(count, Number(f.installment_start) || 1),
    }
    const saved = await act<Any>(old ? 'PUT' : 'POST', old ? `/transactions/${old.id}?scope=${scope}` : '/transactions', body, old ? 'Alterações salvas' : income ? 'Receita adicionada' : count > 1 ? `Compra lançada em ${count} parcelas` : 'Despesa adicionada')
    if (!saved) return
    for (const file of files) { const d = new FormData(); d.set('file', file); try { await api('POST', `/transactions/${saved.id}/attachments`, d) } catch (e) { toast(`${file.name}: ${(e as Error).message}`, true) } }
    if (files.length) await act('GET', '/auth/me')
    onClose()
  }

  if (!allAcc.length && !allCards.length) return <Modal title={income ? 'Nova receita' : 'Nova despesa'} onClose={onClose}><p className="muted" style={{ marginBottom: 14 }}>Antes de lançar, cadastre a conta ou carteira em que seu dinheiro fica.</p><Link className="btn primary" to="/contas?nova=1" onClick={onClose}>Cadastrar conta</Link></Modal>

  return (
    <Modal title={old ? (income ? 'Editar receita' : 'Editar despesa') : income ? 'Nova receita' : 'Nova despesa'} onClose={onClose} onSubmit={save}
      footer={<><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className={`btn ${income ? 'add-in' : 'add-out'}`} disabled={busy}>{busy ? 'Salvando…' : old ? 'Salvar alterações' : income ? 'Salvar receita' : 'Salvar despesa'}</button></>}>
      <div className="form">
        <div className="full amount"><Field label={income ? 'Valor líquido (o que entra na conta)' : f.per && count > 1 ? 'Valor de cada parcela' : 'Valor'}><MoneyInput value={f.amount_cents} onChange={(v) => set({ amount_cents: v })} autoFocus={!old && !f.amount_cents} /></Field></div>
        <Field label="Nome" full><input value={f.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} placeholder={income ? 'Ex.: Salário de dezembro' : 'Ex.: Compras do mês'} /></Field>
        <Field label="Categoria"><CategoryPicker cats={cats} kind={type} value={f.category_id} onChange={(v) => set({ category_id: v })} /></Field>
        <Field label={income ? 'Data de recebimento' : credit ? 'Data da compra' : 'Vencimento ou data do gasto'}><input type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} /></Field>
        {!income && !debt && <Field label="Forma de pagamento"><select value={f.payment_method ?? ''} onChange={(e) => { const m = e.target.value || null; set({ payment_method: m, ...(m === 'credito' ? { card_id: f.card_id || cards[0]?.id || '', account_id: '' } : { card_id: '', account_id: f.account_id || accounts[0]?.id || '' }) }) }}><option value="">Não informar</option>{Object.entries(PAYMENT_METHODS).filter(([k]) => k !== 'credito' || (cards.length && !investment)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
        {credit
          ? <Field label="Cartão" hint={invoice && `Entra na fatura de ${invoice.label}, que vence em ${formatDate(invoice.due_date)}.`}><select value={f.card_id} onChange={(e) => set({ card_id: e.target.value })}><option value="">Escolha</option>{cards.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          : <Field label={income ? 'Conta de destino' : 'Conta utilizada'}><select value={f.account_id} onChange={(e) => set({ account_id: e.target.value })}><option value="">Escolha</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>}
        {investment && <Field label="Para onde vai o investimento" full hint="Investir não conta como gasto: o dinheiro muda de lugar, mas continua seu."><select value={f.dest_account_id} onChange={(e) => set({ dest_account_id: e.target.value })}><option value="">Conta "{cat?.name}" (criada se não existir)</option>{accounts.filter((a) => a.type === 'investimento').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>}
        {!credit && !f.cancelled && <div className="full stack tight"><Check checked={f.done} onChange={(v) => set({ done: v })}>{income ? 'Já recebi este valor' : 'Já paguei'}</Check>
          {f.done && <Field label={income ? 'Recebido em' : 'Pago em'}><input type="date" max={today} value={f.paid_date ?? (f.date > today ? today : f.date)} onChange={(e) => set({ paid_date: e.target.value })} /></Field>}</div>}

        {!old && !income && !investment && <Field label="Parcelas" hint={count > 1 && f.amount_cents ? `${count}x de ${money(Math.floor(total / count))}, total de ${money(total)}` : undefined}><input type="number" min={1} max={420} inputMode="numeric" value={f.installments} onChange={(e) => set({ installments: e.target.value, ...(+e.target.value > 1 && { recurrence: 'unica' }) })} /></Field>}
        {!debt && !old?.installment_group && <Field label="Repetição"><select value={f.recurrence} disabled={count > 1 || (!!old?.recurrence_id && scope === 'one')} onChange={(e) => set({ recurrence: e.target.value })}>{FREQ.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
        {count > 1 && !old && <><div className="full"><Seg label="O valor informado é" value={f.per ? 'p' : 't'} onChange={(v) => set({ per: v === 'p' })} options={[['t', 'Informei o total'], ['p', 'Informei a parcela']]} /></div><Field label="Começar na parcela" hint="Para compras que já estão em andamento."><input type="number" min={1} max={count} value={f.installment_start} onChange={(e) => set({ installment_start: e.target.value })} /></Field></>}
        {f.recurrence !== 'unica' && count === 1 && !(old?.recurrence_id && scope === 'one') && <Field label="Repetir até (opcional)"><input type="date" min={f.date} value={f.recurrence_end} onChange={(e) => set({ recurrence_end: e.target.value })} /></Field>}

        <button type="button" className="full link row" onClick={() => setMore(!more)} aria-expanded={more}><ChevronDown size={17} style={{ transform: more ? 'rotate(180deg)' : '' }} />{more ? 'Menos detalhes' : 'Mais detalhes: descrição, observações e comprovante'}</button>
        {more && <>
          {income && <Field label="Valor bruto" hint="Antes dos descontos."><MoneyInput value={f.gross_cents ?? f.amount_cents} onChange={(v) => set({ gross_cents: v })} /></Field>}
          <Field label="Descrição" full><input value={f.description} onChange={(e) => set({ description: e.target.value })} /></Field>
          <Field label="Observações" full><textarea value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
          <div className="full stack tight"><span className="muted small">Comprovantes e notas fiscais</span>
            {old?.files?.map((a: Any) => <div className="row" key={a.id}><Paperclip size={16} /><button type="button" className="link grow" style={{ textAlign: 'left' }} onClick={() => openAttachment(a.id).catch((e) => toast(e.message, true))}>{a.filename}</button><button type="button" className="ico sm" aria-label={`Excluir ${a.filename}`} onClick={() => act('DELETE', `/attachments/${a.id}`, undefined, 'Anexo excluído')}><Trash2 size={16} /></button></div>)}
            {files.map((x, i) => <div className="row" key={i}><Paperclip size={16} /><span className="grow">{x.name}</span><button type="button" className="ico sm" aria-label={`Remover ${x.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}><Trash2 size={16} /></button></div>)}
            <label className="btn sm" style={{ justifySelf: 'start' }}><Paperclip size={16} />Anexar arquivo<input type="file" className="sr" multiple accept="image/png,image/jpeg,image/webp,application/pdf" onChange={(e) => { setFiles([...files, ...(e.target.files ?? [])]); e.target.value = '' }} /></label><span className="faint small">PDF, JPG, PNG ou WEBP, até 5 MB cada.</span></div>
          {old && <div className="full"><Check checked={f.cancelled} onChange={(v) => set({ cancelled: v })} hint="Continua no histórico, mas sai de todos os cálculos.">Cancelado</Check></div>}
        </>}
        {series && !debt && <div className="full stack tight"><span className="muted small">Aplicar alterações</span><Seg value={scope} onChange={setScope} options={[['one', 'Só neste'], ['future', 'Neste e nos próximos']]} /></div>}
        {err && <p className="full note bad" role="alert">{err}</p>}
      </div>
    </Modal>
  )
}
