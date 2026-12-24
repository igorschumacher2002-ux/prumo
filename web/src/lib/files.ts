import { readRows, buildXlsx } from '../../../shared/xlsx'
import { type Any, api, fetchBlob, saveFile } from './api'

const lib = async () => { const m = await import('exceljs') as Any; return (m.default ?? m) as typeof import('exceljs') }
export const readSheet = async (f: File) => readRows(await lib(), f.name, new Uint8Array(await f.arrayBuffer()))
export async function exportXlsx(query: string, currency: string) {
  const [rep, dash] = await Promise.all([api('GET', `/reports?${query}`), api('GET', '/dashboard')])
  const file = await buildXlsx(await lib(), rep, dash.net_worth, currency)
  saveFile(new Blob([file as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `prumo-${rep.from}-a-${rep.to}.xlsx`)
}
/** Abre a aba antes de baixar: depois da espera o navegador bloquearia como janela indesejada. */
export async function openAttachment(id: string) {
  const w = window.open('', '_blank')
  try { const url = URL.createObjectURL(await fetchBlob(`/attachments/${id}`)); if (w) w.location.href = url; else location.href = url; setTimeout(() => URL.revokeObjectURL(url), 300_000) } catch (e) { w?.close(); throw e }
}
