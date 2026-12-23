/**
 * Printable design diagram (SVG). Presentation only: every figure comes from an `Evaluation`
 * (the single calculation path); nothing is recomputed here. Subnets are grouped into
 * Availability Zone / site lanes and show custom name, generated name, CIDR and capacity.
 */
import { cidrEnd, cidrSize } from '@/engine/cidr'
import { formatIPv4 } from '@/engine/ipv4'
import type { AllocEval, Evaluation } from '@/engine/evaluate'
import { allocColor } from '@/lib/colors'
import { fmtInt, fmtPct } from '@/lib/format'

export interface Diagram {
  svg: string
  width: number
  height: number
  subnetCount: number
}

const SANS = "'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif"
const MONO = "Consolas, 'SFMono-Regular', Menlo, 'Liberation Mono', monospace"
const C = {
  bg: '#ffffff',
  text: '#0f172a',
  muted: '#475569',
  border: '#cbd5e1',
  lane: '#f8fafc',
  track: '#e2e8f0',
  error: '#b91c1c',
  warn: '#b45309',
} as const

const MARGIN = 32
const CARD_W = 250
const LANE_PAD = 12
const LANE_W = CARD_W + LANE_PAD * 2
const LANE_GAP = 16
const MAX_LANE_COLS = 4
const MIN_WIDTH = 760
const LINE = 17

/** XML-escape user text and drop characters that are not legal in XML 1.0. */
export function xml(s: string): string {
  return s
    .replaceAll(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replaceAll(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] as string)
}

/** Conservative text width estimate (px) so truncation never lets text spill out of a card. */
export function textWidth(s: string, px: number, kind: 'sans' | 'bold' | 'mono' = 'sans'): number {
  if (kind === 'mono') return [...s].length * px * 0.62
  let w = 0
  for (const ch of s) {
    if ('iIl.,:;\'|!jtf ()[]/'.includes(ch)) w += 0.34
    else if ('mwMW'.includes(ch)) w += 0.88
    else if (ch >= 'A' && ch <= 'Z') w += 0.68
    else if (ch.charCodeAt(0) > 0x2e80) w += 1.05 // CJK etc.
    else w += 0.56
  }
  return w * px * (kind === 'bold' ? 1.08 : 1)
}

export function fit(s: string, maxPx: number, px: number, kind: 'sans' | 'bold' | 'mono' = 'sans'): string {
  if (textWidth(s, px, kind) <= maxPx) return s
  const chars = [...s]
  while (chars.length > 1 && textWidth(`${chars.join('')}…`, px, kind) > maxPx) chars.pop()
  return `${chars.join('').trimEnd()}…`
}

const safeColor = (c: string) => (/^#[0-9a-fA-F]{6}$/.test(c) ? c : '#64748b')

const STATUS_TEXT = { ok: '', invalid: 'Invalid CIDR', overlap: 'Overlaps another subnet', 'out-of-range': 'Outside the parent network' } as const

interface Lane {
  key: string
  title: string
  items: AllocEval[]
  addresses: number
}

function buildLanes(ev: Evaluation): Lane[] {
  const byKey = new Map<string, Lane>()
  const unassigned = ev.design.mode === 'aws' ? 'No AZ assigned' : 'No zone / site'
  for (const a of ev.allocations) {
    const label = a.alloc.az.trim()
    const key = label.toLowerCase()
    let lane = byKey.get(key)
    if (!lane) {
      lane = { key, title: label || unassigned, items: [], addresses: 0 }
      byKey.set(key, lane)
    }
    lane.items.push(a)
    if (a.status === 'ok' && a.cidr) lane.addresses += cidrSize(a.cidr)
  }
  const order = new Map(ev.design.azs.map((z, i) => [z.trim().toLowerCase(), i]))
  const lanes = [...byKey.values()].sort((x, y) => {
    if (!x.key !== !y.key) return x.key ? -1 : 1 // unassigned lane last
    const ox = order.get(x.key) ?? Infinity
    const oy = order.get(y.key) ?? Infinity
    return ox - oy || x.title.localeCompare(y.title)
  })
  for (const l of lanes) {
    l.items.sort((a, b) => (a.cidr ? 0 : 1) - (b.cidr ? 0 : 1) || (a.cidr?.start ?? 0) - (b.cidr?.start ?? 0) || (a.cidr?.prefix ?? 0) - (b.cidr?.prefix ?? 0))
  }
  return lanes
}

function cardLines(a: AllocEval, aws: boolean): number {
  const al = a.alloc
  let n = 2 // title row + CIDR row
  if (al.customName.trim()) n++ // generated name row
  if (al.purpose.trim() || (al.environment && al.environment !== 'Other')) n++
  if (aws && al.routing !== 'unspecified') n++
  if (a.status !== 'ok') n++
  return n
}

const cardHeight = (a: AllocEval, aws: boolean) => 30 + (cardLines(a, aws) - 1) * LINE

function card(a: AllocEval, x: number, y: number, aws: boolean): string {
  const al = a.alloc
  const h = cardHeight(a, aws)
  const bad = a.status !== 'ok'
  const color = bad ? C.error : safeColor(allocColor(al))
  const tx = x + 15
  const maxW = CARD_W - 15 - 10
  const custom = al.customName.trim()
  const title = custom || al.name.trim() || al.cidr
  let ly = y + 20
  const out: string[] = []
  out.push(`<g data-subnet="${xml(al.id)}">`)
  out.push(`<rect x="${x}" y="${y}" width="${CARD_W}" height="${h}" rx="6" fill="${C.bg}" stroke="${bad ? C.error : C.border}" stroke-width="${bad ? 1.5 : 1}"/>`)
  out.push(`<rect x="${x}" y="${y}" width="6" height="${h}" rx="3" fill="${color}"/>`)
  out.push(`<text x="${tx}" y="${ly}" font-size="13.5" font-weight="700" fill="${C.text}">${xml(fit(title, maxW, 13.5, 'bold'))}</text>`)
  if (custom && al.name.trim()) {
    ly += LINE
    out.push(`<text x="${tx}" y="${ly}" font-size="11" fill="${C.muted}" font-family="${MONO}">${xml(fit(al.name.trim(), maxW, 11, 'mono'))}</text>`)
  }
  ly += LINE
  const cap = a.info ? (aws ? a.info.awsAssignable : a.info.usable) : null
  const capText = cap === null ? '' : `${fmtInt(cap)} ${aws ? 'assignable' : 'usable'}`
  const capW = textWidth(capText, 11)
  out.push(`<text x="${tx}" y="${ly}" font-size="12.5" font-weight="600" fill="${C.text}" font-family="${MONO}">${xml(fit(al.cidr, maxW - capW - 8, 12.5, 'mono'))}</text>`)
  if (capText) out.push(`<text x="${x + CARD_W - 10}" y="${ly}" font-size="11" text-anchor="end" fill="${C.muted}">${xml(capText)}</text>`)
  const meta = [al.purpose.trim(), al.environment && al.environment !== 'Other' ? al.environment : ''].filter(Boolean).join(' · ')
  if (meta) {
    ly += LINE
    out.push(`<text x="${tx}" y="${ly}" font-size="11" fill="${C.muted}">${xml(fit(meta, maxW, 11))}</text>`)
  }
  if (aws && al.routing !== 'unspecified') {
    ly += LINE
    const r = al.routing === 'public' ? 'Route to internet gateway (declared)' : 'No internet gateway route (declared)'
    out.push(`<text x="${tx}" y="${ly}" font-size="11" fill="${C.muted}">${xml(fit(r, maxW, 11))}</text>`)
  }
  if (bad) {
    ly += LINE
    out.push(`<text x="${tx}" y="${ly}" font-size="11" font-weight="700" fill="${C.error}">${xml(fit(`⚠ ${STATUS_TEXT[a.status]}`, maxW, 11, 'bold'))}</text>`)
  }
  out.push('</g>')
  return out.join('')
}

export interface DiagramOptions {
  /** Date printed in the footer (defaults to today). */
  now?: Date
}

export function buildDiagram(ev: Evaluation, opts: DiagramOptions = {}): Diagram {
  const d = ev.design
  const aws = d.mode === 'aws'
  const lanes = buildLanes(ev)
  const cols = lanes.length <= MAX_LANE_COLS ? Math.max(1, lanes.length) : Math.ceil(lanes.length / Math.ceil(lanes.length / MAX_LANE_COLS))
  const lanesW = cols * LANE_W + (cols - 1) * LANE_GAP
  const width = Math.max(MIN_WIDTH, lanesW + MARGIN * 2)
  const inner = width - MARGIN * 2
  const body: string[] = []
  let y = MARGIN

  // ---- title -----------------------------------------------------------------------
  const title = aws ? `${d.vpcName.trim() || d.name} (AWS VPC)` : d.name
  body.push(`<text x="${MARGIN}" y="${y + 24}" font-size="24" font-weight="700" fill="${C.text}">${xml(fit(title, inner, 24, 'bold'))}</text>`)
  y += 34
  const sub = aws ? `${d.name} · ${plural(ev.allocations.length)} · AWS reserves 5 addresses in every subnet` : plural(ev.allocations.length)
  body.push(`<text x="${MARGIN}" y="${y + 12}" font-size="12.5" fill="${C.muted}">${xml(fit(sub, inner, 12.5))}</text>`)
  y += 30

  // ---- address blocks ---------------------------------------------------------------
  for (const p of ev.parents) {
    const label = aws ? (p.index === 0 ? 'Primary CIDR' : `Secondary CIDR ${p.index}`) : 'Parent network'
    const count = ev.allocations.filter((a) => a.parentIndex === p.index).length
    const line = p.cidr
      ? `${label}: ${p.text} · ${fmtInt(p.total)} addresses · ${fmtInt(count)} ${count === 1 ? 'subnet' : 'subnets'} · ${p.total ? fmtPct(p.allocated / p.total) : '0.0%'} allocated`
      : `${label}: ${p.text} (invalid: ${p.error ?? 'cannot be parsed'})`
    body.push(`<text x="${MARGIN}" y="${y + 12}" font-size="13" font-weight="600" fill="${p.cidr ? C.text : C.error}" font-family="${SANS}">${xml(fit(line, inner, 13, 'bold'))}</text>`)
    y += 20
    if (p.cidr) {
      const total = cidrSize(p.cidr)
      body.push(`<rect x="${MARGIN}" y="${y}" width="${inner}" height="14" rx="3" fill="${C.track}"/>`)
      const parentStart = p.cidr.start
      for (const a of ev.allocations) {
        if (a.parentIndex !== p.index || a.status !== 'ok' || !a.cidr) continue
        const x0 = ((a.cidr.start - parentStart) / total) * inner
        const w = Math.max(1, (cidrSize(a.cidr) / total) * inner)
        body.push(`<rect x="${(MARGIN + x0).toFixed(2)}" y="${y}" width="${w.toFixed(2)}" height="14" fill="${safeColor(allocColor(a.alloc))}"/>`)
      }
      body.push(`<rect x="${MARGIN}" y="${y}" width="${inner}" height="14" rx="3" fill="none" stroke="${C.border}"/>`)
      y += 14 + 4
      body.push(`<text x="${MARGIN}" y="${y + 10}" font-size="10" fill="${C.muted}">${xml(formatIPv4(p.cidr.start))}</text>`)
      body.push(`<text x="${MARGIN + inner}" y="${y + 10}" font-size="10" text-anchor="end" fill="${C.muted}">${xml(`coloured = allocated, grey = free · ${formatIPv4(cidrEnd(p.cidr))}`)}</text>`)
      y += 22
    } else y += 6
  }
  y += 6

  // ---- lanes -------------------------------------------------------------------------
  if (lanes.length === 0) {
    body.push(`<text x="${MARGIN}" y="${y + 20}" font-size="14" fill="${C.muted}">No subnets have been allocated yet.</text>`)
    y += 44
  }
  for (let start = 0; start < lanes.length; start += cols) {
    const row = lanes.slice(start, start + cols)
    const heights = row.map((l) => 46 + l.items.reduce((s, a) => s + cardHeight(a, aws) + 10, 0) + 4)
    const rowH = Math.max(...heights)
    row.forEach((l, i) => {
      const lx = MARGIN + i * (LANE_W + LANE_GAP)
      body.push(`<g data-lane="${xml(l.title)}">`)
      body.push(`<rect x="${lx}" y="${y}" width="${LANE_W}" height="${rowH}" rx="10" fill="${C.lane}" stroke="${C.border}"/>`)
      body.push(`<text x="${lx + LANE_PAD}" y="${y + 22}" font-size="14" font-weight="700" fill="${C.text}">${xml(fit(l.title, LANE_W - LANE_PAD * 2, 14, 'bold'))}</text>`)
      body.push(`<text x="${lx + LANE_PAD}" y="${y + 38}" font-size="11" fill="${C.muted}">${xml(`${plural(l.items.length)} · ${fmtInt(l.addresses)} addresses`)}</text>`)
      let cy = y + 46
      for (const a of l.items) {
        body.push(card(a, lx + LANE_PAD, cy, aws))
        cy += cardHeight(a, aws) + 10
      }
      body.push('</g>')
    })
    y += rowH + LANE_GAP
  }

  // ---- legend + summary ------------------------------------------------------------
  const purposes = new Map<string, string>()
  for (const a of ev.allocations) {
    if (a.status !== 'ok') continue
    const key = a.alloc.purpose.trim() || 'No purpose set'
    if (!purposes.has(key) && !a.alloc.color) purposes.set(key, safeColor(allocColor(a.alloc)))
  }
  if (purposes.size) {
    let lx = MARGIN
    let ly = y + 4
    for (const [name, color] of purposes) {
      const w = 16 + textWidth(name, 11) + 18
      if (lx + w > MARGIN + inner) { lx = MARGIN; ly += 20 }
      body.push(`<rect x="${lx}" y="${ly}" width="11" height="11" rx="2" fill="${color}"/>`)
      body.push(`<text x="${lx + 16}" y="${ly + 10}" font-size="11" fill="${C.muted}">${xml(name)}</text>`)
      lx += w
    }
    y = ly + 28
  }
  const s = ev.summary
  const errors = ev.issues.filter((i) => i.severity === 'error').length
  const warnings = ev.issues.filter((i) => i.severity === 'warning').length
  const summary = [
    `Total ${fmtInt(s.totalAddresses)} addresses`,
    `allocated ${fmtInt(s.allocatedAddresses)} (${fmtPct(s.utilization)})`,
    `free ${fmtInt(s.freeAddresses)} in ${fmtInt(s.freeBlockCount)} ${s.freeBlockCount === 1 ? 'range' : 'ranges'}`,
    s.largestFree ? `largest free block ${s.largestFree.text}` : 'no free space',
  ].join(' · ')
  body.push(`<line x1="${MARGIN}" y1="${y}" x2="${MARGIN + inner}" y2="${y}" stroke="${C.border}"/>`)
  y += 20
  body.push(`<text x="${MARGIN}" y="${y}" font-size="12" fill="${C.text}">${xml(fit(summary, inner, 12))}</text>`)
  y += 18
  const val = errors || warnings ? `Validation: ${plural(errors, 'error')}, ${plural(warnings, 'warning')}. See the Validation Report in the Excel export.` : 'Validation: no errors or warnings.'
  body.push(`<text x="${MARGIN}" y="${y}" font-size="12" fill="${errors ? C.error : warnings ? C.warn : C.muted}" font-weight="${errors || warnings ? 700 : 400}">${xml(fit(val, inner, 12, errors || warnings ? 'bold' : 'sans'))}</text>`)
  y += 18
  const date = (opts.now ?? new Date()).toISOString().slice(0, 10)
  body.push(`<text x="${MARGIN}" y="${y}" font-size="10.5" fill="${C.muted}">${xml(`Generated ${date} by Visual Subnet Planner. Calculated locally in the browser.`)}</text>`)
  const height = y + MARGIN

  const svg =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${xml(SANS)}" role="img" aria-labelledby="t d">` +
    `<title id="t">${xml(title)}</title>` +
    `<desc id="d">${xml(`${plural(ev.allocations.length)} grouped by ${aws ? 'Availability Zone' : 'zone / site'}`)}</desc>` +
    `<rect width="${width}" height="${height}" fill="${C.bg}"/>` +
    body.join('') +
    `</svg>\n`
  return { svg, width, height, subnetCount: ev.allocations.length }
}

function plural(n: number, one = 'subnet'): string {
  return `${fmtInt(n)} ${n === 1 ? one : `${one}s`}`
}
