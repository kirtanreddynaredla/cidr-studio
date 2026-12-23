/**
 * Minimal single-page PDF writer that places one RGB raster image on a page. No dependencies.
 * The image stream is zlib-compressed with the platform CompressionStream (FlateDecode).
 */

export interface PdfImage {
  /** Packed RGB, 3 bytes per pixel, row-major, no alpha. */
  rgb: Uint8Array
  widthPx: number
  heightPx: number
}

export const PDF_MAX_PAGE_PT = 14400 // Acrobat's 200 inch limit

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

const ascii = (s: string) => new TextEncoder().encode(s)

/** PDF text string as UTF-16BE hex with BOM, so any title survives. */
function pdfTextString(s: string): string {
  let hex = 'FEFF'
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase()
  return `<${hex}>`
}

const pdfDate = (d: Date) => `D:${d.toISOString().replaceAll(/[-:T]/g, '').slice(0, 14)}Z`

/** Build the PDF. The page is `pageWidthPt × pageHeightPt` and the image fills it. */
export async function buildPdf(img: PdfImage, opts: { pageWidthPt: number; pageHeightPt: number; title: string; now?: Date }): Promise<Uint8Array> {
  if (img.rgb.length !== img.widthPx * img.heightPx * 3) throw new Error('Image buffer does not match its dimensions')
  const w = Math.round(opts.pageWidthPt * 100) / 100
  const h = Math.round(opts.pageHeightPt * 100) / 100
  const data = await deflate(img.rgb)
  const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`
  const info = `<< /Title ${pdfTextString(opts.title)} /Producer ${pdfTextString('Visual Subnet Planner')} /CreationDate (${pdfDate(opts.now ?? new Date())}) >>`

  const chunks: Uint8Array[] = []
  const offsets: number[] = []
  let pos = 0
  const push = (b: Uint8Array | string) => {
    const bytes = typeof b === 'string' ? ascii(b) : b
    chunks.push(bytes)
    pos += bytes.length
  }
  const obj = (n: number, body: string, stream?: Uint8Array) => {
    offsets[n] = pos
    push(`${n} 0 obj\n${body}`)
    if (stream) {
      push('\nstream\n')
      push(stream)
      push('\nendstream')
    }
    push('\nendobj\n')
  }

  push('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n') // 4 high-bit bytes mark the file as binary
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>')
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 5 0 R >> /ProcSet [/PDF /ImageC] >> /Contents 4 0 R >>`)
  obj(4, `<< /Length ${content.length} >>`, ascii(content))
  obj(5, `<< /Type /XObject /Subtype /Image /Width ${img.widthPx} /Height ${img.heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.length} >>`, data)
  obj(6, info)

  const xrefPos = pos
  let xref = `xref\n0 7\n0000000000 65535 f \n`
  for (let n = 1; n <= 6; n++) xref += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`
  push(xref)
  push(`trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`)

  const out = new Uint8Array(pos)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}
