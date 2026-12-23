/** Auto-allocation (VLSM): place a requirements table into the free space. */
import { type Cidr, cidrEnd, cidrSize, cidrToString, compareCidr } from './cidr'
import { evaluate } from './evaluate'
import { type Allocation, blankAllocation, type Design } from './model'
import { generateName } from './ops'
import { intervalToCidrs } from './ranges'
import { AWS_MAX_PREFIX, AWS_MIN_PREFIX, prefixForHosts } from './rules'

export type Strategy = 'first-fit' | 'best-fit'

export interface Requirement {
  id: string
  name: string
  /** "/24", "24", "250 hosts" or "h250". */
  size: string
  az: string
  purpose: string
}

export interface ParsedSize {
  prefix: number
  by: 'prefix' | 'hosts'
  hosts?: number
}

export function parseSize(text: string, mode: Design['mode'], sem: Design['hostSemantics']): { ok: true; value: ParsedSize } | { ok: false; error: string } {
  const t = text.trim().toLowerCase()
  if (!t) return { ok: false, error: 'Enter a prefix (/24) or a host count (250 hosts)' }
  const pm = /^\/?(\d{1,2})$/.exec(t)
  if (pm && (t.startsWith('/') || Number(pm[1]) <= 32) && (t.startsWith('/') || t.length <= 2)) {
    const prefix = Number(pm[1])
    if (prefix > 32) return { ok: false, error: `/${prefix} is not a valid prefix` }
    if (mode === 'aws' && (prefix < AWS_MIN_PREFIX || prefix > AWS_MAX_PREFIX)) {
      return { ok: false, error: `AWS subnets must be between /${AWS_MIN_PREFIX} and /${AWS_MAX_PREFIX}` }
    }
    return { ok: true, value: { prefix, by: 'prefix' } }
  }
  const hm = /^(?:h\s*)?(\d[\d,]*)\s*(?:hosts?|ips?|addresses)?$/.exec(t)
  if (hm) {
    const hosts = Number(hm[1].replaceAll(',', ''))
    const r = prefixForHosts(hosts, mode, sem)
    if (!r.ok) return { ok: false, error: r.error }
    return { ok: true, value: { prefix: r.value, by: 'hosts', hosts } }
  }
  return { ok: false, error: `Could not read "${text}". Use /24 or "250 hosts"` }
}

export interface PlanItem {
  req: Requirement
  prefix: number | null
  by: 'prefix' | 'hosts'
  status: 'placed' | 'failed'
  cidr: Cidr | null
  warnings: string[]
  error?: string
}

export interface Plan {
  strategy: Strategy
  items: PlanItem[]
  warnings: string[]
}

/**
 * Sort by descending size, then place each into the free space.
 * first-fit: lowest-addressed free block that is large enough (packs low addresses).
 * best-fit: smallest free block that is large enough (preserves large free blocks).
 */
export function planAllocation(design: Design, reqs: readonly Requirement[], strategy: Strategy): Plan {
  const ev = evaluate(design)
  let pool = ev.free.map((f) => f.cidr)
  const warnings: string[] = []
  const resolved: PlanItem[] = reqs.map((req) => {
    const parsed = parseSize(req.size, design.mode, design.hostSemantics)
    if (!parsed.ok) return { req, prefix: null, by: 'prefix', status: 'failed', cidr: null, warnings: [], error: parsed.error }
    const w: string[] = []
    if (design.mode === 'aws' && !req.az.trim()) w.push('No Availability Zone given')
    if (parsed.value.by === 'hosts') w.push(`${parsed.value.hosts!.toLocaleString('en-US')} hosts → /${parsed.value.prefix}${design.mode === 'aws' ? ' (includes the 5 AWS reserved addresses)' : ''}`)
    return { req, prefix: parsed.value.prefix, by: parsed.value.by, status: 'failed', cidr: null, warnings: w }
  })

  const order = resolved
    .map((item, i) => ({ item, i }))
    .sort((a, b) => (a.item.prefix ?? 99) - (b.item.prefix ?? 99) || a.i - b.i)

  for (const { item } of order) {
    if (item.prefix === null) continue
    const need = item.prefix
    const fits = pool.filter((b) => b.prefix <= need)
    if (fits.length === 0) {
      item.error = `No free block can hold a /${need} (${cidrSize({ start: 0, prefix: need }).toLocaleString('en-US')} addresses)`
      continue
    }
    const chosen =
      strategy === 'first-fit'
        ? fits.reduce((a, b) => (b.start < a.start ? b : a))
        : fits.reduce((a, b) => (b.prefix > a.prefix || (b.prefix === a.prefix && b.start < a.start) ? b : a))
    const placed: Cidr = { start: chosen.start, prefix: need }
    item.cidr = placed
    item.status = 'placed'
    const rest = chosen.prefix === need ? [] : intervalToCidrs({ start: placed.start + cidrSize(placed), end: cidrEnd(chosen) })
    pool = [...pool.filter((b) => b !== chosen), ...rest].sort(compareCidr)
  }
  const failed = resolved.filter((r) => r.status === 'failed').length
  if (failed) warnings.push(`${failed} requirement${failed === 1 ? '' : 's'} could not be placed`)
  const names = new Map<string, number>()
  for (const r of reqs) if (r.name.trim()) names.set(r.name.trim().toLowerCase(), (names.get(r.name.trim().toLowerCase()) ?? 0) + 1)
  for (const [n, c] of names) if (c > 1) warnings.push(`Name "${n}" is used by ${c} requirements`)
  return { strategy, items: resolved, warnings }
}

/** Create allocations for the accepted plan items. */
export function applyPlan(design: Design, items: readonly PlanItem[]): Design {
  let d = design
  const placed = items.filter((i) => i.status === 'placed' && i.cidr).sort((a, b) => compareCidr(a.cidr!, b.cidr!))
  for (const item of placed) {
    const partial: Partial<Allocation> = { purpose: item.req.purpose, az: item.req.az }
    const name = item.req.name.trim() || generateName(d, item.cidr!)
    d = { ...d, allocations: [...d.allocations, blankAllocation({ ...partial, name, cidr: cidrToString(item.cidr!) })] }
  }
  return d
}
