import { describe, expect, it } from 'vitest'
import { evaluate } from '../evaluate'
import { buildDiagram, fit, textWidth, xml } from '../../lib/diagram'
import { buildPdf } from '../../lib/pdf'
import { rasterScale } from '../../lib/diagramExport'
import { design } from './helpers'

const awsDesign = () => {
  const d = design('10.0.0.0/16', ['10.0.1.0/24', '10.0.2.0/24', '10.0.3.0/28', '10.0.4.0/24'], 'aws')
  d.vpcName = 'prod-vpc'
  d.azs = ['us-east-1a', 'us-east-1b']
  d.allocations[0] = { ...d.allocations[0], name: 'subnet-1-1-1', customName: 'dev-web-01', az: 'us-east-1a', purpose: 'Public', routing: 'public' }
  d.allocations[1] = { ...d.allocations[1], name: 'subnet-1-1-2', az: 'us-east-1b' }
  d.allocations[2] = { ...d.allocations[2], name: 'subnet-2', az: 'us-east-1a' }
  d.allocations[3] = { ...d.allocations[3], name: 'subnet-3', az: '' }
  return d
}

/** Tiny well-formedness check (no DOM in the node test environment): balanced tags, no stray `<`, `&` or control chars. */
function wellFormed(svg: string): { ok: boolean; tags: string[] } {
  const body = svg.replace(/^<\?xml[^>]*\?>\s*/, '')
  const stack: string[] = []
  const tags: string[] = []
  let last = 0
  for (const m of body.matchAll(/<(\/?)([A-Za-z][\w:-]*)((?:[^<>"']|"[^"<]*"|'[^'<]*')*?)(\/?)>/g)) {
    const text = body.slice(last, m.index)
    if (/[<>]|&(?!(amp|lt|gt|quot|#39);)/.test(text)) return { ok: false, tags }
    last = m.index + m[0].length
    tags.push(m[2])
    if (m[4]) continue
    if (m[1]) { if (stack.pop() !== m[2]) return { ok: false, tags } } else stack.push(m[2])
  }
  const tail = body.slice(last)
  // eslint-disable-next-line no-control-regex
  return { ok: stack.length === 0 && tail.trim() === '' && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(body), tags }
}

describe('diagram', () => {
  it('shows custom and generated names, CIDRs, AZ lanes and capacity, all from the evaluation', () => {
    const ev = evaluate(awsDesign())
    const { svg, subnetCount } = buildDiagram(ev, { now: new Date('2026-01-02T00:00:00Z') })
    expect(subnetCount).toBe(4)
    for (const s of ['dev-web-01', 'subnet-1-1-1', 'subnet-1-1-2', '10.0.1.0/24', '10.0.3.0/28', 'us-east-1a', 'us-east-1b', 'No AZ assigned', 'prod-vpc', 'Primary CIDR: 10.0.0.0/16', '2026-01-02']) {
      expect(svg).toContain(s)
    }
    expect(svg).toContain(`${251} assignable`) // /24: 256 - 5
    expect(svg).toContain('11 assignable') // /28: 16 - 5
    expect(svg).toContain('Route to internet gateway (declared)')
    // lane order follows the design's AZ list, unassigned last
    expect(svg.indexOf('us-east-1a')).toBeLessThan(svg.indexOf('us-east-1b'))
    expect(svg.indexOf('us-east-1b')).toBeLessThan(svg.indexOf('No AZ assigned'))
  })

  it('is well-formed XML even with hostile names', () => {
    const d = awsDesign()
    d.allocations[0] = { ...d.allocations[0], customName: '<script>alert(1)</script> & "q" \u0001', name: "x'y" }
    d.name = '</title><g onload=1>'
    const svg = buildDiagram(evaluate(d)).svg
    const wf = wellFormed(svg)
    expect(wf.ok).toBe(true)
    expect(wf.tags).not.toContain('script')
    expect(wf.tags).not.toContain('g onload')
    expect(svg).not.toContain('<script')
    expect(svg).toContain('&lt;script&gt;')
  })

  it('keeps invalid and overlapping subnets visible with their status', () => {
    const d = design('10.0.0.0/24', ['10.0.0.0/25', '10.0.0.0/26', 'junk'], 'aws')
    const svg = buildDiagram(evaluate(d)).svg
    expect(svg).toContain('Invalid CIDR')
    expect(svg).toContain('Overlaps another subnet')
    expect((svg.match(/data-subnet=/g) ?? []).length).toBe(3)
  })

  it('handles an empty design, many lanes and standard mode', () => {
    const empty = buildDiagram(evaluate(design('192.168.0.0/16', [], 'standard')))
    expect(empty.svg).toContain('No subnets have been allocated yet')
    const many = design('10.0.0.0/16', Array.from({ length: 12 }, (_, i) => `10.0.${i}.0/24`), 'aws')
    many.allocations.forEach((a, i) => (a.az = `az-${i}`))
    const r = buildDiagram(evaluate(many))
    expect(r.width).toBeGreaterThan(760)
    expect((r.svg.match(/data-lane=/g) ?? []).length).toBe(12)
    expect(wellFormed(r.svg).ok).toBe(true)
    const std = buildDiagram(evaluate(design('10.0.0.0/24', ['10.0.0.0/25'], 'standard')))
    expect(std.svg).toContain('Parent network: 10.0.0.0/24')
    expect(std.svg).toContain('126 usable')
  })

  it('draws every subnet inside the diagram bounds and truncates long names', () => {
    const d = awsDesign()
    d.allocations[0].customName = 'x'.repeat(300)
    const r = buildDiagram(evaluate(d))
    expect(r.svg).not.toContain('x'.repeat(100))
    expect(r.svg).toContain('…')
    for (const m of r.svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)) {
      expect(Number(m[1]) + Number(m[3])).toBeLessThanOrEqual(r.width + 0.01)
      expect(Number(m[2]) + Number(m[4])).toBeLessThanOrEqual(r.height + 0.01)
    }
  })

  it('the well-formedness checker itself rejects broken markup', () => {
    expect(wellFormed('<svg><g></svg>').ok).toBe(false)
    expect(wellFormed('<svg>a & b</svg>').ok).toBe(false)
    expect(wellFormed('<svg><g/></svg>').ok).toBe(true)
  })

  it('text helpers', () => {
    expect(xml('a&b<c>"d"\'e')).toBe('a&amp;b&lt;c&gt;&quot;d&quot;&#39;e')
    expect(xml('a\u0000b\u001fc')).toBe('abc')
    expect(fit('short', 200, 12)).toBe('short')
    expect(textWidth(fit('a very long subnet name that does not fit', 100, 12), 12)).toBeLessThanOrEqual(100)
  })
})

describe('raster limits and PDF', () => {
  it('rasterScale caps size and refuses when even 1x does not fit', () => {
    expect(rasterScale(800, 600, 32_000_000)).toBe(2)
    expect(rasterScale(8000, 6000, 32_000_000)).toBeNull()
    expect(rasterScale(5000, 5000, 32_000_000)).toBeCloseTo(1.1313, 3)
    expect(rasterScale(20000, 100, 32_000_000)).toBeNull()
  })

  it('writes a structurally valid PDF whose xref offsets and image stream are correct', async () => {
    const w = 4, h = 3
    const rgb = new Uint8Array(w * h * 3).map((_, i) => (i * 7) % 256)
    const bytes = await buildPdf({ rgb, widthPx: w, heightPx: h }, { pageWidthPt: 300, pageHeightPt: 225, title: 'Plan é 日本', now: new Date('2026-01-02T03:04:05Z') })
    const text = new TextDecoder('latin1').decode(bytes)
    expect(text.startsWith('%PDF-1.4')).toBe(true)
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
    expect(text).toContain('/MediaBox [0 0 300 225]')
    expect(text).toContain('/Width 4 /Height 3')
    expect(text).toContain('D:20260102030405Z')
    const startxref = Number(/startxref\n(\d+)\n/.exec(text)![1])
    expect(text.slice(startxref, startxref + 4)).toBe('xref')
    const table = text.slice(startxref).split('\n').slice(3, 9) // entries for objects 1..6
    table.forEach((line, i) => {
      const off = Number(line.slice(0, 10))
      expect(text.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`)
    })
    // the stream length is exact and inflates back to the original pixels
    const m = /\/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/.exec(text)!
    const begin = m.index + m[0].length
    const len = Number(m[1])
    expect(text.slice(begin + len, begin + len + 10)).toBe('\nendstream')
    const inflated = new Uint8Array(await new Response(new Blob([bytes.slice(begin, begin + len)]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer())
    expect(Array.from(inflated)).toEqual(Array.from(rgb))
    await expect(buildPdf({ rgb: new Uint8Array(5), widthPx: 4, heightPx: 3 }, { pageWidthPt: 1, pageHeightPt: 1, title: 'x' })).rejects.toThrow()
  })
})
