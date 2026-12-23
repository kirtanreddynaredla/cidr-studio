import { ClipboardCopy, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useVirtual } from '@/lib/useVirtual'
import { Mono, Tip } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { deleteAllocations } from '@/engine/ops'
import { hostCapacity } from '@/engine/rules'
import { allocColor } from '@/lib/colors'
import { copyText, fmtInt } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useStore } from '@/store/store'

const STATUS: Record<string, { label: string; cls: string }> = {
  ok: { label: 'OK', cls: 'text-emerald-700 dark:text-emerald-400' },
  invalid: { label: 'Invalid', cls: 'text-destructive' },
  overlap: { label: 'Overlap', cls: 'text-destructive' },
  'out-of-range': { label: 'Out of range', cls: 'text-orange-600 dark:text-orange-400' },
}

export function TableView() {
  const ev = useStore((s) => s.evaluation)
  const selection = useStore((s) => s.selection)
  const search = useStore((s) => s.search).trim().toLowerCase()
  const { select, openMenu, apply, openDialog, notify } = useStore.getState()
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const aws = ev.design.mode === 'aws'

  const rows = useMemo(() => {
    const list = [...ev.allocations].sort((a, b) => (a.cidr?.start ?? Infinity) - (b.cidr?.start ?? Infinity) || (a.cidr?.prefix ?? 0) - (b.cidr?.prefix ?? 0))
    if (!search) return list
    return list.filter((a) => `${a.alloc.name} ${a.alloc.customName} ${a.alloc.cidr} ${a.alloc.purpose} ${a.alloc.az} ${a.alloc.owner} ${a.alloc.environment} ${a.alloc.tags.join(' ')}`.toLowerCase().includes(search))
  }, [ev, search])

  const ROW = 33
  const v = useVirtual(rows.length, ROW)
  const selId = selection?.type === 'alloc' ? selection.id : null
  useEffect(() => { if (selId) v.scrollToIndex(rows.findIndex((r) => r.alloc.id === selId)) }, [selId]) // eslint-disable-line react-hooks/exhaustive-deps

  const live = new Set(ev.allocations.map((a) => a.alloc.id))
  const ids = [...checked].filter((id) => live.has(id))
  const allChecked = rows.length > 0 && rows.every((r) => checked.has(r.alloc.id))

  const copyTable = async () => {
    const head = ['Name', 'CIDR', 'Start IP', 'End IP', 'Total IPs', aws ? 'AWS assignable' : 'Usable', 'Purpose', 'Environment', 'AZ', 'Owner', 'Status']
    const lines = rows.map((r) => [r.alloc.name, r.alloc.customName, r.alloc.cidr, r.info?.first ?? '', r.info?.last ?? '', r.info?.total ?? '', r.info ? (aws ? r.info.awsAssignable : r.info.usable) : '', r.alloc.purpose, r.alloc.environment, r.alloc.az, r.alloc.owner, STATUS[r.status].label].join('\t'))
    notify((await copyText([head.join('\t'), ...lines].join('\n'))) ? 'success' : 'error', `Copied ${rows.length} rows (tab-separated, paste into Excel)`)
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="table-view">
      <div className="flex items-center gap-2 border-b px-3 py-1.5 text-xs">
        <span className="text-muted-foreground">{rows.length} of {ev.allocations.length} allocations</span>
        <div className="ml-auto flex items-center gap-1.5">
          <Button size="xs" variant="outline" disabled={!ids.length} onClick={() => openDialog({ type: 'confirm', title: `Delete ${ids.length} allocation${ids.length === 1 ? '' : 's'}?`, body: 'Their address space becomes free. You can undo this.', confirmLabel: 'Delete', destructive: true, onConfirm: () => { apply(deleteAllocations(useStore.getState().designs[useStore.getState().mode], ids), `${ids.length} deleted`); setChecked(new Set()) } })}><Trash2 /> Delete selected ({ids.length})</Button>
          <Tip label="Copy the table as tab-separated text"><Button size="xs" variant="outline" onClick={copyTable}><ClipboardCopy /> Copy table</Button></Tip>
        </div>
      </div>
      <div ref={v.ref} onScroll={v.onScroll} className="min-h-0 flex-1 overflow-auto">
        <Table bare className="text-xs">
          <TableHeader className="sticky top-0 z-10 bg-background">
            <TableRow>
              <TableHead className="w-8"><Checkbox aria-label="Select all" checked={allChecked} onCheckedChange={(v) => setChecked(v ? new Set(rows.map((r) => r.alloc.id)) : new Set())} /></TableHead>
              <TableHead>Name</TableHead>
              <TableHead>CIDR</TableHead>
              <TableHead>Range</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="text-right">{aws ? 'AWS assignable' : 'Usable'}</TableHead>
              <TableHead>Purpose</TableHead>
              <TableHead>Env</TableHead>
              <TableHead>AZ</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow><TableCell colSpan={10} className="py-8 text-center text-muted-foreground">{search ? 'No allocations match your search.' : 'No allocations yet. Split the parent network, or allocate a free range.'}</TableCell></TableRow>
            ) : null}
            {v.padTop > 0 ? <TableRow aria-hidden style={{ height: v.padTop }} className="border-0"><TableCell colSpan={10} className="p-0" /></TableRow> : null}
            {rows.slice(v.start, v.end).map((r) => {
              const isSel = selection?.type === 'alloc' && selection.id === r.alloc.id
              const st = STATUS[r.status]
              const cap = r.cidr ? hostCapacity(r.cidr, ev.design.mode, ev.design.hostSemantics) : null
              return (
                <TableRow
                  key={r.alloc.id}
                  data-state={isSel ? 'selected' : undefined}
                  data-testid={`row-${r.alloc.cidr}`}
                  style={{ height: ROW }}
                  className={cn('cursor-pointer', isSel && 'bg-accent')}
                  onClick={() => select({ type: 'alloc', id: r.alloc.id })}
                  onContextMenu={(e) => { e.preventDefault(); const t = { type: 'alloc', id: r.alloc.id } as const; select(t); openMenu(e.clientX, e.clientY, t) }}
                >
                  <TableCell onClick={(e) => e.stopPropagation()}><Checkbox aria-label={`Select ${r.alloc.customName.trim() || r.alloc.name}`} checked={checked.has(r.alloc.id)} onCheckedChange={(v) => setChecked((c) => { const n = new Set(c); if (v) n.add(r.alloc.id); else n.delete(r.alloc.id); return n })} /></TableCell>
                  <TableCell className="font-medium"><span className="mr-1.5 inline-block size-2 rounded-sm align-middle" style={{ background: allocColor(r.alloc) }} />{r.alloc.customName.trim() ? <>{r.alloc.customName}<span className="ml-1.5 font-normal text-muted-foreground">{r.alloc.name}</span></> : r.alloc.name || <em className="text-muted-foreground">unnamed</em>}</TableCell>
                  <TableCell><Mono>{r.alloc.cidr}</Mono></TableCell>
                  <TableCell><Mono className="text-muted-foreground">{r.info ? `${r.info.first} – ${r.info.last}` : '—'}</Mono></TableCell>
                  <TableCell className="text-right tabular-nums">{r.info ? fmtInt(r.info.total) : '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{cap === null ? '—' : fmtInt(cap)}</TableCell>
                  <TableCell>{r.alloc.purpose}</TableCell>
                  <TableCell>{r.alloc.environment}</TableCell>
                  <TableCell>{r.alloc.az}</TableCell>
                  <TableCell className={cn('font-medium', st.cls)} title={r.issues.map((i) => i.message).join('\n')}>{st.label}</TableCell>
                </TableRow>
              )
            })}
            {v.padBottom > 0 ? <TableRow aria-hidden style={{ height: v.padBottom }} className="border-0"><TableCell colSpan={10} className="p-0" /></TableRow> : null}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
