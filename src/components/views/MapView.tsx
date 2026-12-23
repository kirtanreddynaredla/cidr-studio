import { ChevronDown, ChevronRight, Crosshair, Layers, Minus, Plus, Maximize2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Tip } from '@/components/common'
import { Button } from '@/components/ui/button'
import { type Cidr, cidrToString, contains, parseCidr } from '@/engine/cidr'
import type { Evaluation } from '@/engine/evaluate'
import { buildTree, type TreeNode } from '@/engine/tree'
import { allocColor } from '@/lib/colors'
import { fmtInt } from '@/lib/format'
import { layoutTree, type MapNode } from '@/lib/maplayout'
import { useStore } from '@/store/store'

const ROW_H = 30
const HEAD_H = 26
const PAD_L = 46
const PAD_R = 14
/** Sub-trees narrower than this many pixels are folded into a single block. */
const MIN_BLOCK_PX = 4

interface Section {
  key: string
  root: Cidr
  tree: TreeNode
  parentIndex: number
  conflicts: Evaluation['allocations']
}

export function MapView() {
  const ev = useStore((s) => s.evaluation)
  const selection = useStore((s) => s.selection)
  const collapsedList = useStore((s) => s.collapsed)
  const focus = useStore((s) => s.focus)
  const zoom = useStore((s) => s.zoom)
  const search = useStore((s) => s.search).trim().toLowerCase()
  const { select, openMenu, toggleCollapsed, setZoom, setFocus } = useStore.getState()
  const aws = ev.design.mode === 'aws'

  const wrapRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(900)
  const [scroll, setScroll] = useState({ left: 0 })
  const [levelLimit, setLevelLimit] = useState(99)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  const sections = useMemo<Section[]>(() => {
    const out: Section[] = []
    const focusCidr = focus ? parseCidr(focus) : null
    ev.parents.forEach((p) => {
      if (!p.cidr) return
      const valid = ev.allocations.filter((a) => a.cidr && a.parentIndex === p.index)
      const root = focusCidr?.ok && contains(p.cidr, focusCidr.value) ? focusCidr.value : focusCidr?.ok ? null : p.cidr
      if (!root) return
      const tree = buildTree(root, valid.map((a) => ({ id: a.alloc.id, cidr: a.cidr! })))
      const leafIds = new Set<string>()
      const walk = (n: TreeNode) => (n.children.length ? n.children.forEach(walk) : n.allocId && leafIds.add(n.allocId))
      walk(tree)
      const conflicts = valid.filter((a) => a.status === 'overlap' && !leafIds.has(a.alloc.id) && contains(root, a.cidr!))
      out.push({ key: p.text, root, tree, parentIndex: p.index, conflicts })
    })
    return out
  }, [ev, focus])

  const collapsed = useMemo(() => new Set(collapsedList), [collapsedList])
  const innerW = Math.max(width - PAD_L - PAD_R, 320) * zoom
  const svgW = innerW + PAD_L + PAD_R
  const allocById = useMemo(() => new Map(ev.allocations.map((a) => [a.alloc.id, a])), [ev])
  const selectedKey = selection?.type === 'block' ? selection.cidr : selection?.type === 'alloc' ? (allocById.get(selection.id)?.alloc.cidr ?? null) : null
  const selectedCidr = selectedKey ? parseCidr(selectedKey) : null

  const onScroll = useCallback(() => {
    const el = wrapRef.current
    if (el) setScroll({ left: el.scrollLeft })
  }, [])

  // Ctrl/Cmd + wheel zooms.
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const h = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return
      e.preventDefault()
      setZoom(useStore.getState().zoom * (e.deltaY < 0 ? 1.25 : 0.8))
    }
    el.addEventListener('wheel', h, { passive: false })
    return () => el.removeEventListener('wheel', h)
  }, [setZoom])

  let y = 0
  const parts: React.ReactNode[] = []
  const vx0 = scroll.left - 200
  const vx1 = scroll.left + width + 200

  for (const sec of sections) {
    const layout = layoutTree(sec.tree, collapsed, levelLimit, innerW, MIN_BLOCK_PX)
    const top = y
    const h = HEAD_H + (layout.maxDepth + 1) * ROW_H + (sec.conflicts.length ? ROW_H + 6 : 0) + 18
    parts.push(
      <g key={sec.key} transform={`translate(0 ${top})`}>
        <text x={PAD_L} y={16} className="fill-foreground text-[12px] font-semibold">
          {cidrToString(sec.root)}
          {focus ? ' (focused)' : ''}
        </text>
        <text x={svgW - PAD_R} y={16} textAnchor="end" className="fill-muted-foreground text-[11px]">
          {fmtInt(2 ** (32 - sec.root.prefix))} addresses
        </text>
        {Array.from({ length: layout.maxDepth + 1 }, (_, d) => (
          <text key={d} x={PAD_L - 8} y={HEAD_H + d * ROW_H + ROW_H / 2 + 4} textAnchor="end" className="fill-muted-foreground font-mono text-[10px]">
            /{sec.root.prefix + d}
          </text>
        ))}
        {layout.nodes.map((m) => {
          const x = PAD_L + m.x0 * innerW
          const w = m.w * innerW
          if (x + w < vx0 || x > vx1) return null
          return (
            <MapBlock
              key={m.node.key}
              m={m}
              x={x}
              y={HEAD_H + m.depth * ROW_H}
              w={w}
              alloc={m.node.allocId ? allocById.get(m.node.allocId) : undefined}
              selected={selectedKey === m.node.key}
              ancestor={!!selectedCidr?.ok && m.node.kind === 'divided' && contains(m.node.cidr, selectedCidr.value) && selectedKey !== m.node.key}
              dim={!!search && !matches(m, allocById, search)}
              aws={aws}
              onSelect={() => select(m.node.kind === 'allocation' ? { type: 'alloc', id: m.node.allocId! } : { type: 'block', cidr: m.node.key })}
              onMenu={(e) => {
                e.preventDefault()
                const t = m.node.kind === 'allocation' ? ({ type: 'alloc', id: m.node.allocId! } as const) : ({ type: 'block', cidr: m.node.key } as const)
                select(t)
                openMenu(e.clientX, e.clientY, t)
              }}
              onToggle={() => toggleCollapsed(m.node.key)}
            />
          )
        })}
        {sec.conflicts.length ? (
          <g transform={`translate(0 ${HEAD_H + (layout.maxDepth + 1) * ROW_H + 6})`}>
            <text x={PAD_L - 8} y={ROW_H / 2 + 4} textAnchor="end" className="fill-destructive text-[10px] font-semibold">
              ⚠
            </text>
            {sec.conflicts.map((a) => {
              const x = PAD_L + ((a.cidr!.start - sec.root.start) / 2 ** (32 - sec.root.prefix)) * innerW
              const w = Math.max((2 ** (32 - a.cidr!.prefix) / 2 ** (32 - sec.root.prefix)) * innerW, 2)
              return (
                <g key={a.alloc.id} role="button" tabIndex={0} aria-label={`Conflicting allocation ${a.alloc.cidr}`} onClick={() => select({ type: 'alloc', id: a.alloc.id })} onKeyDown={(e) => e.key === 'Enter' && select({ type: 'alloc', id: a.alloc.id })} className="cursor-pointer outline-none">
                  <title>{`${a.alloc.name || a.alloc.cidr} ${a.alloc.cidr}: overlaps another allocation`}</title>
                  <rect x={x} y={2} width={w} height={ROW_H - 6} fill="url(#hatch-bad)" className="stroke-destructive" strokeWidth={1.5} />
                </g>
              )
            })}
          </g>
        ) : null}
      </g>,
    )
    y += h
  }

  const none = sections.length === 0
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="map-view">
      <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-1.5 text-xs">
        <Tip label="Zoom out (Ctrl + scroll)"><Button size="icon-xs" variant="outline" aria-label="Zoom out" onClick={() => setZoom(zoom / 1.5)}><Minus /></Button></Tip>
        <span className="w-14 text-center tabular-nums" data-testid="zoom-level">{zoom < 10 ? zoom.toFixed(1) : Math.round(zoom)}×</span>
        <Tip label="Zoom in (Ctrl + scroll)"><Button size="icon-xs" variant="outline" aria-label="Zoom in" onClick={() => setZoom(zoom * 1.5)}><Plus /></Button></Tip>
        <Tip label="Fit to width"><Button size="icon-xs" variant="outline" aria-label="Fit to width" onClick={() => { setZoom(1); wrapRef.current?.scrollTo({ left: 0 }) }}><Maximize2 /></Button></Tip>
        <span className="mx-1 h-4 w-px bg-border" />
        <Layers className="size-3.5 text-muted-foreground" />
        <span className="text-muted-foreground">Levels</span>
        <Button size="icon-xs" variant="outline" aria-label="Show fewer levels" onClick={() => setLevelLimit((l) => Math.max(0, Math.min(l, 32) - 1))}><ChevronRight /></Button>
        <Button size="icon-xs" variant="outline" aria-label="Show more levels" onClick={() => setLevelLimit((l) => (l >= 32 ? 99 : l + 1))}><ChevronDown /></Button>
        <Button size="xs" variant="ghost" onClick={() => { setLevelLimit(99); useStore.getState().setCollapsed([]) }}>Expand all</Button>
        <span className="mx-1 h-4 w-px bg-border" />
        <Button size="xs" variant="outline" disabled={!selectedCidr?.ok} onClick={() => selectedCidr?.ok && setFocus(cidrToString(selectedCidr.value))}><Crosshair /> Focus selected</Button>
        {focus ? <Button size="xs" variant="outline" onClick={() => setFocus(null)}>Reset focus</Button> : null}
        <span className="ml-auto hidden text-muted-foreground lg:inline">Widths are true address-space proportions</span>
      </div>
      <div ref={wrapRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-auto" data-testid="map-scroll">
        {none ? (
          <div className="grid h-full place-items-center p-6 text-sm text-muted-foreground">Enter a valid parent CIDR to see the network map.</div>
        ) : (
          <svg width={svgW} height={Math.max(y, 60)} role="group" aria-label="Proportional network map" className="select-none" data-testid="map-svg">
            <defs>
              <pattern id="hatch-free" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <line x1="0" y1="0" x2="0" y2="8" className="stroke-muted-foreground/25" strokeWidth="2" />
              </pattern>
              <pattern id="hatch-bad" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="6" height="6" className="fill-destructive/15" />
                <line x1="0" y1="0" x2="0" y2="6" className="stroke-destructive" strokeWidth="2" />
              </pattern>
              <pattern id="hatch-collapsed" width="6" height="6" patternUnits="userSpaceOnUse">
                <circle cx="3" cy="3" r="1" className="fill-muted-foreground/40" />
              </pattern>
            </defs>
            {parts}
          </svg>
        )}
      </div>
      <Legend aws={aws} />
    </div>
  )
}

function matches(m: MapNode, byId: Map<string, Evaluation['allocations'][number]>, q: string): boolean {
  if (m.node.kind === 'divided') return true
  const a = m.node.allocId ? byId.get(m.node.allocId) : undefined
  const hay = a ? `${a.alloc.name} ${a.alloc.customName} ${a.alloc.cidr} ${a.alloc.purpose} ${a.alloc.az} ${a.alloc.tags.join(' ')}` : m.node.key
  return hay.toLowerCase().includes(q)
}

interface BlockProps {
  m: MapNode
  x: number
  y: number
  w: number
  alloc?: Evaluation['allocations'][number]
  selected: boolean
  ancestor: boolean
  dim: boolean
  aws: boolean
  onSelect: () => void
  onMenu: (e: React.MouseEvent) => void
  onToggle: () => void
}

function MapBlock({ m, x, y, w, alloc, selected, ancestor, dim, aws, onSelect, onMenu, onToggle }: BlockProps) {
  const { node } = m
  const h = ROW_H - 4
  const size = 2 ** (32 - node.cidr.prefix)
  const bad = alloc && alloc.status !== 'ok'
  const color = alloc ? allocColor(alloc.alloc) : ''
  const showText = w > 44
  const chars = Math.max(0, Math.floor((w - 10) / 6.4))
  const label = alloc ? `${alloc.alloc.customName.trim() || alloc.alloc.name || 'unnamed'} · ${node.key}` : node.key
  const text = label.length > chars ? (chars > 4 ? `${label.slice(0, chars - 1)}…` : '') : label
  const title =
    node.kind === 'allocation'
      ? `${alloc?.alloc.customName.trim() ? `${alloc.alloc.customName} (${alloc.alloc.name})` : alloc?.alloc.name || 'Unnamed'}\n${node.key}\n${fmtInt(size)} addresses${alloc?.alloc.purpose ? `\nPurpose: ${alloc.alloc.purpose}` : ''}${alloc?.alloc.az ? `\nAZ: ${alloc.alloc.az}` : ''}${bad ? `\n⚠ ${alloc?.issues[0]?.message ?? alloc?.status}` : ''}`
      : node.kind === 'free'
        ? `Unallocated ${node.key}\n${fmtInt(size)} addresses`
        : `${node.key}${m.collapsed ? `\n${m.hidden} blocks hidden (click chevron to expand)` : ''}`
  return (
    <g
      transform={`translate(${x} ${y + 2})`}
      role="button"
      tabIndex={0}
      aria-label={`${node.kind === 'allocation' ? 'Subnet' : node.kind === 'free' ? 'Free block' : 'Network'} ${label}`}
      aria-pressed={selected}
      data-testid={`block-${node.key}`}
      data-kind={node.kind}
      onClick={onSelect}
      onContextMenu={onMenu}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect()
        }
      }}
      opacity={dim ? 0.25 : 1}
      className="cursor-pointer outline-none [&:focus-visible>rect:last-of-type]:stroke-ring"
    >
      <title>{title}</title>
      {node.kind === 'allocation' ? (
        <>
          <rect width={Math.max(w - 1, 0.5)} height={h} rx={3} fill={bad ? 'url(#hatch-bad)' : color} fillOpacity={bad ? 1 : 0.88} className={bad ? 'stroke-destructive' : ''} strokeWidth={bad ? 1.5 : 0} />
          {aws && !bad && w > 26 ? (
            <>
              <rect width={3} height={h} rx={1.5} className="fill-black/45" />
              <rect x={Math.max(w - 4, 0)} width={3} height={h} rx={1.5} className="fill-black/45" />
            </>
          ) : null}
        </>
      ) : node.kind === 'free' ? (
        <rect width={Math.max(w - 1, 0.5)} height={h} rx={3} fill="url(#hatch-free)" className="stroke-border" strokeDasharray="3 2" />
      ) : (
        <rect width={Math.max(w - 1, 0.5)} height={h} rx={3} fill={m.collapsed ? 'url(#hatch-collapsed)' : 'none'} className={ancestor ? 'stroke-amber-500' : 'stroke-muted-foreground/60'} strokeWidth={ancestor ? 2 : 1} />
      )}
      {showText ? (
        <text x={node.kind === 'divided' ? 18 : 6} y={h / 2 + 4} className={node.kind === 'allocation' ? 'fill-white text-[11px] font-medium' : 'fill-muted-foreground text-[11px]'} style={{ pointerEvents: 'none' }}>
          {node.kind === 'divided' && m.collapsed ? `${text.length ? text : ''}` : text}
        </text>
      ) : null}
      {node.kind === 'divided' && w > 20 ? (
        <g
          onClick={(e) => {
            e.stopPropagation()
            onToggle()
          }}
          role="button"
          aria-label={m.collapsed ? `Expand ${node.key}` : `Collapse ${node.key}`}
          data-testid={`toggle-${node.key}`}
        >
          <rect x={2} y={2} width={14} height={h - 4} rx={2} className="fill-background/80" />
          <path d={m.collapsed ? `M6 ${h / 2 - 4} l5 4 l-5 4 z` : `M5 ${h / 2 - 2} l6 0 l-3 5 z`} className="fill-foreground" />
        </g>
      ) : null}
      {selected ? <rect width={Math.max(w - 1, 0.5)} height={h} rx={3} fill="none" className="stroke-amber-500" strokeWidth={3} /> : <rect width={Math.max(w - 1, 0.5)} height={h} rx={3} fill="none" className="stroke-transparent" strokeWidth={2} />}
    </g>
  )
}

function Legend({ aws }: { aws: boolean }) {
  const item = (swatch: React.ReactNode, label: string) => (
    <span className="inline-flex items-center gap-1.5">
      {swatch}
      {label}
    </span>
  )
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-3 py-1.5 text-[11px] text-muted-foreground" aria-label="Legend">
      {item(<span className="inline-block h-3 w-5 rounded-sm bg-primary/80" />, 'Allocated subnet (colour by purpose)')}
      {item(<span className="inline-block h-3 w-5 rounded-sm border border-dashed border-border bg-[repeating-linear-gradient(45deg,transparent,transparent_3px,color-mix(in_oklch,var(--muted-foreground)_25%,transparent)_3px,color-mix(in_oklch,var(--muted-foreground)_25%,transparent)_5px)]" />, 'Unallocated space')}
      {item(<span className="inline-block h-3 w-5 rounded-sm border border-destructive bg-[repeating-linear-gradient(45deg,color-mix(in_oklch,var(--destructive)_15%,transparent),color-mix(in_oklch,var(--destructive)_15%,transparent)_3px,var(--destructive)_3px,var(--destructive)_5px)]" />, 'Invalid / overlapping allocation')}
      {item(<span className="inline-block h-3 w-5 rounded-sm border border-muted-foreground/60" />, 'Network level (divided)')}
      {item(<span className="inline-block h-3 w-5 rounded-sm border-2 border-amber-500" />, 'Selected / its ancestors')}
      {aws ? item(<span className="inline-flex h-3 w-5 items-stretch justify-between rounded-sm bg-primary/80"><span className="w-[3px] bg-black/50" /><span className="w-[3px] bg-black/50" /></span>, 'AWS reserved edges (first 4 + last address; not to scale)') : null}
    </div>
  )
}
