/**
 * Pure design mutations. Each returns the new design or an error message and never
 * produces an overlapping, misaligned or out-of-parent allocation.
 */
import {
  type Cidr,
  cidrEquals,
  cidrToString,
  compareCidr,
  contains,
  MAX_SPLIT_CHILDREN,
  overlaps,
  parentOf,
  parseCidr,
  siblingOf,
  splitCidr,
  splitCount,
} from './cidr'
import { type Allocation, blankAllocation, type Design, newId } from './model'
import { AWS_MAX_PREFIX, AWS_MIN_PREFIX } from './rules'
import { formatIPv4 } from './ipv4'

export type OpResult = { ok: true; design: Design; created?: string[] } | { ok: false; error: string }

const fail = (error: string): OpResult => ({ ok: false, error })

export function parentCidrs(design: Design): Cidr[] {
  const out: Cidr[] = []
  for (const t of design.parents) {
    const r = parseCidr(t)
    if (r.ok) out.push(r.value)
  }
  return out
}

/** Valid allocations as parsed CIDRs. */
export function parsedAllocations(design: Design): { alloc: Allocation; cidr: Cidr }[] {
  const out: { alloc: Allocation; cidr: Cidr }[] = []
  for (const a of design.allocations) {
    const r = parseCidr(a.cidr)
    if (r.ok) out.push({ alloc: a, cidr: r.value })
  }
  return out
}

const formatName = (design: Design, cidr: Cidr, n: number) =>
  design.namingPattern.replaceAll('{n}', String(n)).replaceAll('{cidr}', cidrToString(cidr)).replaceAll('{prefix}', `/${cidr.prefix}`)

/** Running sequence for a batch of generated names, so a batch of n names costs O(n) rather than O(n²). */
export interface NameSequence {
  used: Set<string>
  next: number
}

export function nameSequence(design: Design): NameSequence {
  return { used: new Set(design.allocations.map((a) => a.name.toLowerCase())), next: design.allocations.length + 1 }
}

/** Generate a unique name from the naming pattern. Pass a shared sequence when generating many names in a row. */
export function generateName(design: Design, cidr: Cidr, seq: NameSequence = nameSequence(design)): string {
  for (let guard = 0; guard < 1_000_000; guard++) {
    const name = formatName(design, cidr, seq.next++)
    if (!seq.used.has(name.toLowerCase())) {
      seq.used.add(name.toLowerCase())
      return name
    }
  }
  return `Subnet-${newId()}`
}

function modeLimit(design: Design, prefix: number): string | null {
  if (design.mode === 'aws' && (prefix < AWS_MIN_PREFIX || prefix > AWS_MAX_PREFIX)) {
    return `AWS subnets must be between /${AWS_MIN_PREFIX} and /${AWS_MAX_PREFIX}; /${prefix} is not allowed`
  }
  return null
}

/** Check that a block can be allocated: inside a parent, aligned, not overlapping anything (except `ignoreIds`). */
export function checkPlaceable(design: Design, cidr: Cidr, ignoreIds: ReadonlySet<string> = new Set()): string | null {
  const lim = modeLimit(design, cidr.prefix)
  if (lim) return lim
  if (!parentCidrs(design).some((p) => contains(p, cidr))) {
    return design.mode === 'aws'
      ? `${cidrToString(cidr)} must be contained within one associated VPC CIDR block`
      : `${cidrToString(cidr)} is outside the parent network`
  }
  const clash = parsedAllocations(design).find((a) => !ignoreIds.has(a.alloc.id) && overlaps(a.cidr, cidr))
  if (clash) return `${cidrToString(cidr)} overlaps ${clash.alloc.name || clash.alloc.cidr} (${cidrToString(clash.cidr)})`
  return null
}

export function addAllocation(design: Design, cidrText: string, partial: Partial<Allocation> = {}): OpResult {
  const parsed = parseCidr(cidrText)
  if (!parsed.ok) return fail(parsed.error)
  const problem = checkPlaceable(design, parsed.value)
  if (problem) return fail(problem)
  const alloc = blankAllocation({
    ...partial,
    cidr: cidrToString(parsed.value),
    name: partial.name?.trim() || generateName(design, parsed.value),
  })
  return { ok: true, design: { ...design, allocations: [...design.allocations, alloc] }, created: [alloc.id] }
}

export function updateAllocation(design: Design, id: string, patch: Partial<Allocation>): OpResult {
  const existing = design.allocations.find((a) => a.id === id)
  if (!existing) return fail('Allocation not found')
  let next: Allocation = { ...existing, ...patch, id }
  if (patch.cidr !== undefined && patch.cidr !== existing.cidr) {
    const parsed = parseCidr(patch.cidr)
    if (!parsed.ok) return fail(parsed.error)
    const problem = checkPlaceable(design, parsed.value, new Set([id]))
    if (problem) return fail(problem)
    next = { ...next, cidr: cidrToString(parsed.value) }
  }
  return { ok: true, design: { ...design, allocations: design.allocations.map((a) => (a.id === id ? next : a)) } }
}

export function deleteAllocations(design: Design, ids: readonly string[]): OpResult {
  const set = new Set(ids)
  if (!design.allocations.some((a) => set.has(a.id))) return fail('Nothing to delete')
  return { ok: true, design: { ...design, allocations: design.allocations.filter((a) => !set.has(a.id)) } }
}

/**
 * Split a block into equal `newPrefix` subnets. The block may be an existing allocation (it is replaced and its
 * metadata inherited) or entirely unallocated space (new allocations are created). A block that already contains
 * allocations must be split at its leaves.
 */
export function splitBlock(design: Design, block: Cidr, newPrefix: number): OpResult {
  if (!Number.isInteger(newPrefix) || newPrefix <= block.prefix || newPrefix > 32) {
    return fail(`Choose a prefix longer than /${block.prefix} (up to /32)`)
  }
  const n = splitCount(block, newPrefix)
  if (n > MAX_SPLIT_CHILDREN) {
    return fail(`Splitting ${cidrToString(block)} into /${newPrefix} would create ${n.toLocaleString('en-US')} subnets (limit ${MAX_SPLIT_CHILDREN.toLocaleString('en-US')}). Choose a shorter prefix.`)
  }
  const lim = modeLimit(design, newPrefix)
  if (lim) return fail(lim)
  if (!parentCidrs(design).some((p) => contains(p, block))) return fail(`${cidrToString(block)} is outside the parent network`)

  const inside = parsedAllocations(design).filter((a) => overlaps(a.cidr, block))
  const exact = inside.find((a) => cidrEquals(a.cidr, block))
  if (inside.length > 0 && !exact) {
    return fail(`${cidrToString(block)} already contains allocations. Split one of its subnets, or join them first.`)
  }
  const children = splitCidr(block, newPrefix)
  const base = exact?.alloc
  const seq = nameSequence(design)
  const created: Allocation[] = children.map((c, i) => {
    const name = base?.name ? `${base.name}-${i + 1}` : generateName(design, c, seq)
    return blankAllocation({
      ...(base ? { ...base, id: undefined } : {}),
      id: newId(),
      cidr: cidrToString(c),
      name,
      customName: '',
      hostsInUse: null,
    })
  })
  const kept = design.allocations.filter((a) => a.id !== base?.id)
  return { ok: true, design: { ...design, allocations: [...kept, ...created] }, created: created.map((a) => a.id) }
}

export type MergeState = 'free' | 'allocation' | 'divided'

export interface MergeOption {
  /** The block the merge would produce (the parent of the selected block). */
  target: Cidr
  sibling: Cidr
  siblingState: MergeState
}

/** Describe whether `block` can be merged with its sibling into their parent, staying inside the parent network. */
export function mergeOption(design: Design, block: Cidr): MergeOption | null {
  const target = parentOf(block)
  const sibling = siblingOf(block)
  if (!target || !sibling) return null
  if (!parentCidrs(design).some((p) => contains(p, target))) return null
  const inSibling = parsedAllocations(design).filter((a) => overlaps(a.cidr, sibling))
  const siblingState: MergeState = inSibling.length === 0 ? 'free' : inSibling.length === 1 && cidrEquals(inSibling[0].cidr, sibling) ? 'allocation' : 'divided'
  return { target, sibling, siblingState }
}

/** Replace every allocation inside `target` with a single allocation covering it. */
export function joinInto(design: Design, target: Cidr): OpResult {
  if (!parentCidrs(design).some((p) => contains(p, target))) return fail('Cannot join beyond the parent network boundary')
  const lim = modeLimit(design, target.prefix)
  if (lim) return fail(lim)
  const inside = parsedAllocations(design)
    .filter((a) => overlaps(a.cidr, target))
    .sort((a, b) => compareCidr(a.cidr, b.cidr))
  if (inside.some((a) => !contains(target, a.cidr))) return fail('An allocation straddles the join boundary')
  if (inside.length === 0) return fail('There are no allocations to join')
  const first = inside[0].alloc
  const ids = new Set(inside.map((a) => a.alloc.id))
  const merged = blankAllocation({ ...first, id: newId(), cidr: cidrToString(target), hostsInUse: null })
  return {
    ok: true,
    design: { ...design, allocations: [...design.allocations.filter((a) => !ids.has(a.id)), merged] },
    created: [merged.id],
  }
}

export function setParents(design: Design, parents: string[]): Design {
  return { ...design, parents }
}

/** Describe an address as `a.b.c.d` for messages. */
export const ip = formatIPv4
