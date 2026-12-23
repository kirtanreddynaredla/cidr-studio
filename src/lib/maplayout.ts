/** Pure geometry for the proportional map (interval-based: one element per CIDR node, never per address). */
import { type Cidr, cidrEnd, cidrSize } from '@/engine/cidr'
import type { TreeNode } from '@/engine/tree'

export interface MapNode {
  node: TreeNode
  depth: number
  /** Fraction of the root range where this node starts (0–1) and its width fraction. */
  x0: number
  w: number
  /** A divided node drawn as a single collapsed block. */
  collapsed: boolean
  /** Number of descendant leaves hidden when collapsed. */
  hidden: number
}

export interface MapLayout {
  nodes: MapNode[]
  maxDepth: number
}

function countLeaves(n: TreeNode): number {
  return n.children.length ? n.children.reduce((s, c) => s + countLeaves(c), 0) : 1
}

/**
 * Lay out a tree for an icicle chart. `x0` and `w` are exact ratios of address counts, so a /24 is always twice
 * as wide as a /25. Nodes at `levelLimit` (depth below the root) and nodes in `collapsed` are drawn as one block.
 * Sub-trees narrower than `minPx` on screen (given the full drawing width `pxWidth`) are also folded into one block
 * so that a heavily split network never produces thousands of sub-pixel elements; zooming in unfolds them.
 */
export function layoutTree(root: TreeNode, collapsed: ReadonlySet<string>, levelLimit: number, pxWidth = Infinity, minPx = 0): MapLayout {
  const total = cidrSize(root.cidr)
  const nodes: MapNode[] = []
  let maxDepth = 0
  const walk = (n: TreeNode, depth: number) => {
    const tooNarrow = depth > 0 && (cidrSize(n.cidr) / total) * pxWidth < minPx
    const isCollapsed = n.children.length > 0 && (collapsed.has(n.key) || depth >= levelLimit || tooNarrow)
    nodes.push({
      node: n,
      depth,
      x0: (n.cidr.start - root.cidr.start) / total,
      w: cidrSize(n.cidr) / total,
      collapsed: isCollapsed,
      hidden: isCollapsed ? countLeaves(n) : 0,
    })
    maxDepth = Math.max(maxDepth, depth)
    if (!isCollapsed) for (const c of n.children) walk(c, depth + 1)
  }
  walk(root, 0)
  return { nodes, maxDepth }
}

/** Where `inner` sits inside `outer`, as fractions (for the position bar). */
export function positionIn(outer: Cidr, inner: Cidr): { x: number; w: number } {
  const total = cidrSize(outer)
  return { x: (inner.start - outer.start) / total, w: (cidrEnd(inner) - inner.start + 1) / total }
}
