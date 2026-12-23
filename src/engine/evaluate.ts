/**
 * The single calculation entry point. The map, tree, tables, analysis dashboard
 * and every export read from `evaluate(design)`; nothing is computed in the UI.
 */
import { validateAssociations } from './aws'
import {
  type Cidr,
  type Interval,
  cidrEnd,
  cidrInterval,
  cidrSize,
  cidrToString,
  compareCidr,
  contains,
  overlaps,
  parseCidr,
} from './cidr'
import { formatIPv4 } from './ipv4'
import type { Allocation, Design } from './model'
import {
  intersectInterval,
  intervalToCidrs,
  mergeIntervals,
  subtractIntervals,
  totalLength,
} from './ranges'
import { AWS_MAX_PREFIX, AWS_MIN_PREFIX, hostCapacity, subnetInfo, type SubnetInfo } from './rules'

export type Severity = 'error' | 'warning' | 'info'
export type IssueCategory = 'invalid' | 'overlap' | 'range' | 'aws' | 'warning'

export interface Issue {
  severity: Severity
  category: IssueCategory
  message: string
  allocIds?: string[]
}

export type AllocStatus = 'ok' | 'invalid' | 'overlap' | 'out-of-range'

export interface AllocEval {
  alloc: Allocation
  cidr: Cidr | null
  parentIndex: number
  status: AllocStatus
  issues: Issue[]
  info: SubnetInfo | null
}

export interface ParentEval {
  index: number
  text: string
  cidr: Cidr | null
  error: string | null
  /** Parent minus earlier parents (identical to the parent unless parents overlap). */
  effective: Interval[]
  total: number
  allocated: number
  free: number
}

export interface FreeBlock {
  cidr: Cidr
  text: string
  parentIndex: number
  start: string
  end: string
  prefix: number
  total: number
  percentOfParent: number
  suggestion: string
}

export interface Fragmentation {
  /** 1 − (largest free CIDR ÷ total free addresses). 0 = all free space is one block; →1 = scattered. */
  score: number
  band: 'none' | 'low' | 'moderate' | 'high'
  explanation: string
}

export interface Summary {
  totalAddresses: number
  allocatedAddresses: number
  freeAddresses: number
  utilization: number
  allocatedCount: number
  freeBlockCount: number
  largestFree: FreeBlock | null
  smallestAllocated: Cidr | null
  fragmentation: Fragmentation
  hostUtilization: { subnetsReporting: number; capacity: number; inUse: number; unused: number }
}

export interface Evaluation {
  design: Design
  parents: ParentEval[]
  allocations: AllocEval[]
  free: FreeBlock[]
  issues: Issue[]
  summary: Summary
}

export const FRAGMENTATION_BANDS = { low: 0.25, moderate: 0.6 } as const

export function describeFragmentation(totalFree: number, largestFree: number): Fragmentation {
  if (totalFree === 0) return { score: 0, band: 'none', explanation: 'No free address space.' }
  const score = 1 - largestFree / totalFree
  const band = score === 0 ? 'low' : score < FRAGMENTATION_BANDS.low ? 'low' : score < FRAGMENTATION_BANDS.moderate ? 'moderate' : 'high'
  const explanation =
    score === 0
      ? 'All free space is a single CIDR block.'
      : `${(score * 100).toFixed(0)}% of free space lies outside the largest free CIDR block.`
  return { score, band, explanation }
}

/** Describe what a free block could be used for, derived only from its size and the mode. */
export function suggestUse(c: Cidr, mode: Design['mode']): string {
  const sz = cidrSize(c)
  const fmt = (p: number) => `${2 ** (p - c.prefix)} × /${p}`
  if (mode === 'aws') {
    if (c.prefix > AWS_MAX_PREFIX) return `Smaller than an AWS subnet (/${AWS_MAX_PREFIX} minimum); leave as spare space`
    const parts: string[] = []
    const first = Math.max(c.prefix, AWS_MIN_PREFIX)
    parts.push(first === c.prefix ? `One /${c.prefix} subnet` : `Split into ${fmt(first)} (largest AWS subnet is /${AWS_MIN_PREFIX})`)
    for (const p of [c.prefix + 1, c.prefix + 2, 24, 26, 28]) {
      if (p > c.prefix && p <= AWS_MAX_PREFIX && p >= AWS_MIN_PREFIX && !parts.some((x) => x.includes(`/${p}`)) && parts.length < 4) parts.push(fmt(p))
    }
    return parts.join(', or ')
  }
  if (c.prefix === 32) return 'Single host route / loopback'
  if (c.prefix === 31) return 'Point-to-point link (RFC 3021)'
  if (c.prefix === 30) return 'Point-to-point link (2 usable hosts)'
  const opts = [c.prefix + 1, c.prefix + 2, 24, 26].filter((p, i, a) => p > c.prefix && p <= 30 && a.indexOf(p) === i).slice(0, 3)
  return [`One /${c.prefix} (${sz.toLocaleString('en-US')} addresses)`, ...opts.map(fmt)].join(', or ')
}

const MODE_ERRORS_LIMIT = 500

export function evaluate(design: Design): Evaluation {
  const issues: Issue[] = []
  const aws = design.mode === 'aws'

  // ---- parents -------------------------------------------------------------------
  const parents: ParentEval[] = design.parents.map((text, index) => {
    const r = parseCidr(text)
    return {
      index,
      text,
      cidr: r.ok ? r.value : null,
      error: r.ok ? null : r.error,
      effective: [],
      total: 0,
      allocated: 0,
      free: 0,
    }
  })
  const seen: Interval[] = []
  for (const p of parents) {
    if (!p.cidr) {
      issues.push({ severity: 'error', category: 'invalid', message: `Parent CIDR "${p.text}": ${p.error}` })
      continue
    }
    const iv = cidrInterval(p.cidr)
    p.effective = subtractIntervals(iv, seen)
    p.total = totalLength(p.effective)
    seen.push(iv)
    if (p.total < cidrSize(p.cidr)) {
      issues.push({
        severity: 'error',
        category: 'overlap',
        message: `Parent CIDR ${cidrToString(p.cidr)} overlaps an earlier parent; overlapping space is counted once`,
      })
    }
  }
  if (aws) {
    const findings = validateAssociations(parents.map((p) => ({ text: p.text, cidr: p.cidr })))
    for (const f of findings) issues.push({ severity: f.severity, category: 'aws', message: f.message })
  }

  // ---- allocations ---------------------------------------------------------------
  const allocations: AllocEval[] = design.allocations.map((alloc) => {
    const parsed = parseCidr(alloc.cidr)
    const ev: AllocEval = {
      alloc,
      cidr: parsed.ok ? parsed.value : null,
      parentIndex: -1,
      status: 'ok',
      issues: [],
      info: null,
    }
    const label = alloc.name || alloc.cidr
    if (!parsed.ok) {
      ev.status = 'invalid'
      ev.issues.push({ severity: 'error', category: 'invalid', message: `${label}: ${parsed.error}`, allocIds: [alloc.id] })
      return ev
    }
    ev.info = subnetInfo(parsed.value, design.hostSemantics)
    ev.parentIndex = parents.findIndex((p) => p.cidr && contains(p.cidr, parsed.value))
    if (ev.parentIndex === -1) {
      ev.status = 'out-of-range'
      const anyParent = parents.some((p) => p.cidr)
      ev.issues.push({
        severity: 'error',
        category: 'range',
        message: aws
          ? `${label} (${alloc.cidr}) is not contained within a single associated VPC CIDR block`
          : `${label} (${alloc.cidr}) is outside the parent network${anyParent ? '' : ' (no valid parent)'}`,
        allocIds: [alloc.id],
      })
    }
    if (aws) {
      if (parsed.value.prefix < AWS_MIN_PREFIX || parsed.value.prefix > AWS_MAX_PREFIX) {
        ev.issues.push({
          severity: 'error',
          category: 'aws',
          message: `${label} (${alloc.cidr}): AWS subnets must be between /${AWS_MIN_PREFIX} and /${AWS_MAX_PREFIX}`,
          allocIds: [alloc.id],
        })
        if (ev.status === 'ok') ev.status = 'invalid'
      }
      if (!alloc.az.trim()) {
        ev.issues.push({ severity: 'warning', category: 'warning', message: `${label}: no Availability Zone assigned (a subnet lives in exactly one AZ)`, allocIds: [alloc.id] })
      }
    }
    if (alloc.hostsInUse !== null) {
      const cap = hostCapacity(parsed.value, design.mode, design.hostSemantics)
      if (alloc.hostsInUse > cap) {
        ev.issues.push({
          severity: 'warning',
          category: 'warning',
          message: `${label}: ${alloc.hostsInUse.toLocaleString('en-US')} hosts in use exceeds the ${cap.toLocaleString('en-US')} available`,
          allocIds: [alloc.id],
        })
      }
    }
    return ev
  })

  // duplicate names
  const names = new Map<string, AllocEval[]>()
  for (const a of allocations) {
    const key = a.alloc.name.trim().toLowerCase()
    if (key) names.set(key, [...(names.get(key) ?? []), a])
  }
  for (const group of names.values()) {
    if (group.length > 1) {
      issues.push({
        severity: 'warning',
        category: 'warning',
        message: `Subnet name "${group[0].alloc.name}" is used by ${group.length} allocations`,
        allocIds: group.map((g) => g.alloc.id),
      })
    }
  }

  const customNames = new Map<string, AllocEval[]>()
  for (const a of allocations) {
    const key = a.alloc.customName.trim().toLowerCase()
    if (key) customNames.set(key, [...(customNames.get(key) ?? []), a])
  }
  for (const group of customNames.values()) {
    if (group.length > 1) {
      issues.push({
        severity: 'warning',
        category: 'warning',
        message: `Custom name "${group[0].alloc.customName}" is used by ${group.length} allocations`,
        allocIds: group.map((g) => g.alloc.id),
      })
    }
  }

  // overlaps among all syntactically valid allocations
  const valid = allocations.filter((a) => a.cidr).sort((x, y) => compareCidr(x.cidr!, y.cidr!))
  const overlapping = new Set<string>()
  let pairs = 0
  let active: AllocEval[] = []
  for (const a of valid) {
    active = active.filter((b) => cidrEnd(b.cidr!) >= a.cidr!.start)
    for (const b of active) {
      if (!overlaps(a.cidr!, b.cidr!)) continue
      overlapping.add(a.alloc.id)
      overlapping.add(b.alloc.id)
      pairs++
      if (pairs <= MODE_ERRORS_LIMIT) {
        const msg = `${b.alloc.name || b.alloc.cidr} (${cidrToString(b.cidr!)}) overlaps ${a.alloc.name || a.alloc.cidr} (${cidrToString(a.cidr!)})`
        const issue: Issue = { severity: 'error', category: 'overlap', message: msg, allocIds: [a.alloc.id, b.alloc.id] }
        issues.push(issue)
        a.issues.push(issue)
        b.issues.push(issue)
      }
    }
    active.push(a)
  }
  for (const a of allocations) if (overlapping.has(a.alloc.id) && a.status === 'ok') a.status = 'overlap'
  for (const a of allocations) {
    for (const i of a.issues) if (!issues.includes(i)) issues.push(i)
  }

  // ---- free ranges (per parent, independently) ------------------------------------
  const free: FreeBlock[] = []
  for (const p of parents) {
    if (!p.cidr) continue
    const inParent = allocations.filter((a) => a.parentIndex === p.index && a.cidr).map((a) => cidrInterval(a.cidr!))
    const taken: Interval[] = []
    for (const eff of p.effective) {
      for (const t of mergeIntervals(inParent)) {
        const x = intersectInterval(t, eff)
        if (x) taken.push(x)
      }
    }
    p.allocated = totalLength(mergeIntervals(taken))
    p.free = p.total - p.allocated
    for (const eff of p.effective) {
      for (const gap of subtractIntervals(eff, inParent)) {
        for (const c of intervalToCidrs(gap)) {
          free.push({
            cidr: c,
            text: cidrToString(c),
            parentIndex: p.index,
            start: formatIPv4(c.start),
            end: formatIPv4(cidrEnd(c)),
            prefix: c.prefix,
            total: cidrSize(c),
            percentOfParent: p.total ? cidrSize(c) / p.total : 0,
            suggestion: suggestUse(c, design.mode),
          })
        }
      }
    }
  }
  free.sort((a, b) => compareCidr(a.cidr, b.cidr))

  // ---- summary ---------------------------------------------------------------------
  const totalAddresses = parents.reduce((s, p) => s + p.total, 0)
  const allocatedAddresses = parents.reduce((s, p) => s + p.allocated, 0)
  const freeAddresses = parents.reduce((s, p) => s + p.free, 0)
  const largestFree = free.reduce<FreeBlock | null>((best, f) => (!best || f.total > best.total ? f : best), null)
  const counted = allocations.filter((a) => a.cidr && a.parentIndex !== -1)
  const smallestAllocated = counted.reduce<Cidr | null>((best, a) => (!best || a.cidr!.prefix > best.prefix ? a.cidr : best), null)

  let reporting = 0
  let cap = 0
  let used = 0
  for (const a of counted) {
    if (a.alloc.hostsInUse === null) continue
    reporting++
    const c = hostCapacity(a.cidr!, design.mode, design.hostSemantics)
    cap += c
    used += Math.min(a.alloc.hostsInUse, c)
  }

  const summary: Summary = {
    totalAddresses,
    allocatedAddresses,
    freeAddresses,
    utilization: totalAddresses ? allocatedAddresses / totalAddresses : 0,
    allocatedCount: counted.length,
    freeBlockCount: free.length,
    largestFree,
    smallestAllocated,
    fragmentation: describeFragmentation(freeAddresses, largestFree?.total ?? 0),
    hostUtilization: { subnetsReporting: reporting, capacity: cap, inUse: used, unused: cap - used },
  }

  const sev = { error: 0, warning: 1, info: 2 } as const
  issues.sort((a, b) => sev[a.severity] - sev[b.severity])
  return { design, parents, allocations, free, issues, summary }
}

/** How many /`prefix` subnets can be carved from the given free blocks (integer arithmetic). */
export function capacityForPrefix(free: readonly FreeBlock[], prefix: number): number {
  let n = 0
  for (const f of free) if (f.prefix <= prefix) n += 2 ** (prefix - f.prefix)
  return n
}

