import { describe, expect, it } from 'vitest'
import { applyPlan, parseSize, planAllocation, type Requirement } from '../allocator'
import { cidrToString, overlaps } from '../cidr'
import { evaluate } from '../evaluate'
import { addAllocation, deleteAllocations, joinInto, mergeOption, splitBlock, updateAllocation } from '../ops'
import { buildTree } from '../tree'
import { byAz, byPurpose, recommendations } from '../analysis'
import { c, design } from './helpers'

const must = (r: ReturnType<typeof addAllocation>) => {
  if (!r.ok) throw new Error(r.error)
  return r.design
}
const cidrs = (d: ReturnType<typeof design>) => d.allocations.map((a) => a.cidr).sort()

describe('split / merge operations', () => {
  it('splits a free parent into two /17 then four /18', () => {
    expect(cidrs(must(splitBlock(design('10.0.0.0/16'), c('10.0.0.0/16'), 17)))).toEqual(['10.0.0.0/17', '10.0.128.0/17'])
    expect(splitBlock(design('10.0.0.0/16'), c('10.0.0.0/16'), 18).ok).toBe(true)
  })
  it('splitting an allocation replaces it and inherits metadata', () => {
    const d = design('10.0.0.0/24', ['10.0.0.0/24'])
    d.allocations[0].name = 'Web'
    d.allocations[0].purpose = 'Public'
    const out = must(splitBlock(d, c('10.0.0.0/24'), 26))
    expect(out.allocations).toHaveLength(4)
    expect(out.allocations.map((a) => a.name)).toEqual(['Web-1', 'Web-2', 'Web-3', 'Web-4'])
    expect(out.allocations.every((a) => a.purpose === 'Public')).toBe(true)
    expect(new Set(out.allocations.map((a) => a.id)).size).toBe(4)
  })
  it('refuses to split a block that already contains allocations, or beyond limits', () => {
    const d = design('10.0.0.0/24', ['10.0.0.0/26'])
    expect(splitBlock(d, c('10.0.0.0/24'), 25).ok).toBe(false)
    expect(splitBlock(design('10.0.0.0/8'), c('10.0.0.0/8'), 30).ok).toBe(false)
    expect(splitBlock(d, c('10.0.0.0/26'), 26).ok).toBe(false)
    expect(splitBlock(d, c('11.0.0.0/24'), 25).ok).toBe(false)
  })
  it('AWS refuses splits below /28', () => {
    const d = design('10.0.0.0/24', [], 'aws')
    expect(splitBlock(d, c('10.0.0.0/24'), 28).ok).toBe(true)
    expect(splitBlock(d, c('10.0.0.0/24'), 29).ok).toBe(false)
  })
  it('merges adjacent siblings', () => {
    const d = design('10.0.0.0/16', ['10.0.0.0/24', '10.0.1.0/24', '10.0.2.0/24'])
    const m = mergeOption(d, c('10.0.0.0/24'))!
    expect(cidrToString(m.target)).toBe('10.0.0.0/23')
    expect(m.siblingState).toBe('allocation')
    const joined = must(joinInto(d, m.target))
    expect(cidrs(joined)).toEqual(['10.0.0.0/23', '10.0.2.0/24'])
    // non-siblings are not merged: 10.0.1.0/24 + 10.0.2.0/24 have different parents
    expect(cidrToString(mergeOption(d, c('10.0.2.0/24'))!.target)).toBe('10.0.2.0/23')
    expect(mergeOption(d, c('10.0.2.0/24'))!.siblingState).toBe('free')
  })
  it('never merges beyond the parent boundary', () => {
    const d = design('10.0.0.0/24', ['10.0.0.0/24'])
    expect(mergeOption(d, c('10.0.0.0/24'))).toBeNull()
    expect(joinInto(d, c('10.0.0.0/23')).ok).toBe(false)
  })
  it('join of a divided node collapses all descendants', () => {
    const d = must(splitBlock(design('10.0.0.0/24'), c('10.0.0.0/24'), 28))
    expect(d.allocations).toHaveLength(16)
    expect(cidrs(must(joinInto(d, c('10.0.0.0/24'))))).toEqual(['10.0.0.0/24'])
  })
  it('add / update / delete reject overlaps and misalignment', () => {
    let d = must(addAllocation(design('10.0.0.0/16'), '10.0.0.0/24', { name: 'A' }))
    expect(addAllocation(d, '10.0.0.128/25').ok).toBe(false)
    expect(addAllocation(d, '10.0.0.5/24').ok).toBe(false)
    expect(addAllocation(d, '172.16.0.0/24').ok).toBe(false)
    d = must(addAllocation(d, '10.0.1.0/24', { name: 'B' }))
    const idB = d.allocations[1].id
    expect(updateAllocation(d, idB, { cidr: '10.0.0.0/25' }).ok).toBe(false)
    expect(updateAllocation(d, idB, { cidr: '10.0.2.0/24', owner: 'net' }).ok).toBe(true)
    expect(updateAllocation(d, idB, { notes: 'x' }).ok).toBe(true)
    const after = must(deleteAllocations(d, [idB]))
    expect(after.allocations).toHaveLength(1)
    expect(deleteAllocations(d, ['nope']).ok).toBe(false)
  })
  it('splitting never creates overlap (randomized sequence)', () => {
    let d = design('10.0.0.0/16')
    const steps: [string, number][] = [['10.0.0.0/16', 18], ['10.0.64.0/18', 20], ['10.0.0.0/18', 19], ['10.0.0.0/19', 24]]
    for (const [b, p] of steps) {
      const r = splitBlock(d, c(b), p)
      if (r.ok) d = r.design
    }
    const ev = evaluate(d)
    expect(ev.issues.filter((i) => i.severity === 'error')).toEqual([])
    expect(ev.summary.allocatedAddresses + ev.summary.freeAddresses).toBe(65536)
  })
})

describe('tree', () => {
  it('derives the hierarchy; leaves are allocations or maximal free blocks', () => {
    const d = design('10.0.0.0/24', ['10.0.0.0/26', '10.0.0.64/27'])
    const ev = evaluate(d)
    const tree = buildTree(c('10.0.0.0/24'), ev.allocations.map((a) => ({ id: a.alloc.id, cidr: a.cidr! })))
    const leaves: string[] = []
    const walk = (n: typeof tree) => (n.children.length ? n.children.forEach(walk) : leaves.push(`${n.kind}:${n.key}`))
    walk(tree)
    expect(leaves).toEqual(['allocation:10.0.0.0/26', 'allocation:10.0.0.64/27', 'free:10.0.0.96/27', 'free:10.0.0.128/25'])
    expect(ev.free.map((f) => `free:${f.text}`)).toEqual(leaves.filter((l) => l.startsWith('free')))
  })
})

const reqs = (rows: string[][]): Requirement[] => rows.map(([name, size, az, purpose], i) => ({ id: `r${i}`, name, size, az, purpose }))

describe('allocator', () => {
  const rows = reqs([
    ['Web-AZ-A', '/24', 'AZ-A', 'Public'],
    ['Web-AZ-B', '/24', 'AZ-B', 'Public'],
    ['App-AZ-A', '/23', 'AZ-A', 'Application'],
    ['App-AZ-B', '/23', 'AZ-B', 'Application'],
    ['DB-AZ-A', '/25', 'AZ-A', 'Database'],
    ['DB-AZ-B', '/25', 'AZ-B', 'Database'],
    ['Management', '/26', 'AZ-A', 'Management'],
  ])
  it('VLSM: unequal sizes, descending order, valid and non-overlapping (first-fit)', () => {
    const d = design('10.0.0.0/16', [], 'aws')
    const plan = planAllocation(d, rows, 'first-fit')
    expect(plan.items.every((i) => i.status === 'placed')).toBe(true)
    const placed = plan.items.map((i) => i.cidr!)
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) expect(overlaps(placed[i], placed[j])).toBe(false)
    const byName = Object.fromEntries(plan.items.map((i) => [i.req.name, cidrToString(i.cidr!)]))
    expect(byName).toEqual({
      'App-AZ-A': '10.0.0.0/23',
      'App-AZ-B': '10.0.2.0/23',
      'Web-AZ-A': '10.0.4.0/24',
      'Web-AZ-B': '10.0.5.0/24',
      'DB-AZ-A': '10.0.6.0/25',
      'DB-AZ-B': '10.0.6.128/25',
      Management: '10.0.7.0/26',
    })
    const applied = applyPlan(d, plan.items)
    const ev = evaluate(applied)
    expect(ev.issues.filter((i) => i.severity === 'error')).toEqual([])
    expect(applied.allocations).toHaveLength(7)
  })
  it('first-fit vs best-fit differ and best-fit preserves the large block', () => {
    // free: 10.0.0.0/25 (low, large) is taken -> arrange free blocks [/26 @ .0] [/25 @ .128 ... ]
    const d = design('10.0.0.0/24', ['10.0.0.64/26', '10.0.0.192/26'])
    // free blocks: 10.0.0.0/26 and 10.0.0.128/26 ; make a bigger one by freeing differently
    const d2 = design('10.0.0.0/23', ['10.0.0.64/26', '10.0.0.192/26'])
    // free: 10.0.0.0/26, 10.0.0.128/26, 10.0.1.0/24
    const need = reqs([['x', '/26', '', '']])
    const ff = planAllocation(d2, need, 'first-fit').items[0].cidr!
    const bf = planAllocation(d2, need, 'best-fit').items[0].cidr!
    expect(cidrToString(ff)).toBe('10.0.0.0/26')
    expect(cidrToString(bf)).toBe('10.0.0.0/26')
    // Now the lowest free block is the big one
    const d3 = design('10.0.0.0/23', ['10.0.1.64/26', '10.0.1.192/26'])
    // free: 10.0.0.0/24 (lowest, big), 10.0.1.0/26, 10.0.1.128/26
    expect(cidrToString(planAllocation(d3, need, 'first-fit').items[0].cidr!)).toBe('10.0.0.0/26')
    expect(cidrToString(planAllocation(d3, need, 'best-fit').items[0].cidr!)).toBe('10.0.1.0/26')
    void d
  })
  it('reports failures and warnings; hosts input uses mode rules', () => {
    const d = design('10.0.0.0/24', ['10.0.0.0/25'], 'aws')
    const plan = planAllocation(d, reqs([['big', '/24', 'AZ-A', ''], ['hosts', '100 hosts', '', '']]), 'best-fit')
    expect(plan.items[0].status).toBe('failed')
    expect(plan.items[1].prefix).toBe(25) // 100 + 5 reserved still fits a /25 (123 assignable)
    expect(plan.items[1].warnings.join()).toMatch(/reserved/)
    expect(plan.warnings.join()).toMatch(/could not be placed/)
    expect(planAllocation(d, reqs([['bad', 'banana', '', '']]), 'first-fit').items[0].error).toBeTruthy()
  })
  it('parseSize', () => {
    expect(parseSize('/24', 'standard', 'rfc3021')).toMatchObject({ ok: true, value: { prefix: 24 } })
    expect(parseSize('250 hosts', 'aws', 'rfc3021')).toMatchObject({ ok: true, value: { prefix: 24, by: 'hosts' } })
    expect(parseSize('252 hosts', 'aws', 'rfc3021')).toMatchObject({ ok: true, value: { prefix: 23 } })
    expect(parseSize('/29', 'aws', 'rfc3021').ok).toBe(false)
    expect(parseSize('/33', 'standard', 'rfc3021').ok).toBe(false)
    expect(parseSize('', 'standard', 'rfc3021').ok).toBe(false)
  })
  it('randomized allocation never overlaps and always conserves address space', () => {
    let seed = 5
    const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    for (let round = 0; round < 100; round++) {
      const n = 1 + Math.floor(next() * 14)
      const rr = reqs(Array.from({ length: n }, (_, i) => [`n${i}`, `/${18 + Math.floor(next() * 11)}`, '', '']))
      for (const strategy of ['first-fit', 'best-fit'] as const) {
        const d = design('10.0.0.0/16')
        const plan = planAllocation(d, rr, strategy)
        const out = applyPlan(d, plan.items)
        const ev = evaluate(out)
        expect(ev.issues.filter((i) => i.severity === 'error')).toEqual([])
        expect(ev.summary.allocatedAddresses + ev.summary.freeAddresses).toBe(65536)
        // a requirement is only reported as failed when no free block could hold it
        for (const item of plan.items.filter((i) => i.status === 'failed')) {
          expect(ev.free.some((f) => f.prefix <= item.prefix!)).toBe(false)
        }
      }
    }
  })
  it('allocating a free range removes it from the free list (free-range allocation)', () => {
    const d = design('10.0.0.0/16', ['10.0.0.0/24'])
    const ev = evaluate(d)
    const target = ev.free.find((f) => f.text === '10.0.4.0/22')!
    const d2 = must(addAllocation(d, target.text, { name: 'Taken' }))
    const ev2 = evaluate(d2)
    expect(ev2.free.some((f) => f.text === '10.0.4.0/22')).toBe(false)
    expect(ev2.summary.freeAddresses).toBe(ev.summary.freeAddresses - 1024)
  })
})

describe('analysis', () => {
  it('derives recommendations and distributions from data only', () => {
    const d = design('10.0.0.0/16', ['10.0.0.0/24', '10.0.1.0/24', '10.0.4.0/22'], 'aws')
    d.allocations[0].purpose = 'Public'
    d.allocations[1].purpose = 'Public'
    d.allocations[1].az = 'AZ-B'
    const ev = evaluate(d)
    const text = recommendations(ev).map((r) => r.text).join('\n')
    expect(text).toContain('10.0.128.0/17')
    expect(text).toMatch(/250 additional \/24 subnets/)
    expect(byPurpose(ev).find((x) => x.label === 'Public')).toMatchObject({ count: 2, addresses: 512 })
    expect(byAz(ev).map((x) => x.label).sort()).toEqual(['AZ-A', 'AZ-B'])
    const bad = evaluate(design('10.0.0.0/24', ['10.0.0.0/25', '10.0.0.0/26']))
    expect(recommendations(bad)[0].text).toMatch(/1 overlap/)
  })
})

describe('custom names', () => {
  it('splitting keeps the generated -1/-2 naming and does not copy the custom name to the children', () => {
    let d = design('10.0.0.0/16', ['10.0.0.0/24'], 'aws')
    d.allocations[0] = { ...d.allocations[0], name: 'subnet-1', customName: 'dev-web-01' }
    const r = splitBlock(d, c('10.0.0.0/24'), 25)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.design.allocations.map((a) => [a.name, a.customName])).toEqual([['subnet-1-1', ''], ['subnet-1-2', '']])
  })
  it('flags a custom name used twice (case-insensitive) but not an unset one', () => {
    const d = design('10.0.0.0/16', ['10.0.0.0/24', '10.0.1.0/24', '10.0.2.0/24'], 'aws')
    d.allocations[0].customName = 'Dev-Web'
    d.allocations[1].customName = 'dev-web'
    const ev = evaluate(d)
    expect(ev.issues.filter((i) => i.message.includes('Custom name'))).toHaveLength(1)
  })
})
