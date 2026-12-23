/** Serialisation: JSON, CSV (with an import preview), and the shareable URL payload. */
import { cidrToString, parseCidr } from './cidr'
import {
  type Allocation,
  type Design,
  ENVIRONMENTS,
  type Environment,
  MAX_AWS_PARENTS,
  type Routing,
  blankAllocation,
  emptyDesign,
} from './model'
import { checkPlaceable } from './ops'

export const FORMAT = 'visual-subnet-planner'
export const MAX_ALLOCATIONS = 20000
const str = (v: unknown, max = 2000): string => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' ? String(v) : '')

// ------------------------------------------------------------------------ JSON ----

export function designToJson(design: Design): string {
  return JSON.stringify({ format: FORMAT, version: 1, exportedAt: new Date().toISOString(), design }, null, 2)
}

function sanitizeAllocation(raw: unknown): Allocation | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const env = str(r.environment)
  const routing = str(r.routing)
  const hosts = r.hostsInUse
  return blankAllocation({
    id: str(r.id, 64) || undefined,
    name: str(r.name, 200),
    customName: str(r.customName, 200),
    cidr: str(r.cidr, 64).trim(),
    purpose: str(r.purpose, 200),
    environment: (ENVIRONMENTS as readonly string[]).includes(env) ? (env as Environment) : 'Other',
    az: str(r.az, 64),
    description: str(r.description),
    owner: str(r.owner, 200),
    tags: Array.isArray(r.tags) ? r.tags.map((t) => str(t, 64)).filter(Boolean).slice(0, 50) : [],
    notes: str(r.notes),
    color: /^#[0-9a-fA-F]{6}$/.test(str(r.color, 7)) ? str(r.color, 7) : '',
    routing: (['public', 'private', 'unspecified'] as const).includes(routing as Routing) ? (routing as Routing) : 'unspecified',
    hostsInUse: typeof hosts === 'number' && Number.isFinite(hosts) && hosts >= 0 ? Math.floor(hosts) : null,
  })
}

/** Validate and sanitise an untrusted design object (from a file, localStorage or a URL). */
export function sanitizeDesign(raw: unknown): { ok: true; design: Design } | { ok: false; error: string } {
  const root = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  const d = root && 'design' in root && root.format === FORMAT ? (root.design as Record<string, unknown>) : root
  if (!d || typeof d !== 'object') return { ok: false, error: 'The file does not contain a design object' }
  const mode = d.mode === 'aws' ? 'aws' : d.mode === 'standard' ? 'standard' : null
  if (!mode) return { ok: false, error: 'Unknown or missing "mode" (expected "standard" or "aws")' }
  if (!Array.isArray(d.parents) || d.parents.length === 0) return { ok: false, error: 'The design has no parent CIDR' }
  if (d.parents.length > (mode === 'aws' ? MAX_AWS_PARENTS : 1)) return { ok: false, error: `Too many parent CIDRs for ${mode} mode` }
  if (!Array.isArray(d.allocations)) return { ok: false, error: 'Missing "allocations" array' }
  if (d.allocations.length > MAX_ALLOCATIONS) return { ok: false, error: `Too many allocations (limit ${MAX_ALLOCATIONS})` }
  const base = emptyDesign(mode)
  const allocations = d.allocations.map(sanitizeAllocation).filter((a): a is Allocation => a !== null)
  const ids = new Set<string>()
  for (const a of allocations) {
    while (ids.has(a.id)) a.id = blankAllocation({ cidr: '' }).id
    ids.add(a.id)
  }
  return {
    ok: true,
    design: {
      ...base,
      name: str(d.name, 200) || base.name,
      vpcName: str(d.vpcName, 200) || base.vpcName,
      parents: d.parents.map((p) => str(p, 64).trim()),
      allocations,
      hostSemantics: d.hostSemantics === 'legacy' ? 'legacy' : 'rfc3021',
      azs: Array.isArray(d.azs) && d.azs.length ? d.azs.map((a) => str(a, 64)).filter(Boolean).slice(0, 26) : base.azs,
      namingPattern: str(d.namingPattern, 100) || base.namingPattern,
    },
  }
}

export function parseDesignJson(text: string) {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    return { ok: false as const, error: `Not valid JSON: ${(e as Error).message}` }
  }
  return sanitizeDesign(raw)
}

// ------------------------------------------------------------------------- CSV ----

export const CSV_HEADERS = ['Name', 'CIDR', 'CustomName', 'Purpose', 'Environment', 'AZ', 'Description', 'Owner', 'Tags', 'Notes', 'Color', 'Routing', 'HostsInUse'] as const

const FORMULA_START = /^[=+\-@\t\r]/
const csvCell = (v: string, guardFormula: boolean): string => {
  let s = v
  if (guardFormula && FORMULA_START.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

export function designToCsv(design: Design): string {
  const rows = design.allocations.map((a) =>
    [a.name, a.cidr, a.customName, a.purpose, a.environment, a.az, a.description, a.owner, a.tags.join(';'), a.notes, a.color, a.routing, a.hostsInUse === null ? '' : String(a.hostsInUse)].map((v, i) => csvCell(v, i !== 1)),
  )
  return [CSV_HEADERS.join(','), ...rows.map((r) => r.join(','))].join('\r\n') + '\r\n'
}

/** RFC 4180 CSV parser (quoted fields, escaped quotes, embedded newlines). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const src = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++ } else quoted = false
      } else field += ch
    } else if (ch === '"' && field === '') quoted = true
    else if (ch === ',') { row.push(field); field = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(field); field = ''
      if (row.some((c) => c.trim() !== '')) rows.push(row)
      row = []
    } else field += ch
  }
  row.push(field)
  if (row.some((c) => c.trim() !== '')) rows.push(row)
  return rows
}

export interface ImportRow {
  line: number
  alloc: Allocation | null
  errors: string[]
  warnings: string[]
}

export interface ImportPreview {
  rows: ImportRow[]
  validCount: number
  errorCount: number
  headerError: string | null
}

const unguard = (s: string) => (/^'[=+\-@]/.test(s) ? s.slice(1) : s)

/** Parse CSV text into rows and validate each against `design` (placement, overlaps, mode rules). */
export function previewCsvImport(text: string, design: Design, mode: 'append' | 'replace'): ImportPreview {
  const table = parseCsv(text)
  if (table.length === 0) return { rows: [], validCount: 0, errorCount: 0, headerError: 'The CSV is empty' }
  const header = table[0].map((h) => h.trim().toLowerCase().replaceAll(/[\s_-]/g, ''))
  const col = (name: string) => header.indexOf(name.toLowerCase())
  const iCidr = col('cidr')
  if (iCidr === -1) return { rows: [], validCount: 0, errorCount: 0, headerError: 'No "CIDR" column found. Expected headers: ' + CSV_HEADERS.join(', ') }
  const get = (r: string[], name: string) => {
    const i = col(name)
    return i === -1 ? '' : (r[i] ?? '').trim()
  }
  let working: Design = mode === 'replace' ? { ...design, allocations: [] } : design
  const rows: ImportRow[] = []
  table.slice(1).forEach((r, idx) => {
    const line = idx + 2
    const errors: string[] = []
    const warnings: string[] = []
    const cidrText = unguard(r[iCidr] ?? '').trim()
    const parsed = parseCidr(cidrText, { allowBareHost: true })
    let cidr = cidrText
    if (!parsed.ok) {
      errors.push(parsed.error)
    } else {
      cidr = cidrToString(parsed.value)
      if (parsed.value.prefix === 32 && !cidrText.includes('/')) warnings.push('No prefix given; treated as /32')
      const problem = checkPlaceable(working, parsed.value)
      if (problem) errors.push(problem)
    }
    const env = get(r, 'environment')
    const envOk = (ENVIRONMENTS as readonly string[]).find((e) => e.toLowerCase() === env.toLowerCase())
    if (env && !envOk) warnings.push(`Unknown environment "${env}" set to Other`)
    const hostsText = get(r, 'hostsinuse')
    const hosts = hostsText === '' ? null : Number(hostsText)
    if (hosts !== null && (!Number.isInteger(hosts) || hosts < 0)) warnings.push('HostsInUse ignored (not a whole number)')
    const routing = get(r, 'routing').toLowerCase()
    const alloc = blankAllocation({
      cidr,
      name: unguard(get(r, 'name')),
      customName: unguard(get(r, 'customname')),
      purpose: unguard(get(r, 'purpose')),
      environment: (envOk as Environment) ?? 'Other',
      az: get(r, 'az'),
      description: unguard(get(r, 'description')),
      owner: unguard(get(r, 'owner')),
      tags: get(r, 'tags').split(/[;|]/).map((t) => t.trim()).filter(Boolean),
      notes: unguard(get(r, 'notes')),
      color: /^#[0-9a-fA-F]{6}$/.test(get(r, 'color')) ? get(r, 'color') : '',
      routing: routing === 'public' || routing === 'private' ? routing : 'unspecified',
      hostsInUse: hosts !== null && Number.isInteger(hosts) && hosts >= 0 ? hosts : null,
    })
    if (errors.length === 0) working = { ...working, allocations: [...working.allocations, alloc] }
    rows.push({ line, alloc: errors.length ? null : alloc, errors, warnings })
  })
  const validCount = rows.filter((r) => r.alloc).length
  return { rows, validCount, errorCount: rows.length - validCount, headerError: null }
}

export function applyCsvImport(design: Design, preview: ImportPreview, mode: 'append' | 'replace'): Design {
  const add = preview.rows.flatMap((r) => (r.alloc ? [r.alloc] : []))
  return { ...design, allocations: mode === 'replace' ? add : [...design.allocations, ...add] }
}

// ------------------------------------------------------------------- Share URL ----

const toB64Url = (bytes: Uint8Array) => {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
const fromB64Url = (s: string) => {
  const bin = atob(s.replaceAll('-', '+').replaceAll('_', '/'))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream))
  return new Uint8Array(await out.arrayBuffer())
}

/** Compact the design for URLs: drop default-valued allocation fields. */
function compact(design: Design) {
  const def = blankAllocation({ cidr: '' })
  return {
    ...design,
    allocations: design.allocations.map((a) => {
      const o: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(a)) {
        if (k === 'id') continue
        if (JSON.stringify(v) !== JSON.stringify((def as unknown as Record<string, unknown>)[k])) o[k] = v
      }
      o.cidr = a.cidr
      return o
    }),
  }
}

export async function encodeShare(design: Design): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(compact(design)))
  return 'z' + toB64Url(await pipe(json, new CompressionStream('deflate-raw')))
}

export async function decodeShare(payload: string) {
  try {
    if (!payload.startsWith('z')) return { ok: false as const, error: 'Unrecognised share link format' }
    const bytes = await pipe(fromB64Url(payload.slice(1)), new DecompressionStream('deflate-raw'))
    return sanitizeDesign(JSON.parse(new TextDecoder().decode(bytes)))
  } catch {
    return { ok: false as const, error: 'The share link is damaged or truncated' }
  }
}

export const SHARE_URL_WARNING_LENGTH = 6000


export function exportFileName(name: string, ext: string): string {
  const base = name.trim().replaceAll(/[^A-Za-z0-9._-]+/g, '-').replaceAll(/^-+|-+$/g, '') || 'subnet-plan'
  return `${base}.${ext}`
}
