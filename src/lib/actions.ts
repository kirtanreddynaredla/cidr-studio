import { ArrowDownToLine, Combine, Copy, Crosshair, PlusSquare, Scissors, SplitSquareHorizontal, Trash2, type LucideIcon } from 'lucide-react'
import { type Cidr, cidrToString, overlaps, parseCidr } from '@/engine/cidr'
import { addAllocation, deleteAllocations, mergeOption, parsedAllocations } from '@/engine/ops'
import { AWS_MAX_PREFIX } from '@/engine/rules'
import { copyText } from '@/lib/format'
import { type Selection, useStore } from '@/store/store'

export interface Action {
  id: string
  label: string
  icon: LucideIcon
  run: () => void
  disabled?: string
  danger?: boolean
  group: 'edit' | 'split' | 'other'
}

export type BlockKind = 'allocation' | 'free' | 'divided'

export function blockKind(cidr: Cidr, allocCidrs: readonly Cidr[]): BlockKind {
  if (allocCidrs.some((a) => a.start === cidr.start && a.prefix === cidr.prefix)) return 'allocation'
  return allocCidrs.some((a) => overlaps(a, cidr)) ? 'divided' : 'free'
}

export function actionsFor(target: Selection): Action[] {
  const st = useStore.getState()
  const design = st.designs[st.mode]
  const maxPrefix = design.mode === 'aws' ? AWS_MAX_PREFIX : 32
  if (!target) return []
  let cidr: Cidr | null = null
  let allocId: string | null = null
  if (target.type === 'alloc') {
    const a = design.allocations.find((x) => x.id === target.id)
    if (!a) return []
    const r = parseCidr(a.cidr)
    if (r.ok) cidr = r.value
    allocId = a.id
  } else {
    const r = parseCidr(target.cidr)
    if (!r.ok) return []
    cidr = r.value
  }
  const out: Action[] = []
  const copy: Action = {
    id: 'copy',
    label: 'Copy CIDR',
    icon: Copy,
    group: 'other',
    run: () => void copyText(allocId ? (design.allocations.find((x) => x.id === allocId)?.cidr ?? '') : (target as { cidr: string }).cidr).then(() => st.notify('info', 'CIDR copied')),
  }
  if (!cidr) return [copy]
  const c = cidr
  const kind = blockKind(c, parsedAllocations(design).map((a) => a.cidr))

  if (kind === 'free') {
    out.push({
      id: 'allocate',
      label: 'Allocate this range',
      icon: PlusSquare,
      group: 'edit',
      disabled: design.mode === 'aws' && c.prefix < 16 ? 'AWS subnets cannot be larger than /16; split or allocate a smaller block' : undefined,
      run: () => st.apply(addAllocation(design, cidrToString(c)), `Allocated ${cidrToString(c)}`),
    })
    out.push({
      id: 'allocate-sub',
      label: 'Allocate a smaller subnet here…',
      icon: ArrowDownToLine,
      group: 'edit',
      disabled: c.prefix >= maxPrefix ? 'Block is already the smallest allowed size' : undefined,
      run: () => st.openDialog({ type: 'allocate', cidr: cidrToString(c) }),
    })
  }
  if (kind === 'divided') {
    out.push({
      id: 'join',
      label: 'Join all subnets into one',
      icon: Combine,
      group: 'edit',
      run: () =>
        st.openDialog({
          type: 'confirm',
          title: `Join ${cidrToString(c)}?`,
          body: `All allocations inside ${cidrToString(c)} will be replaced by a single subnet (metadata of the first is kept).`,
          confirmLabel: 'Join',
          onConfirm: () => st.join(c),
        }),
    })
  }
  if (kind === 'allocation' || kind === 'free') {
    for (const bits of [1, 2, 3]) {
      const p = c.prefix + bits
      out.push({
        id: `split-${bits}`,
        label: `Split into ${2 ** bits} (/${p})`,
        icon: SplitSquareHorizontal,
        group: 'split',
        disabled: p > maxPrefix ? (design.mode === 'aws' ? `AWS subnets can't be smaller than /${AWS_MAX_PREFIX}` : 'Prefix would exceed /32') : undefined,
        run: () => st.split(c, p),
      })
    }
    out.push({
      id: 'split-custom',
      label: 'Split to custom prefix…',
      icon: Scissors,
      group: 'split',
      disabled: c.prefix >= maxPrefix ? 'Cannot split further' : undefined,
      run: () => st.openDialog({ type: 'split-custom', cidr: cidrToString(c) }),
    })
  }
  if (kind === 'allocation') {
    const m = mergeOption(design, c)
    out.push({
      id: 'merge',
      label: m ? `Merge with sibling → ${cidrToString(m.target)}` : 'Merge with sibling',
      icon: Combine,
      group: 'edit',
      disabled: !m
        ? 'No sibling inside the parent network'
        : m.siblingState === 'divided'
          ? 'Sibling is split into smaller subnets; join it first'
          : undefined,
      run: () => {
        if (!m) return
        st.openDialog({
          type: 'confirm',
          title: `Merge into ${cidrToString(m.target)}?`,
          body:
            m.siblingState === 'free'
              ? `The unallocated sibling ${cidrToString(m.sibling)} will be absorbed into this subnet.`
              : `${cidrToString(c)} and ${cidrToString(m.sibling)} will become one subnet. Metadata of the lower block is kept.`,
          confirmLabel: 'Merge',
          onConfirm: () => st.join(m.target),
        })
      },
    })
  }
  out.push({ id: 'focus', label: 'Focus map here', icon: Crosshair, group: 'other', run: () => { st.setFocus(cidrToString(c)); st.setView('map') } })
  out.push(copy)
  if (allocId) {
    const id = allocId
    out.push({
      id: 'delete',
      label: 'Delete allocation…',
      icon: Trash2,
      group: 'edit',
      danger: true,
      run: () =>
        st.openDialog({
          type: 'confirm',
          title: 'Delete allocation?',
          body: `${design.allocations.find((a) => a.id === id)?.name || cidrToString(c)} (${cidrToString(c)}) will be removed and its address space becomes free. You can undo this.`,
          confirmLabel: 'Delete',
          destructive: true,
          onConfirm: () => st.apply(deleteAllocations(design, [id]), 'Allocation deleted'),
        }),
    })
  }
  return out
}
