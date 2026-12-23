import { type Cidr, cidrEquals, cidrToString, contains, halves } from './cidr'

export type TreeKind = 'allocation' | 'free' | 'divided'

export interface TreeNode {
  cidr: Cidr
  key: string
  kind: TreeKind
  allocId?: string
  children: TreeNode[]
  depth: number
}

/**
 * Derive the binary hierarchy of a parent from its allocations.
 *  - a node equal to an allocation is an allocation leaf
 *  - a node with allocations strictly inside is "divided" into its two halves
 *  - a node with nothing inside is a free leaf (a maximal free CIDR, exactly as the free-range engine reports)
 * The tree is a view derived from the allocation list, so it can never disagree with the table.
 */
export function buildTree(parent: Cidr, allocs: readonly { id: string; cidr: Cidr }[]): TreeNode {
  const inside = allocs.filter((a) => contains(parent, a.cidr))
  const build = (cidr: Cidr, list: typeof inside, depth: number): TreeNode => {
    const key = cidrToString(cidr)
    if (list.length === 0) return { cidr, key, kind: 'free', children: [], depth }
    const exact = list.find((a) => cidrEquals(a.cidr, cidr))
    if (exact) return { cidr, key, kind: 'allocation', allocId: exact.id, children: [], depth }
    const hv = halves(cidr)
    if (!hv) return { cidr, key, kind: 'free', children: [], depth }
    const [lo, hi] = hv
    const loList = list.filter((a) => contains(lo, a.cidr))
    const hiList = list.filter((a) => contains(hi, a.cidr))
    return { cidr, key, kind: 'divided', children: [build(lo, loList, depth + 1), build(hi, hiList, depth + 1)], depth }
  }
  return build(parent, inside, 0)
}

export function walkTree(node: TreeNode, fn: (n: TreeNode) => void): void {
  fn(node)
  for (const c of node.children) walkTree(c, fn)
}

export function findNode(node: TreeNode, cidr: Cidr): TreeNode | null {
  if (cidrEquals(node.cidr, cidr)) return node
  for (const c of node.children) {
    if (contains(c.cidr, cidr)) return findNode(c, cidr)
  }
  return null
}
