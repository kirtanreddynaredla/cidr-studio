import { type Cidr, cidrToString } from '@/engine/cidr'
import type { AllocEval } from '@/engine/evaluate'
import { positionIn } from '@/lib/maplayout'

/** Linear bar of the parent network showing every allocation and highlighting the selected block's exact position. */
export function PositionBar({ parent, allocations, selected }: { parent: Cidr; allocations: readonly AllocEval[]; selected: Cidr | null }) {
  const sel = selected ? positionIn(parent, selected) : null
  return (
    <div className="space-y-1" data-testid="position-bar">
      <svg viewBox="0 0 1000 18" preserveAspectRatio="none" className="h-4 w-full rounded border bg-muted" role="img" aria-label={selected ? `${cidrToString(selected)} inside ${cidrToString(parent)}` : `Allocations in ${cidrToString(parent)}`}>
        {allocations.map((a) => {
          if (!a.cidr) return null
          const p = positionIn(parent, a.cidr)
          if (p.x < 0 || p.x + p.w > 1.0000001) return null
          return <rect key={a.alloc.id} x={p.x * 1000} width={Math.max(p.w * 1000, 1.5)} y={0} height={18} className="fill-primary/40" />
        })}
        {sel ? (
          <>
            <rect x={sel.x * 1000} width={Math.max(sel.w * 1000, 3)} y={0} height={18} className="fill-amber-400/80" />
            <rect x={sel.x * 1000} width={Math.max(sel.w * 1000, 3)} y={0} height={18} className="fill-none stroke-amber-600" strokeWidth={2} vectorEffect="non-scaling-stroke" />
          </>
        ) : null}
      </svg>
      <div className="flex justify-between font-mono text-[10px] text-muted-foreground">
        <span>{cidrToString({ start: parent.start, prefix: 32 }).replace('/32', '')}</span>
        {sel ? <span>{((sel.x) * 100).toFixed(sel.x * 100 < 1 ? 3 : 1)}% → {((sel.x + sel.w) * 100).toFixed(sel.w * 100 < 1 ? 3 : 1)}%</span> : null}
        <span>{parent.prefix === 0 ? '255.255.255.255' : cidrToString({ start: parent.start + 2 ** (32 - parent.prefix) - 1, prefix: 32 }).replace('/32', '')}</span>
      </div>
    </div>
  )
}
