import { ChevronDown, ChevronRight, CircleDashed, Network } from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { useVirtual } from '@/lib/useVirtual'
import { Mono } from '@/components/common'
import { cn } from '@/lib/utils'
import { cidrSize } from '@/engine/cidr'
import { hostCapacity } from '@/engine/rules'
import { buildTree, type TreeNode } from '@/engine/tree'
import { allocColor } from '@/lib/colors'
import { fmtInt } from '@/lib/format'
import { useStore } from '@/store/store'

export function TreeView({ compact = false }: { compact?: boolean }) {
  const ev = useStore((s) => s.evaluation)
  const selection = useStore((s) => s.selection)
  const collapsedList = useStore((s) => s.collapsed)
  const search = useStore((s) => s.search).trim().toLowerCase()
  const { select, toggleCollapsed, openMenu } = useStore.getState()
  const collapsed = useMemo(() => new Set(collapsedList), [collapsedList])
  const byId = useMemo(() => new Map(ev.allocations.map((a) => [a.alloc.id, a])), [ev])
  const design = ev.design

  const roots = useMemo(
    () =>
      ev.parents.flatMap((p) =>
        p.cidr
          ? [{ p, tree: buildTree(p.cidr, ev.allocations.filter((a) => a.cidr && a.parentIndex === p.index).map((a) => ({ id: a.alloc.id, cidr: a.cidr! }))) }]
          : [],
      ),
    [ev],
  )

  const hit = (n: TreeNode): boolean => {
    if (!search) return true
    if (n.kind === 'allocation') {
      const a = byId.get(n.allocId!)
      return !!a && `${a.alloc.name} ${a.alloc.customName} ${a.alloc.cidr} ${a.alloc.purpose} ${a.alloc.az} ${a.alloc.owner} ${a.alloc.tags.join(' ')}`.toLowerCase().includes(search)
    }
    if (n.kind === 'free') return n.key.includes(search)
    return n.children.some(hit)
  }

  // Flatten the visible part of every tree (respecting collapse + search) so rows can be windowed.
  const flat = useMemo(() => {
    const out: ({ kind: 'heading'; text: string; key: string } | { kind: 'node'; n: TreeNode })[] = []
    const walk = (n: TreeNode) => {
      if (!hit(n)) return
      out.push({ kind: 'node', n })
      if (n.kind === 'divided' && (!!search || !collapsed.has(n.key))) n.children.forEach(walk)
    }
    for (const { p, tree } of roots) {
      if (roots.length > 1) out.push({ kind: 'heading', text: p.index === 0 ? 'Primary' : `Secondary #${p.index}`, key: `h${p.index}` })
      walk(tree)
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roots, collapsed, search, byId])

  const ROW = compact ? 28 : 30
  const v = useVirtual(flat.length, ROW)
  const selKey = selection?.type === 'block' ? selection.cidr : selection?.type === 'alloc' ? byId.get(selection.id)?.alloc.cidr : undefined
  const selIndex = useMemo(() => flat.findIndex((f) => f.kind === 'node' && (selection?.type === 'alloc' ? f.n.allocId === selection.id : f.n.key === selKey)), [flat, selection, selKey])
  useEffect(() => { if (selIndex >= 0) v.scrollToIndex(selIndex) }, [selIndex]) // eslint-disable-line react-hooks/exhaustive-deps

  const row = (n: TreeNode): React.ReactNode => {
    const isSel = (selection?.type === 'block' && selection.cidr === n.key) || (selection?.type === 'alloc' && selection.id === n.allocId)
    const a = n.allocId ? byId.get(n.allocId) : undefined
    const isOpen = n.kind === 'divided' && (!!search || !collapsed.has(n.key))
    const target = n.kind === 'allocation' ? ({ type: 'alloc', id: n.allocId! } as const) : ({ type: 'block', cidr: n.key } as const)
    const cap = a?.cidr ? hostCapacity(a.cidr, design.mode, design.hostSemantics) : 0
    return (
      <div
        key={n.key}
        role="treeitem"
        aria-selected={isSel}
        aria-level={n.depth + 1}
        aria-expanded={n.kind === 'divided' ? isOpen : undefined}
        tabIndex={0}
        data-testid={`${compact ? 'outline' : 'tree'}-${n.key}`}
        onClick={() => select(target)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(target) }
          if (e.key === 'ArrowRight' && n.kind === 'divided' && !isOpen) toggleCollapsed(n.key)
          if (e.key === 'ArrowLeft' && n.kind === 'divided' && isOpen) toggleCollapsed(n.key)
        }}
        onContextMenu={(e) => { e.preventDefault(); select(target); openMenu(e.clientX, e.clientY, target) }}
        style={{ paddingLeft: 6 + Math.min(n.depth, 14) * (compact ? 10 : 14), height: ROW }}
        className={cn('flex cursor-pointer items-center gap-1.5 rounded-md pr-2 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring', isSel && 'bg-accent ring-1 ring-amber-500/60')}
      >
        {n.kind === 'divided' ? (
          <button type="button" aria-label={isOpen ? `Collapse ${n.key}` : `Expand ${n.key}`} className="grid size-4 place-items-center rounded hover:bg-background" onClick={(e) => { e.stopPropagation(); toggleCollapsed(n.key) }}>
            {isOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </button>
        ) : (
          <span className="size-4" />
        )}
        {n.kind === 'allocation' ? (
          <span className="size-2.5 shrink-0 rounded-sm" style={{ background: a?.status === 'ok' ? allocColor(a.alloc) : 'var(--destructive)' }} />
        ) : n.kind === 'free' ? (
          <CircleDashed className="size-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <Network className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <Mono className={cn('shrink-0', n.kind === 'free' && 'text-muted-foreground')}>{n.key}</Mono>
        {n.kind === 'allocation' ? <span className="truncate font-medium">{a?.alloc.customName.trim() ? <>{a.alloc.customName}<span className="ml-1.5 font-normal text-muted-foreground">{a.alloc.name}</span></> : a?.alloc.name}</span> : n.kind === 'free' ? <span className="text-xs text-muted-foreground">free</span> : null}
        {!compact ? (
          <span className="ml-auto flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
            {a?.alloc.purpose ? <span className="hidden sm:inline">{a.alloc.purpose}</span> : null}
            {a?.alloc.az ? <span className="hidden md:inline">{a.alloc.az}</span> : null}
            <span className="tabular-nums">{fmtInt(cidrSize(n.cidr))}{n.kind === 'allocation' ? ` · ${fmtInt(cap)} hosts` : ''}</span>
          </span>
        ) : null}
      </div>
    )
  }

  if (roots.length === 0) return <div className="p-4 text-sm text-muted-foreground">Enter a valid parent CIDR to build the hierarchy.</div>
  return (
    <div ref={v.ref} onScroll={v.onScroll} className="h-full overflow-auto p-2" role="tree" aria-label="Network hierarchy" data-testid={compact ? 'outline-view' : 'tree-view'}>
      <div style={{ paddingTop: v.padTop, paddingBottom: v.padBottom }}>
        {flat.slice(v.start, v.end).map((f) => (f.kind === 'heading' ? <div key={f.key} className="px-2 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground" style={{ height: ROW }}>{f.text}</div> : row(f.n)))}
      </div>
    </div>
  )
}
