/** Network analysis: distributions and recommendations, all derived from the evaluation. */
import { capacityForPrefix, type Evaluation } from './evaluate'

export interface Distribution {
  label: string
  count: number
  addresses: number
}

export interface Recommendation {
  severity: 'error' | 'warning' | 'info' | 'success'
  text: string
}

function distribute(ev: Evaluation, key: (a: Evaluation['allocations'][number]) => string): Distribution[] {
  const map = new Map<string, Distribution>()
  for (const a of ev.allocations) {
    if (!a.cidr || a.parentIndex === -1) continue
    const label = key(a).trim() || 'Unassigned'
    const d = map.get(label) ?? { label, count: 0, addresses: 0 }
    d.count++
    d.addresses += 2 ** (32 - a.cidr.prefix)
    map.set(label, d)
  }
  return [...map.values()].sort((a, b) => b.addresses - a.addresses || a.label.localeCompare(b.label))
}

export const byPurpose = (ev: Evaluation) => distribute(ev, (a) => a.alloc.purpose)
export const byAz = (ev: Evaluation) => distribute(ev, (a) => a.alloc.az)

/** The most common prefix among valid allocations (ties: the larger subnet). */
export function commonPrefix(ev: Evaluation): number | null {
  const counts = new Map<number, number>()
  for (const a of ev.allocations) if (a.cidr && a.parentIndex !== -1) counts.set(a.cidr.prefix, (counts.get(a.cidr.prefix) ?? 0) + 1)
  let best: number | null = null
  for (const [p, n] of counts) if (best === null || n > counts.get(best)! || (n === counts.get(best) && p < best)) best = p
  return best
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

export function recommendations(ev: Evaluation): Recommendation[] {
  const out: Recommendation[] = []
  const s = ev.summary
  const overlapIssues = ev.issues.filter((i) => i.category === 'overlap' && i.allocIds)
  const invalid = ev.allocations.filter((a) => a.status === 'invalid')
  const outOfRange = ev.allocations.filter((a) => a.status === 'out-of-range')

  if (ev.parents.every((p) => !p.cidr)) {
    return [{ severity: 'error', text: 'No valid parent CIDR is defined. Enter a valid IPv4 CIDR to begin.' }]
  }
  if (overlapIssues.length) out.push({ severity: 'error', text: `${plural(overlapIssues.length, 'overlap')} detected between allocations. Resolve them before exporting a plan.` })
  if (invalid.length) out.push({ severity: 'error', text: `${plural(invalid.length, 'allocation')} ${invalid.length === 1 ? 'is' : 'are'} invalid (malformed, misaligned or breaking mode rules).` })
  if (outOfRange.length) out.push({ severity: 'error', text: `${plural(outOfRange.length, 'allocation')} ${outOfRange.length === 1 ? 'is' : 'are'} outside the parent address space.` })
  for (const i of ev.issues) if (i.category === 'aws' && i.severity === 'error') out.push({ severity: 'error', text: i.message })

  if (s.freeAddresses === 0) {
    out.push({ severity: 'warning', text: 'The network is fully allocated. Add a secondary or larger parent CIDR before planning more subnets.' })
  } else {
    if (s.largestFree) {
      out.push({
        severity: 'info',
        text: `Your largest available contiguous range is ${s.largestFree.text} (${s.largestFree.total.toLocaleString('en-US')} addresses, ${(s.largestFree.percentOfParent * 100).toFixed(1)}% of its parent).`,
      })
    }
    const common = commonPrefix(ev)
    const p = common ?? 24
    const cap = capacityForPrefix(ev.free, p)
    if (cap > 0) {
      out.push({
        severity: 'info',
        text: `Your network can accommodate ${plural(cap, `additional /${p} subnet`)}${common === null ? '' : ` (your most common subnet size)`}.`,
      })
    } else {
      out.push({ severity: 'warning', text: `No free block is large enough for another /${p} subnet.` })
    }
    const fitting = ev.free.filter((f) => f.prefix <= p).sort((a, b) => b.prefix - a.prefix || a.cidr.start - b.cidr.start)[0]
    if (fitting && s.largestFree && fitting.text !== s.largestFree.text) {
      out.push({
        severity: 'info',
        text: `Consider using the free ${fitting.text} block for the next /${p} subnet. It is the tightest fit and keeps ${s.largestFree.text} intact.`,
      })
    }
    if (s.fragmentation.band === 'moderate' || s.fragmentation.band === 'high') {
      out.push({
        severity: 'warning',
        text: `Your remaining free address space is fragmented (${s.freeBlockCount} blocks; largest ${s.largestFree?.text} holds ${(100 - s.fragmentation.score * 100).toFixed(0)}% of free space). Allocate with best-fit and avoid scattering small subnets.`,
      })
    }
  }
  if (s.utilization >= 0.8 && s.freeAddresses > 0) {
    out.push({ severity: 'warning', text: `Address space is ${(s.utilization * 100).toFixed(1)}% allocated; plan expansion capacity.` })
  }
  if (ev.design.mode === 'aws' && ev.allocations.length) {
    const azs = byAz(ev)
    const named = azs.filter((d) => d.label !== 'Unassigned')
    const unassigned = azs.find((d) => d.label === 'Unassigned')
    if (unassigned) out.push({ severity: 'warning', text: `${plural(unassigned.count, 'subnet')} ${unassigned.count === 1 ? 'has' : 'have'} no Availability Zone.` })
    if (named.length === 1) out.push({ severity: 'warning', text: `All AZ-assigned subnets are in ${named[0].label}; use at least two Availability Zones for resilience.` })
    if (named.length > 1) {
      const max = Math.max(...named.map((d) => d.count))
      const min = Math.min(...named.map((d) => d.count))
      if (max !== min) out.push({ severity: 'info', text: `Subnet counts differ across AZs (${named.map((d) => `${d.label}: ${d.count}`).join(', ')}).` })
    }
  }
  if (s.hostUtilization.subnetsReporting) {
    const h = s.hostUtilization
    out.push({ severity: 'info', text: `Host data for ${plural(h.subnetsReporting, 'subnet')}: ${h.inUse.toLocaleString('en-US')} of ${h.capacity.toLocaleString('en-US')} host addresses in use (${h.unused.toLocaleString('en-US')} unused inside allocated subnets).` })
  }
  if (!out.some((r) => r.severity === 'error')) {
    out.push({ severity: 'success', text: 'No overlaps, invalid CIDRs or out-of-range allocations were found.' })
  }
  return out
}
