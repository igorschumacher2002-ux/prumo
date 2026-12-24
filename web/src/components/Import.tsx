import { useState } from 'react'
import { isValidDate, pad } from '../../../shared/dates'
import { parseMoney } from '../../../shared/money'
import { api, type Any, useAct, useList, useMoney, useToast } from '../lib/api'
import { fold, plural } from '../lib/util'
import { CategoryPicker, Check, Field, Modal } from './ui'

const toDate = (s: string) => { let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/.exec(s), d = m ? `${m[3].length === 2 ? '20' + m[3] : m[3]}-${pad(+m[2])}-${pad(+m[1])}` : /^\d{4}-\d{2}-\d{2}/.exec(s)?.[0] ?? ''; return isValidDate(d) ? d : null }
const guess = (head: string[], re: RegExp) => head.findIndex((h) => re.test(fold(h)))

export function ImportModal({ onClose }: { onClose: () => void }) {
  const accounts = useList('/accounts').filter((a) => !a.archived), cards = useList('/cards').filter((c) => !c.archived), cats = useList('/categories'), money = useMoney(), toast = useToast(), { act, busy } = useAct()
  const [rows, setRows] = useState<string[][] | null>(null), [map, setMap] = useState<Any>({}), [target, setTarget] = useState(''), [flip, setFlip] = useState(false), [list, setList] = useState<Any[] | null>(null)
  const dest = target || (accounts[0] ? `a:${accounts[0].id}` : cards[0] ? `c:${cards[0].id}` : ''), card = dest.startsWith('c:'), to = { account_id: card ? null : dest.slice(2), card_id: card ? dest.slice(2) : null }
  async function read(file: File) {
    const f = new FormData(); f.set('file', file)
    try {
      const { rows } = await api('POST', '/import/read', f), at = Math.max(0, rows.slice(0, 15).findIndex((r: string[]) => r.some((x) => /^data|^date/.test(fold(x))))), h = rows[at] as string[]
      setRows(rows.slice(at)); setMap({ date: guess(h, /^data|^date/), name: guess(h, /descri|nome|title|historico|lancamento|estabelecimento|memo/), amount: guess(h, /valor|amount|quantia/), type: guess(h, /^tipo/), category: guess(h, /categoria|category/) })
    } catch (e) { toast((e as Error).message, true) }
  }
  async function preview() {
    const out: Any[] = []; let skipped = 0
    for (const r of rows!.slice(1)) {
      const date = toDate(r[map.date] ?? ''), v = parseMoney(r[map.amount]), name = (r[map.name] ?? '').trim().slice(0, 120), t = fold(map.type >= 0 ? r[map.type] ?? '' : '')
      if (!date || !v || !name) { skipped++; continue }
      let income = /receita|credito|entrada/.test(t) ? true : /despesa|debito|saida/.test(t) ? false : card ? v < 0 : v > 0
      if (flip) income = !income
      if (card && income) { skipped++; continue }
      out.push({ date, name, amount_cents: Math.abs(v), type: income ? 'income' : 'expense', category: (map.category >= 0 && r[map.category]) || '' })
    }
    if (!out.length) return toast('Nenhuma linha válida. Confira as colunas escolhidas.', true)
    const info = await act<Any[]>('POST', '/import/preview', { ...to, rows: out })
    if (info) { setList(out.map((x, i) => ({ ...x, ...info[i], on: !info[i].duplicate }))); if (skipped) toast(`${plural(skipped, 'linha ignorada', 'linhas ignoradas')} por falta de data, nome ou valor${card ? ', ou por ser crédito no cartão' : ''}`) }
  }
  const chosen = list?.filter((x) => x.on) ?? [], cols = (k: string, opt?: boolean) => <select value={map[k] ?? -1} onChange={(e) => setMap({ ...map, [k]: +e.target.value })}><option value={-1}>{opt ? 'Não usar' : 'Escolha a coluna'}</option>{rows![0].map((h, i) => <option key={i} value={i}>{h || `Coluna ${i + 1}`}</option>)}</select>
  const footer = list ? <><button className="btn" onClick={() => setList(null)}>Voltar</button><button className="btn primary" disabled={busy || !chosen.length} onClick={async () => { if (await act('POST', '/import', { ...to, rows: chosen.map(({ on, duplicate, ...x }) => x) }, `${plural(chosen.length, 'lançamento importado', 'lançamentos importados')}`)) onClose() }}>Importar {chosen.length}</button></> : rows ? <button className="btn primary" disabled={busy || [map.date, map.name, map.amount].some((x) => !(x >= 0)) || !dest} onClick={preview}>Conferir lançamentos</button> : undefined
  return <Modal wide title="Importar lançamentos" onClose={onClose} footer={footer}>
    {!rows ? <div className="stack"><p className="muted">Envie um arquivo .csv ou .xlsx com colunas de data, descrição e valor. Valores negativos são tratados como despesas.</p>{dest ? <label className="btn primary" style={{ justifySelf: 'start' }}>Escolher arquivo<input className="sr" type="file" accept=".csv,.txt,.xlsx" onChange={(e) => e.target.files?.[0] && read(e.target.files[0])} /></label> : <p className="note warn-b">Cadastre uma conta antes de importar.</p>}</div>
      : !list ? <div className="form"><Field label="Lançar em" full><select value={dest} onChange={(e) => setTarget(e.target.value)}><optgroup label="Contas">{accounts.map((a) => <option key={a.id} value={`a:${a.id}`}>{a.name}</option>)}</optgroup><optgroup label="Cartões">{cards.map((a) => <option key={a.id} value={`c:${a.id}`}>{a.name}</option>)}</optgroup></select></Field><Field label="Data">{cols('date')}</Field><Field label="Descrição">{cols('name')}</Field><Field label="Valor">{cols('amount')}</Field><Field label="Tipo (receita ou despesa)">{cols('type', true)}</Field><Field label="Categoria">{cols('category', true)}</Field><div className="full"><Check checked={flip} onChange={setFlip} hint="Use se as despesas aparecerem como receitas.">Inverter o sinal dos valores</Check></div><div className="full scroll"><table className="tbl"><thead><tr>{rows[0].map((h, i) => <th key={i}>{h}</th>)}</tr></thead><tbody>{rows.slice(1, 4).map((r, i) => <tr key={i}>{rows[0].map((_, j) => <td key={j} className="nowrap">{r[j]}</td>)}</tr>)}</tbody></table></div></div>
      : <div className="stack"><p className="muted">Confira as categorias sugeridas. {list.some((x) => x.duplicate) && 'Linhas que parecem repetidas vieram desmarcadas.'}</p><div style={{ overflow: 'auto', minHeight: 320 }}><table className="tbl"><tbody>{list.slice(0, 300).map((x, i) => { const up = (o: Any) => setList(list.map((y, j) => (j === i ? { ...y, ...o } : y))); return <tr key={i} style={{ opacity: x.on ? 1 : .5 }}><td><input type="checkbox" aria-label={`Importar ${x.name}`} checked={x.on} onChange={(e) => up({ on: e.target.checked })} /></td><td className="num">{x.date.split('-').reverse().join('/')}</td><td>{x.name}{x.duplicate && <span className="tag warn" style={{ marginLeft: 6 }}>Repetido?</span>}</td><td className={`r num ${x.type === 'income' ? 'in' : 'out'}`}>{money(x.amount_cents)}</td><td style={{ minWidth: 230 }}><CategoryPicker cats={cats} kind={x.type} value={x.category_id ?? ''} onChange={(v) => up({ category_id: v })} /></td></tr> })}</tbody></table>{list.length > 300 && <p className="muted" style={{ padding: 12 }}>Mostrando 300 de {list.length}. As demais também serão importadas.</p>}</div></div>}
  </Modal>
}
