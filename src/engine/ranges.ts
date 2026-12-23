import { type Cidr, type Interval } from './cidr'
import { ADDRESS_SPACE } from './ipv4'

/** Sort and coalesce overlapping or directly adjacent intervals. */
export function mergeIntervals(list: readonly Interval[]): Interval[] {
  const sorted = [...list].sort((a, b) => a.start - b.start || a.end - b.end)
  const out: Interval[] = []
  for (const iv of sorted) {
    const last = out[out.length - 1]
    if (last && iv.start <= last.end + 1) {
      if (iv.end > last.end) out[out.length - 1] = { start: last.start, end: iv.end }
    } else {
      out.push({ start: iv.start, end: iv.end })
    }
  }
  return out
}

/** `base` minus every interval in `removed`; returns the remaining gaps in order. */
export function subtractIntervals(base: Interval, removed: readonly Interval[]): Interval[] {
  const merged = mergeIntervals(removed)
  const out: Interval[] = []
  let cursor = base.start
  for (const r of merged) {
    if (r.end < cursor) continue
    if (r.start > base.end) break
    if (r.start > cursor) out.push({ start: cursor, end: Math.min(r.start - 1, base.end) })
    cursor = Math.max(cursor, r.end + 1)
    if (cursor > base.end) break
  }
  if (cursor <= base.end) out.push({ start: cursor, end: base.end })
  return out
}

export function intersectInterval(a: Interval, b: Interval): Interval | null {
  const start = Math.max(a.start, b.start)
  const end = Math.min(a.end, b.end)
  return start <= end ? { start, end } : null
}

export const intervalLength = (iv: Interval): number => iv.end - iv.start + 1
export const totalLength = (list: readonly Interval[]): number => list.reduce((s, iv) => s + intervalLength(iv), 0)

/** Lowest set bit of an address, i.e. the largest block size it is aligned to (2^32 for 0). */
function alignmentOf(addr: number): number {
  return addr === 0 ? ADDRESS_SPACE : (addr & -addr) >>> 0
}

/**
 * Minimal list of maximal, aligned CIDR blocks that exactly covers the interval.
 * Greedy: at each cursor take the biggest block that is both aligned and fits.
 */
export function intervalToCidrs(iv: Interval): Cidr[] {
  const out: Cidr[] = []
  let cur = iv.start
  while (cur <= iv.end) {
    let size = alignmentOf(cur)
    const remaining = iv.end - cur + 1
    while (size > remaining) size /= 2
    out.push({ start: cur, prefix: 32 - Math.log2(size) })
    cur += size
  }
  return out
}
