import { designToCsv, designToJson, encodeShare, exportFileName } from '@/engine/io'
import { designToTerraform } from '@/engine/terraform'
import { downloadBlob } from '@/lib/format'
import { useStore } from '@/store/store'

const current = () => useStore.getState().designs[useStore.getState().mode]

export async function downloadExcel(): Promise<void> {
  const { notify, evaluation } = useStore.getState()
  try {
    const { buildXlsx } = await import('@/engine/xlsx')
    const bytes = await buildXlsx(evaluation)
    const name = exportFileName(evaluation.design.name, 'xlsx')
    downloadBlob(bytes as BlobPart, name, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    notify('success', `Downloaded ${name}`)
  } catch (e) {
    notify('error', `Excel export failed: ${(e as Error).message}`)
  }
}

export function downloadCsv(): void {
  const d = current()
  downloadBlob(designToCsv(d), exportFileName(d.name, 'csv'), 'text/csv;charset=utf-8')
  useStore.getState().notify('success', 'CSV downloaded')
}

export function downloadJson(): void {
  const d = current()
  downloadBlob(designToJson(d), exportFileName(d.name, 'json'), 'application/json')
  useStore.getState().notify('success', 'JSON backup downloaded')
}

export function downloadTerraform(): void {
  const r = designToTerraform(useStore.getState().evaluation)
  if (!r.ok) return useStore.getState().notify('error', r.error)
  downloadBlob(r.hcl, 'main.tf', 'text/plain;charset=utf-8')
  useStore.getState().notify('success', 'main.tf downloaded')
}

export async function buildShareUrl(): Promise<string> {
  const payload = await encodeShare(current())
  const base = `${location.origin}${location.pathname}`
  return `${base}#d=${payload}`
}
