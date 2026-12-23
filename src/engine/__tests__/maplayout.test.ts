import { describe, expect, it } from 'vitest'
import { layoutTree, positionIn } from '../../lib/maplayout'
import { evaluate } from '../evaluate'
import { buildTree } from '../tree'
import { splitBlock } from '../ops'
import { c, design } from './helpers'

const tree = (parent: string, allocs: string[]) => {
  const ev = evaluate(design(parent, allocs))
  return buildTree(c(parent), ev.allocations.map((a) => ({ id: a.alloc.id, cidr: a.cidr! })))
}

describe('map geometry', () => {
  it('widths are exact address-space proportions: /24 = 2 × /25, /23 = 2 × /24', () => {
    const t = tree('10.0.0.0/22', ['10.0.0.0/23', '10.0.2.0/24', '10.0.3.0/25', '10.0.3.128/25'])
    const { nodes } = layoutTree(t, new Set(), 99)
    const w = Object.fromEntries(nodes.filter((n) => n.node.kind === 'allocation').map((n) => [n.node.key, n.w]))
    expect(w['10.0.0.0/23']).toBe(2 * w['10.0.2.0/24'])
    expect(w['10.0.2.0/24']).toBe(2 * w['10.0.3.0/25'])
    expect(w['10.0.3.0/25']).toBe(w['10.0.3.128/25'])
    // leaves tile the root exactly
    const leaves = nodes.filter((n) => !n.node.children.length).sort((a, b) => a.x0 - b.x0)
    expect(leaves.reduce((s, n) => s + n.w, 0)).toBe(1)
    leaves.slice(1).forEach((n, i) => expect(n.x0).toBe(leaves[i].x0 + leaves[i].w))
  })
  it('collapsing and level limits hide descendants but keep the block', () => {
    const t = tree('10.0.0.0/24', ['10.0.0.0/26', '10.0.0.64/26', '10.0.0.128/26'])
    const all = layoutTree(t, new Set(), 99)
    expect(all.nodes.length).toBeGreaterThan(5)
    const col = layoutTree(t, new Set(['10.0.0.0/24']), 99)
    expect(col.nodes).toHaveLength(1)
    expect(col.nodes[0]).toMatchObject({ collapsed: true, hidden: 4 })
    const lim = layoutTree(t, new Set(), 1)
    expect(lim.maxDepth).toBe(1)
    expect(lim.nodes.filter((n) => n.collapsed)).toHaveLength(2) // both divided /25s at depth 1
  })
  it('folds sub-pixel sub-trees but keeps exact proportions; zooming unfolds them', () => {
    const d = design('10.0.0.0/16')
    const split = splitBlock(d, c('10.0.0.0/16'), 28)
    if (!split.ok) throw new Error(split.error)
    const ev = evaluate(split.design)
    const t = buildTree(c('10.0.0.0/16'), ev.allocations.map((a) => ({ id: a.alloc.id, cidr: a.cidr! })))
    const fit = layoutTree(t, new Set(), 99, 1000, 4)
    expect(fit.nodes.length).toBeLessThan(1200) // not 8,191
    const leaves = fit.nodes.filter((n) => !n.node.children.length || n.collapsed).sort((a, b) => a.x0 - b.x0)
    expect(leaves.reduce((s, n) => s + n.w, 0)).toBeCloseTo(1, 12)
    expect(fit.nodes.some((n) => n.collapsed && n.hidden > 1)).toBe(true)
    const zoomed = layoutTree(t, new Set(), 99, 1000 * 64, 4)
    expect(zoomed.nodes.length).toBeGreaterThan(fit.nodes.length)
  })
  it('position of a block inside its parent', () => {
    expect(positionIn(c('10.0.0.0/16'), c('10.0.128.0/17'))).toEqual({ x: 0.5, w: 0.5 })
    expect(positionIn(c('10.0.0.0/24'), c('10.0.0.192/26'))).toEqual({ x: 0.75, w: 0.25 })
  })
  it('a huge parent yields few nodes (interval based)', () => {
    const t = tree('10.0.0.0/8', ['10.0.0.0/24', '10.200.7.0/28'])
    const { nodes } = layoutTree(t, new Set(), 99)
    expect(nodes.length).toBeLessThan(120)
  })
})
