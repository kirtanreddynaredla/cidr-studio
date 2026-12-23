import { type Cidr, parseCidr } from '../cidr'
import { type Design, emptyDesign } from '../model'

export const c = (t: string): Cidr => {
  const r = parseCidr(t)
  if (!r.ok) throw new Error(r.error)
  return r.value
}

export function design(parent: string, allocs: string[] = [], mode: 'standard' | 'aws' = 'standard'): Design {
  const d = emptyDesign(mode)
  d.parents = [parent]
  d.allocations = allocs.map((cidr, i) => ({
    id: `t${i}`, name: `S${i}`, customName: '', cidr, purpose: '', environment: 'Other', az: mode === 'aws' ? 'AZ-A' : '', description: '', owner: '', tags: [], notes: '', color: '', routing: 'unspecified', hostsInUse: null,
  }))
  return d
}

/** Small deterministic PRNG for reproducible randomized tests. */
export function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
