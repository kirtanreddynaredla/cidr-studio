import { PlusSquare } from 'lucide-react'
import { Mono, NativeSelect, Stat, Tip } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { capacityForPrefix } from '@/engine/evaluate'
import { addAllocation } from '@/engine/ops'
import { AWS_MAX_PREFIX, AWS_MIN_PREFIX } from '@/engine/rules'
import { fmtInt, fmtPct } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useStore } from '@/store/store'

export function FreeExplorer() {
  const ev = useStore((s) => s.evaluation)
  const filter = useStore((s) => s.prefixFilter)
  const selection = useStore((s) => s.selection)
  const { setPrefixFilter, select, openDialog, apply } = useStore.getState()
  const s = ev.summary
  const aws = ev.design.mode === 'aws'
  const lo = aws ? AWS_MIN_PREFIX : 1
  const hi = aws ? AWS_MAX_PREFIX : 32
  const rows = filter === null ? ev.free : ev.free.filter((f) => f.prefix <= filter)
  const frag = s.fragmentation
  const fragTone = frag.band === 'high' ? 'bad' : frag.band === 'moderate' ? 'warn' : frag.band === 'low' ? 'good' : undefined

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="free-explorer">
      <div className="grid grid-cols-3 gap-1.5 p-2 xl:grid-cols-6">
        <Stat compact label="Free addresses" value={fmtInt(s.freeAddresses)} sub={`${fmtPct(s.totalAddresses ? s.freeAddresses / s.totalAddresses : 0)} of space`} />
        <Stat compact label="Allocated addresses" value={fmtInt(s.allocatedAddresses)} sub={`${fmtPct(s.utilization)} utilization`} />
        <Stat compact label="Largest free CIDR" value={s.largestFree ? <Mono className="text-sm">{s.largestFree.text}</Mono> : '—'} sub={s.largestFree ? `${fmtInt(s.largestFree.total)} addresses` : 'none'} />
        <Stat compact label="Free CIDR blocks" value={fmtInt(s.freeBlockCount)} />
        <Stat compact label="Fragmentation" value={frag.band === 'none' ? 'n/a' : `${frag.band[0].toUpperCase()}${frag.band.slice(1)} (${frag.score.toFixed(2)})`} sub={<Tip label={`Fragmentation = 1 − (largest free CIDR ÷ total free addresses). ${frag.explanation}`}><span className="cursor-help underline decoration-dotted">how is this measured?</span></Tip>} tone={fragTone} />
        <Stat compact label="Unused hosts in subnets" value={s.hostUtilization.subnetsReporting ? fmtInt(s.hostUtilization.unused) : 'no data'} sub={s.hostUtilization.subnetsReporting ? `${s.hostUtilization.subnetsReporting} subnets report usage` : 'add “Hosts in use” to a subnet'} />
      </div>
      <div className="flex flex-wrap items-center gap-2 border-y px-3 py-1.5 text-xs">
        <label className="flex items-center gap-2">
          <span className="font-medium">Required subnet size</span>
          <NativeSelect aria-label="Required subnet prefix" className="h-7 w-28" value={filter ?? ''} onChange={(e) => setPrefixFilter(e.target.value === '' ? null : Number(e.target.value))}>
            <option value="">Any</option>
            {Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).map((p) => <option key={p} value={p}>/{p}</option>)}
          </NativeSelect>
        </label>
        {filter !== null ? <span className="text-muted-foreground" data-testid="filter-summary">{rows.length} block{rows.length === 1 ? '' : 's'} can hold a /{filter}; {fmtInt(capacityForPrefix(ev.free, filter))} × /{filter} subnets fit in total</span> : <span className="text-muted-foreground">Unallocated CIDR ranges (not unused hosts inside subnets)</span>}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <Table bare className="text-xs">
          <TableHeader className="sticky top-0 z-10 bg-background">
            <TableRow>
              <TableHead>Free CIDR</TableHead><TableHead>Start IP</TableHead><TableHead>End IP</TableHead><TableHead>Prefix</TableHead>
              <TableHead className="text-right">Addresses</TableHead><TableHead className="text-right">% of parent</TableHead>
              {filter !== null ? <TableHead className="text-right">/{filter} that fit</TableHead> : null}
              <TableHead>Recommended use</TableHead><TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? <TableRow><TableCell colSpan={9} className="py-6 text-center text-muted-foreground">{filter !== null ? `No free block can hold a /${filter}.` : 'No free space: the network is fully allocated.'}</TableCell></TableRow> : null}
            {rows.map((f) => {
              const isSel = selection?.type === 'block' && selection.cidr === f.text
              return (
                <TableRow key={f.text} className={cn('cursor-pointer', isSel && 'bg-accent')} data-testid={`free-${f.text}`} onClick={() => select({ type: 'block', cidr: f.text })}>
                  <TableCell><Mono className="font-semibold">{f.text}</Mono></TableCell>
                  <TableCell><Mono>{f.start}</Mono></TableCell><TableCell><Mono>{f.end}</Mono></TableCell>
                  <TableCell>/{f.prefix}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtInt(f.total)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtPct(f.percentOfParent, f.percentOfParent < 0.001 ? 3 : 1)}</TableCell>
                  {filter !== null ? <TableCell className="text-right tabular-nums">{fmtInt(2 ** (filter - f.prefix))}</TableCell> : null}
                  <TableCell className="max-w-72 truncate text-muted-foreground" title={f.suggestion}>{f.suggestion}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="xs"
                      data-testid={`allocate-${f.text}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        const d = useStore.getState().designs[useStore.getState().mode]
                        if (filter !== null && filter > f.prefix) openDialog({ type: 'allocate', cidr: f.text, prefix: filter })
                        else apply(addAllocation(d, f.text), `Allocated ${f.text}`)
                      }}
                    >
                      <PlusSquare /> ALLOCATE THIS FREE RANGE
                    </Button>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
