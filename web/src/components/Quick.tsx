import { useState } from 'react'
import { CornerDownLeft } from 'lucide-react'
import { quickParse } from '../../../shared/quickparse'
import { useCompose } from '../App'
import { useList, useMe, useToast } from '../lib/api'

/** Interpreta a frase e abre o formulário preenchido; nada é salvo sem confirmação. */
export function Quick() {
  const { today } = useMe(), compose = useCompose(), toast = useToast(), [text, setText] = useState('')
  const categories = useList('/categories') as any[], accounts = useList('/accounts').filter((a) => !a.archived) as any[], cards = useList('/cards').filter((c) => !c.archived) as any[]
  return <form className="quick" onSubmit={(e) => {
    e.preventDefault(); if (!text.trim()) return
    const r = quickParse(text, { today, categories, accounts, cards })
    if (!r.amount_cents) toast('Não encontrei o valor na frase. Complete no formulário.', true)
    compose({ type: r.type, name: r.name, amount_cents: r.amount_cents ?? 0, date: r.date, category_id: r.category_id ?? '', payment_method: r.payment_method, account_id: r.account_id ?? '', card_id: r.card_id ?? '', installments: r.installments, recurrence: r.recurring ? 'mensal' : 'unica', done: !r.pending && r.payment_method !== 'credito' })
    setText('')
  }}>
    <input aria-label="Lançamento rápido" placeholder="Hoje gastei R$ 35,00 no almoço" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} /><button className="btn" aria-label="Interpretar lançamento"><CornerDownLeft size={18} /><span className="hide-m">Lançar</span></button>
  </form>
}
