/** Browser-side export of the design diagram as SVG, PNG or PDF. All local: the SVG is rasterised on a canvas. */
import { exportFileName } from '@/engine/io'
import { type Diagram, buildDiagram } from '@/lib/diagram'
import { downloadBlob } from '@/lib/format'
import { PDF_MAX_PAGE_PT, buildPdf } from '@/lib/pdf'
import { useStore } from '@/store/store'

export type DiagramFormat = 'svg' | 'png' | 'pdf'

const MAX_EDGE_PX = 16000
const MAX_PNG_PIXELS = 32_000_000
const MAX_PDF_PIXELS = 16_000_000

export class DiagramTooLargeError extends Error {}

/** Pixel scale for a raster export: 2× where possible, reduced for large diagrams. Null when even 1× does not fit. */
export function rasterScale(width: number, height: number, maxPixels: number): number | null {
  const s = Math.min(2, Math.sqrt(maxPixels / (width * height)), MAX_EDGE_PX / Math.max(width, height))
  return s >= 1 ? s : null
}

async function toCanvas(d: Diagram, scale: number): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(new Blob([d.svg], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const img = new Image()
    img.decoding = 'async'
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('The browser could not render the diagram'))
      img.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(d.width * scale)
    canvas.height = Math.ceil(d.height * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas is not available in this browser')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function diagramPng(d: Diagram): Promise<Blob> {
  const scale = rasterScale(d.width, d.height, MAX_PNG_PIXELS)
  if (scale === null) throw new DiagramTooLargeError(`This diagram (${d.subnetCount} subnets) is too large for a PNG. Use SVG instead.`)
  const canvas = await toCanvas(d, scale)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('The browser could not encode the PNG')
  return blob
}

export async function diagramPdf(d: Diagram, title: string): Promise<Uint8Array> {
  const scale = rasterScale(d.width, d.height, MAX_PDF_PIXELS)
  if (scale === null) throw new DiagramTooLargeError(`This diagram (${d.subnetCount} subnets) is too large for a PDF. Use SVG instead.`)
  const canvas = await toCanvas(d, scale)
  const ctx = canvas.getContext('2d')!
  const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data
  const rgb = new Uint8Array(canvas.width * canvas.height * 3)
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i]
    rgb[j + 1] = rgba[i + 1]
    rgb[j + 2] = rgba[i + 2]
  }
  // 1 CSS px = 0.75 pt. Shrink the page (not the image) if it would exceed the PDF page limit.
  const fit = Math.min(1, PDF_MAX_PAGE_PT / (Math.max(d.width, d.height) * 0.75))
  return buildPdf({ rgb, widthPx: canvas.width, heightPx: canvas.height }, { pageWidthPt: d.width * 0.75 * fit, pageHeightPt: d.height * 0.75 * fit, title })
}

export async function downloadDiagram(format: DiagramFormat): Promise<void> {
  const { notify, evaluation } = useStore.getState()
  try {
    const d = buildDiagram(evaluation)
    const base = evaluation.design.mode === 'aws' ? evaluation.design.vpcName || evaluation.design.name : evaluation.design.name
    const name = exportFileName(`${base}-diagram`, format)
    if (format === 'svg') downloadBlob(d.svg, name, 'image/svg+xml;charset=utf-8')
    else if (format === 'png') downloadBlob(await diagramPng(d), name, 'image/png')
    else downloadBlob(await diagramPdf(d, evaluation.design.name) as BlobPart, name, 'application/pdf')
    notify('success', `Downloaded ${name}`)
  } catch (e) {
    notify('error', `${format.toUpperCase()} export failed: ${(e as Error).message}`)
  }
}
