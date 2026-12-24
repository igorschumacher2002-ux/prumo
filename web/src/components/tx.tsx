import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Copy, History, MoreVertical, Paperclip, Pencil, Repeat, Trash2, Undo2 } from 'lucide-react'
import { formatDate } from '../../../shared/dates'
import { type Any, useAct, useList, useMe, useMoney } from '../lib/api'
import { TxForm } from './TxForm'
import { Chip, Confirm, Field, Modal, MoneyInput, Seg, StateTag } from './ui'

export function SettleModal({ t, onClose }: { t: Any; onClose: () => void }) {
  const { today } = useMe(), accounts = useList('/accounts').filter((a) => !a.archived), { act, busy } = useAct(), income = t.type === 'income'
  const [f, setF] = useState<Any>({ date: t.date < today ? t.date : today, account_id: t.account_id ?? '', amount_cents: t.amount_cents })
  const account = f.account_id || accounts[0]?.id
  return <Modal title={income ? 'Confirmar recebimento' : 'Registrar pagamento'} onClose={onClose} onSubmit={async () => { if (await act('POST', `/transactions/${t.id}/settle`, { ...f, account_id: account ?? '' }, income ? 'Recebimento confirmado' : 'Pagamento registrado')) onClose() }}
    footer={<><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy || !f.amount_cents}>{income ? 'Confirmar recebimento' : 'Registrar pagamento'}</button></>}>
    <div className="form"><div className="full amount"><Field label={t.name} hint="Ajuste se houve juros, multa ou desconto."><MoneyInput value={f.amount_cents} onChange={(v) => setF({ ...f, amount_cents: v })} /></Field></div>
      <Field label="Data"><input type="date" max={today} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
      <Field label="Conta"><select value={account} onChange={(e) => setF({ ...f, account_id: e.target.value })}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field></div>
  </Modal>
}
function DeleteModal({ t, onClose }: { t: Any; onClose: () => void }) {
  const { act, busy } = useAct(), series = (t.recurrence_id && t.recurrence_active) || t.installment_group
  const [scope, setScope] = useState<'one' | 'future' | 'all'>('one')
  return <Confirm title={`Excluir "${t.name}"?`} text="Os saldos serão recalculados. Você pode restaurar pelo Histórico." action="Excluir" busy={busy} onClose={onClose} onYes={async () => { if (await act('DELETE', `/transactions/${t.id}?scope=${scope}`, undefined, 'Lançamento excluído')) onClose() }}>
    {series && <Seg value={scope} onChange={setScope} options={[['one', 'Só este'], ['future', 'Este e os próximos'], ...(t.installment_group ? [['all', 'Todas as parcelas'] as ['all', string]] : [])]} />}
  </Confirm>
}

export function TxItem({ t, showDate }: { t: Any; showDate?: boolean }) {
  const nav = useNavigate(), money = useMoney(), { act } = useAct(), qc = useQueryClient(), [open, setOpen] = useState<'edit' | 'settle' | 'delete' | 'menu' | null>(null)
  const income = t.type === 'income', canSettle = ['pendente', 'prevista'].includes(t.status), done = ['pago', 'recebida'].includes(t.status)
  const where = t.card_name ? `${t.card_name}${t.invoice_label ? `, fatura ${t.invoice_label}` : ''}` : t.account_name
  const run = (f: () => void) => () => { setOpen(null); f() }
  return <div className="item hover">
    <Chip icon={t.icon} color={t.color} />
    <button className="grow" onClick={() => setOpen('edit')} aria-label={`Editar ${t.name}`}>
      <span className="t" style={{ display: 'block', textDecoration: t.status === 'cancelado' ? 'line-through' : '' }}>{t.name}{t.installment_no ? <span className="faint"> {t.installment_no}/{t.installment_total}</span> : null}{t.recurrence_id && <Repeat size={13} className="faint" style={{ marginLeft: 6 }} aria-label="Recorrente" />}{t.attachments > 0 && <Paperclip size={13} className="faint" style={{ marginLeft: 6 }} aria-label="Com anexo" />}</span>
      <span className="s" style={{ display: 'block' }}>{[showDate && formatDate(t.date), t.category_name, where].filter(Boolean).join(' · ')}</span>
    </button>
    <div className="right"><div className={`num strong ${t.status === 'cancelado' ? 'faint' : income ? 'in' : t.nature === 'investimento' ? 'info' : 'out'}`}>{income ? '+' : '−'} {money(t.amount_cents)}</div><StateTag s={t.state} income={income} /></div>
    {canSettle ? <button className="ico" title={income ? 'Confirmar recebimento' : 'Marcar como pago'} aria-label={`${income ? 'Confirmar recebimento de' : 'Pagar'} ${t.name}`} onClick={() => setOpen('settle')}><Check size={19} /></button> : <span className="hide-m" style={{ width: 40 }} />}
    <div style={{ position: 'relative' }} onBlur={(e) => { if (open === 'menu' && !e.currentTarget.contains(e.relatedTarget)) setOpen(null) }}>
      <button className="ico sm" aria-label={`Mais ações para ${t.name}`} aria-expanded={open === 'menu'} onClick={() => setOpen(open === 'menu' ? null : 'menu')}><MoreVertical size={18} /></button>
      {open === 'menu' && <div className="pop menu">
        <button onClick={() => setOpen('edit')}><Pencil size={17} />Editar</button>
        {done && <button onClick={run(() => act('POST', `/transactions/${t.id}/unsettle`, undefined, income ? 'Voltou para prevista' : 'Voltou para pendente'))}><Undo2 size={17} />{income ? 'Desfazer recebimento' : 'Desfazer pagamento'}</button>}
        {!t.debt_id && <button onClick={run(() => act('POST', `/transactions/${t.id}/duplicate`, undefined, 'Cópia criada com a data de hoje'))}><Copy size={17} />Duplicar</button>}
        <button onClick={() => nav(`/historico?id=${t.id}`)}><History size={17} />Ver histórico</button>
        <button className="out" onClick={() => setOpen('delete')}><Trash2 size={17} />Excluir</button>
      </div>}
    </div>
    {open === 'edit' && <TxForm id={t.id} onClose={() => { setOpen(null); qc.removeQueries({ queryKey: [`/transactions/${t.id}`] }) }} />}
    {open === 'settle' && <SettleModal t={t} onClose={() => setOpen(null)} />}
    {open === 'delete' && <DeleteModal t={t} onClose={() => setOpen(null)} />}
  </div>
}
