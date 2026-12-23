import { describe, expect, it } from 'vitest'
import { cidrEnd, cidrSize, cidrToString, overlaps } from '../cidr'
import { capacityForPrefix, evaluate } from '../evaluate'
import { intervalToCidrs, mergeIntervals, subtractIntervals } from '../ranges'
import { c, design, rng } from './helpers'

const free = (parent: string, allocs: string[]) => evaluate(design(parent, allocs)).free.map((f) => f.text)

describe('free CIDR calculation', () => {
  it('spec example: /24, /24, /22 inside a /16', () => {
    expect(free('10.0.0.0/16', ['10.0.0.0/24', '10.0.1.0/24', '10.0.4.0/22'])).toEqual([
      '10.0.2.0/23',
      '10.0.8.0/21',
      '10.0.16.0/20',
      '10.0.32.0/19',
      '10.0.64.0/18',
      '10.0.128.0/17',
    ])
  })
  it('completely free network is the parent itself', () => {
    const ev = evaluate(design('10.0.0.0/16'))
    expect(ev.free.map((f) => f.text)).toEqual(['10.0.0.0/16'])
    expect(ev.summary.freeAddresses).toBe(65536)
    expect(ev.summary.utilization).toBe(0)
    expect(ev.summary.fragmentation.score).toBe(0)
  })
  it('fully allocated network has no free blocks', () => {
    const ev = evaluate(design('10.0.0.0/24', ['10.0.0.0/25', '10.0.0.128/26', '10.0.0.192/26']))
    expect(ev.free).toEqual([])
    expect(ev.summary.freeAddresses).toBe(0)
    expect(ev.summary.utilization).toBe(1)
    expect(ev.summary.largestFree).toBeNull()
    expect(ev.summary.fragmentation.band).toBe('none')
  })
  it('multiple allocated and free ranges', () => {
    expect(free('10.0.0.0/24', ['10.0.0.64/26', '10.0.0.192/27'])).toEqual(['10.0.0.0/26', '10.0.0.128/26', '10.0.0.224/27'])
  })
  it('/8 parent is handled with interval arithmetic', () => {
    const ev = evaluate(design('10.0.0.0/8', ['10.0.0.0/24', '10.255.255.255/32']))
    expect(ev.summary.totalAddresses).toBe(2 ** 24)
    expect(ev.summary.allocatedAddresses).toBe(257)
    expect(ev.summary.freeAddresses).toBe(2 ** 24 - 257)
    expect(ev.free[0].text).toBe('10.0.1.0/24')
    expect(ev.free[ev.free.length - 1].text).toBe('10.255.255.254/32')
  })
  it('whole IPv4 space', () => {
    const ev = evaluate(design('0.0.0.0/0', ['0.0.0.0/1']))
    expect(ev.free.map((f) => f.text)).toEqual(['128.0.0.0/1'])
    expect(ev.summary.totalAddresses).toBe(2 ** 32)
  })
  it('reports percent of parent and metadata', () => {
    const ev = evaluate(design('10.0.0.0/24', ['10.0.0.0/25']))
    const f = ev.free[0]
    expect(f).toMatchObject({ text: '10.0.0.128/25', start: '10.0.0.128', end: '10.0.0.255', prefix: 25, total: 128 })
    expect(f.percentOfParent).toBe(0.5)
    expect(f.suggestion).toMatch(/\/25/)
  })
  it('prefix filter capacity', () => {
    const ev = evaluate(design('10.0.0.0/16', ['10.0.0.0/24', '10.0.1.0/24', '10.0.4.0/22']))
    expect(capacityForPrefix(ev.free, 24)).toBe(256 - (1 + 1 + 4))
    expect(capacityForPrefix(ev.free, 17)).toBe(1)
    expect(capacityForPrefix(ev.free, 16)).toBe(0)
  })
})

describe('invariants', () => {
  it('free + allocated = total, free never overlaps allocations, free blocks are maximal (randomized)', () => {
    const rand = rng(42)
    for (let round = 0; round < 300; round++) {
      const parentPrefix = 8 + Math.floor(rand() * 17)
      const parent = { start: Math.floor(rand() * 200) * 2 ** 24 % 2 ** 32, prefix: parentPrefix }
      parent.start -= parent.start % 2 ** (32 - parentPrefix)
      const allocs: string[] = []
      const taken: { start: number; prefix: number }[] = []
      for (let k = 0; k < 12; k++) {
        const p = Math.min(32, parentPrefix + Math.floor(rand() * Math.min(14, 33 - parentPrefix)))
        const size = 2 ** (32 - p)
        const start = parent.start + Math.floor(rand() * (2 ** (32 - parentPrefix) / size)) * size
        const cand = { start, prefix: p }
        if (taken.some((t) => overlaps(t, cand))) continue
        taken.push(cand)
        allocs.push(cidrToString(cand))
      }
      const ev = evaluate(design(cidrToString(parent), allocs))
      expect(ev.issues.filter((i) => i.severity === 'error')).toEqual([])
      const s = ev.summary
      expect(s.allocatedAddresses + s.freeAddresses).toBe(s.totalAddresses)
      expect(ev.free.reduce((n, f) => n + f.total, 0)).toBe(s.freeAddresses)
      for (const f of ev.free) {
        expect(taken.some((t) => overlaps(t, f.cidr))).toBe(false)
        expect(f.cidr.start % cidrSize(f.cidr)).toBe(0)
        // maximal: the parent block of a free block must not be wholly free (unless beyond the parent)
        if (f.prefix > parentPrefix) {
          const size = cidrSize(f.cidr) * 2
          const up = { start: f.cidr.start - (f.cidr.start % size), prefix: f.prefix - 1 }
          const wholly = !taken.some((t) => overlaps(t, up))
          expect(wholly, `${f.text} could be merged into ${cidrToString(up)}`).toBe(false)
        }
      }
      for (let i = 1; i < ev.free.length; i++) expect(overlaps(ev.free[i - 1].cidr, ev.free[i].cidr)).toBe(false)
    }
  })

  it('range subtraction matches a brute-force bitmap (randomized)', () => {
    const rand = rng(7)
    for (let round = 0; round < 400; round++) {
      const N = 64
      const base = { start: 0, end: N - 1 }
      const removed = Array.from({ length: Math.floor(rand() * 6) }, () => {
        const a = Math.floor(rand() * N)
        return { start: a, end: Math.min(N - 1, a + Math.floor(rand() * 12)) }
      })
      const bitmap = Array(N).fill(true)
      for (const r of removed) for (let i = r.start; i <= r.end; i++) bitmap[i] = false
      const gaps = subtractIntervals(base, removed)
      const rebuilt = Array(N).fill(false)
      for (const g of gaps) for (let i = g.start; i <= g.end; i++) rebuilt[i] = true
      expect(rebuilt).toEqual(bitmap)
      // gaps are separated by at least one removed address
      gaps.slice(1).forEach((g, i) => expect(g.start).toBeGreaterThan(gaps[i].end + 1))
    }
  })

  it('intervalToCidrs is an exact, aligned, minimal cover (randomized)', () => {
    const rand = rng(99)
    for (let round = 0; round < 500; round++) {
      const start = Math.floor(rand() * 2 ** 20)
      const end = start + Math.floor(rand() * 5000)
      const blocks = intervalToCidrs({ start, end })
      expect(blocks[0].start).toBe(start)
      expect(cidrEnd(blocks[blocks.length - 1])).toBe(end)
      blocks.forEach((b, i) => {
        expect(b.start % cidrSize(b)).toBe(0)
        if (i) expect(b.start).toBe(cidrEnd(blocks[i - 1]) + 1)
      })
      expect(blocks.reduce((n, b) => n + cidrSize(b), 0)).toBe(end - start + 1)
      expect(blocks.length).toBeLessThanOrEqual(62)
    }
    expect(intervalToCidrs({ start: 0, end: 2 ** 32 - 1 }).map(cidrToString)).toEqual(['0.0.0.0/0'])
    expect(mergeIntervals([{ start: 5, end: 9 }, { start: 0, end: 4 }])).toEqual([{ start: 0, end: 9 }])
  })

  it('misaligned and overlapping allocations are flagged and never double counted', () => {
    const ev = evaluate(design('10.0.0.0/24', ['10.0.0.0/25', '10.0.0.64/26', '10.0.0.5/26', 'junk', '192.168.0.0/24']))
    expect(ev.issues.filter((i) => i.category === 'overlap')).toHaveLength(1)
    expect(ev.allocations.map((a) => a.status)).toEqual(['overlap', 'overlap', 'invalid', 'invalid', 'out-of-range'])
    expect(ev.summary.allocatedAddresses).toBe(128)
    expect(ev.summary.allocatedAddresses + ev.summary.freeAddresses).toBe(256)
    expect(ev.free.map((f) => f.text)).toEqual(['10.0.0.128/25'])
  })
})

describe('multiple parents', () => {
  it('are evaluated independently and aggregated without double counting', () => {
    const d = design('10.0.0.0/16', ['10.0.0.0/24', '10.1.0.0/24'], 'aws')
    d.parents = ['10.0.0.0/16', '10.1.0.0/16', '10.0.4.0/22']
    const ev = evaluate(d)
    expect(ev.parents.map((p) => p.total)).toEqual([65536, 65536, 0])
    expect(ev.summary.totalAddresses).toBe(131072)
    expect(ev.summary.allocatedAddresses).toBe(512)
    expect(ev.summary.freeAddresses).toBe(131072 - 512)
    // free blocks never straddle the two adjacent parents
    expect(ev.free.every((f) => ev.parents[f.parentIndex].cidr && f.cidr.start >= ev.parents[f.parentIndex].cidr!.start && cidrEnd(f.cidr) <= cidrEnd(ev.parents[f.parentIndex].cidr!))).toBe(true)
    expect(ev.issues.some((i) => i.category === 'overlap' && /overlaps an earlier parent/.test(i.message))).toBe(true)
  })
  it('c helper sanity', () => expect(cidrToString(c('1.2.3.0/24'))).toBe('1.2.3.0/24'))
})
