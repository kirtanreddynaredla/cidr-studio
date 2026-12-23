import { ExternalLink, Wand2 } from 'lucide-react'
import { useMemo } from 'react'
import { CommitInput } from '@/components/CommitInput'
import { Field, Mono, NativeSelect, SectionTitle, SeverityIcon, Tip } from '@/components/common'
import { PositionBar } from '@/components/PositionBar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { AWS_DOCS } from '@/engine/aws'
import { type Cidr, cidrToString, contains, parseCidr } from '@/engine/cidr'
import { ENVIRONMENTS, type Allocation, AWS_SUBNET_TYPES, STANDARD_PURPOSES, type Environment, type Routing } from '@/engine/model'
import { type OpResult, updateAllocation } from '@/engine/ops'
import { awsReservedAddresses, subnetInfo } from '@/engine/rules'
import { actionsFor } from '@/lib/actions'
import { PALETTE, allocColor } from '@/lib/colors'
import { fmtInt, fmtPct } from '@/lib/format'
import { cn } from '@/lib/utils'
import { selectedCidrText, useStore } from '@/store/store'

function Row({ k, v, mono = true }: { k: string; v: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-3 py-0.5 text-xs">
      <dt className="shrink-0 text-muted-foreground">{k}</dt>
      <dd className={cn('truncate text-right', mono && 'font-mono tabular-nums')} title={typeof v === 'string' ? v : undefined}>{v}</dd>
    </div>
  )
}

export function Properties() {
  const ev = useStore((s) => s.evaluation)
  const selection = useStore((s) => s.selection)
  const selText = useStore((s) => selectedCidrText(s))
  const sel = useMemo(() => {
    if (!selText) return null
    const r = parseCidr(selText)
    return r.ok ? r.value : null
  }, [selText])
  const design = ev.design
  const aws = design.mode === 'aws'

  if (!selection || !sel) {
    return (
      <div className="space-y-3 p-3 text-sm" data-testid="properties-empty">
        <SectionTitle>Properties</SectionTitle>
        <p className="text-muted-foreground">Select a subnet or free block on the map, tree or table to see its details, edit its metadata and split, merge or allocate it.</p>
        <ul className="space-y-1 text-xs text-muted-foreground">
          <li>• <b>Click</b> a block to select it</li>
          <li>• <b>Right-click</b> for the context menu</li>
          <li>• <b>Ctrl + scroll</b> on the map to zoom</li>
          <li>• Press <kbd className="rounded border px-1">?</kbd> for keyboard shortcuts</li>
        </ul>
      </div>
    )
  }

  const alloc = selection.type === 'alloc' ? ev.allocations.find((a) => a.alloc.id === selection.id) : undefined
  const info = subnetInfo(sel, design.hostSemantics)
  const parentIdx = ev.parents.findIndex((p) => p.cidr && contains(p.cidr, sel))
  const parent = parentIdx >= 0 ? ev.parents[parentIdx].cidr : null
  const freeBlock = selection.type === 'block' ? ev.free.find((f) => f.text === selection.cidr) : undefined
  const actions = actionsFor(selection)
  const reserved = aws ? awsReservedAddresses(sel) : []

  return (
    <div className="space-y-4 p-3" data-testid="properties" key={selection.type === 'alloc' ? selection.id : selection.cidr}>
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{alloc ? 'Subnet' : freeBlock ? 'Free block' : 'Network level'}</div>
            <h2 className="truncate text-base font-semibold" data-testid="prop-title">{alloc ? alloc.alloc.customName.trim() || alloc.alloc.name || 'Unnamed subnet' : cidrToString(sel)}</h2>
            {alloc?.alloc.customName.trim() && alloc.alloc.name ? <div className="truncate text-xs text-muted-foreground" data-testid="prop-generated-name">Generated name: <Mono>{alloc.alloc.name}</Mono></div> : null}
            <Mono className="text-sm">{cidrToString(sel)}</Mono>
          </div>
          {alloc ? (
            <Badge variant={alloc.status === 'ok' ? 'secondary' : 'destructive'}>{alloc.status === 'ok' ? 'Valid' : alloc.status === 'out-of-range' ? 'Out of range' : alloc.status === 'overlap' ? 'Overlap' : 'Invalid'}</Badge>
          ) : freeBlock ? (
            <Badge variant="outline">Unallocated</Badge>
          ) : null}
        </div>
        {parent ? <div className="mt-3"><PositionBar parent={parent} allocations={ev.allocations.filter((a) => a.parentIndex === parentIdx)} selected={sel} /></div> : null}
      </div>

      {alloc?.issues.length ? (
        <ul className="space-y-1 rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs" aria-label="Problems with this subnet">
          {alloc.issues.map((i, n) => (
            <li key={n} className="flex gap-1.5"><SeverityIcon severity={i.severity} className="mt-px size-3.5" /><span>{i.message}</span></li>
          ))}
        </ul>
      ) : null}

      {actions.length ? (
        <div>
          <SectionTitle>Actions</SectionTitle>
          <div className="grid grid-cols-2 gap-1.5">
            {actions.map((a) => (
              <Tip key={a.id} label={a.disabled ?? a.label}>
                <span className={cn(a.id.startsWith('split-custom') && 'col-span-1')}>
                  <Button size="sm" variant={a.danger ? 'destructive' : 'outline'} className={cn('w-full justify-start', a.danger && 'text-red-700 dark:text-red-300')} disabled={!!a.disabled} onClick={a.run} data-testid={`action-${a.id}`}>
                    <a.icon /> <span className="truncate">{a.label}</span>
                  </Button>
                </span>
              </Tip>
            ))}
          </div>
        </div>
      ) : null}

      <div>
        <SectionTitle>CIDR properties</SectionTitle>
        <dl>
          <Row k="Network address" v={info.network} />
          <Row k="Subnet mask" v={info.mask} />
          <Row k="Wildcard mask" v={info.wildcard} />
          <Row k="First address" v={info.first} />
          <Row k="Last address" v={info.last} />
          <Row k="Broadcast" v={info.broadcast ?? 'n/a'} />
          <Row k="Prefix length" v={`/${sel.prefix}`} />
          <Row k="Total addresses" v={fmtInt(info.total)} />
          <Row k="Conventional usable hosts" v={fmtInt(info.usable)} />
          {info.firstUsable && info.lastUsable ? <Row k="Usable range" v={`${info.firstUsable} – ${info.lastUsable}`} /> : null}
          {aws ? (
            <>
              <Row k="AWS reserved" v={fmtInt(info.awsReserved)} />
              <Row k="AWS-assignable" v={fmtInt(info.awsAssignable)} />
            </>
          ) : null}
          {parent ? <Row k="Share of parent" v={fmtPct(info.total / 2 ** (32 - parent.prefix), info.total / 2 ** (32 - parent.prefix) < 0.001 ? 4 : 2)} /> : null}
        </dl>
        {info.note ? <p className="mt-1 rounded bg-muted px-2 py-1 text-[11px] text-muted-foreground">{info.note}</p> : null}
      </div>

      {freeBlock ? (
        <div className="rounded-md bg-muted/60 p-2 text-xs">
          <div className="font-medium">Possible use</div>
          <div className="text-muted-foreground">{freeBlock.suggestion}</div>
        </div>
      ) : null}

      {aws ? <ReservedList list={reserved} cidr={sel} /> : null}

      {alloc ? <Editor a={alloc.alloc} aws={aws} /> : null}
    </div>
  )
}

function ReservedList({ list, cidr }: { list: ReturnType<typeof awsReservedAddresses>; cidr: Cidr }) {
  return (
    <div data-testid="aws-reserved">
      <SectionTitle
        right={<a href={AWS_DOCS.subnetSizing} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline">AWS docs <ExternalLink className="size-3" /></a>}
      >
        AWS reserved addresses
      </SectionTitle>
      <ul className="divide-y rounded-md border text-xs">
        {list.map((r) => (
          <li key={r.address} className="px-2 py-1">
            <div className="flex items-baseline justify-between gap-2"><Mono>{r.ip}</Mono><span className="font-medium">{r.label}</span></div>
            <div className="text-[11px] text-muted-foreground">{r.reason}</div>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-[11px] text-muted-foreground">{fmtInt(2 ** (32 - cidr.prefix))} total − {list.length} reserved = {fmtInt(Math.max(0, 2 ** (32 - cidr.prefix) - list.length))} assignable</p>
    </div>
  )
}

function Editor({ a, aws }: { a: Allocation; aws: boolean }) {
  const design = useStore((s) => s.designs[s.mode])
  const commit = (patch: Partial<Allocation>): string | null => {
    const r: OpResult = updateAllocation(useStore.getState().designs[useStore.getState().mode], a.id, patch)
    if (!r.ok) return r.error
    useStore.getState().replaceDesign(r.design)
    return null
  }
  const purposes = aws ? AWS_SUBNET_TYPES : STANDARD_PURPOSES
  return (
    <div className="space-y-2.5" data-testid="editor">
      <SectionTitle>Subnet details</SectionTitle>
      <Field label="Name" hint="Generated identifier (splitting a subnet appends -1, -2, …). Edit it if you wish."><CommitInput aria-label="Subnet name" data-testid="field-name" value={a.name} onCommit={(v) => commit({ name: v.trim() })} /></Field>
      <Field label="Custom name (optional)" hint="Your own name, e.g. dev-web-01. Shown next to the generated name on the map, in tables and in every export."><CommitInput aria-label="Custom name" data-testid="field-custom-name" value={a.customName} placeholder="e.g. dev-web-01" onCommit={(v) => commit({ customName: v.trim() })} /></Field>
      <Field label="CIDR" hint="Must stay aligned, inside the parent and not overlap another subnet."><CommitInput aria-label="Subnet CIDR" data-testid="field-cidr" mono value={a.cidr} onCommit={(v) => { const p = parseCidr(v); return commit({ cidr: p.ok ? cidrToString(p.value) : v }) }} /></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={aws ? 'Subnet type' : 'Purpose'}>
          <CommitInput aria-label="Purpose" data-testid="field-purpose" value={a.purpose} list="purpose-list" onCommit={(v) => commit({ purpose: v.trim() })} />
          <datalist id="purpose-list">{purposes.map((p) => <option key={p} value={p} />)}</datalist>
        </Field>
        <Field label="Environment">
          <NativeSelect aria-label="Environment" value={a.environment} onChange={(e) => commit({ environment: e.target.value as Environment })}>
            {ENVIRONMENTS.map((e) => <option key={e}>{e}</option>)}
          </NativeSelect>
        </Field>
      </div>
      {aws ? (
        <div className="grid grid-cols-2 gap-2">
          <Field label="Availability Zone">
            <CommitInput aria-label="Availability Zone" data-testid="field-az" value={a.az} list="az-list" onCommit={(v) => commit({ az: v.trim() })} />
            <datalist id="az-list">{design.azs.map((z) => <option key={z} value={z} />)}</datalist>
          </Field>
          <Field label="Routing (declared)" hint="Public vs private is decided by route tables, not by the type label.">
            <NativeSelect aria-label="Routing" value={a.routing} onChange={(e) => commit({ routing: e.target.value as Routing })}>
              <option value="unspecified">Not specified</option>
              <option value="public">Route to internet gateway</option>
              <option value="private">No internet gateway route</option>
            </NativeSelect>
          </Field>
        </div>
      ) : (
        <Field label="Availability zone / site"><CommitInput aria-label="Zone" value={a.az} onCommit={(v) => commit({ az: v.trim() })} /></Field>
      )}
      <Field label="Description"><CommitInput multiline aria-label="Description" value={a.description} onCommit={(v) => commit({ description: v })} /></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Owner"><CommitInput aria-label="Owner" value={a.owner} onCommit={(v) => commit({ owner: v.trim() })} /></Field>
        <Field label="Hosts in use" hint="Optional utilisation data"><CommitInput aria-label="Hosts in use" type="number" value={a.hostsInUse === null ? '' : String(a.hostsInUse)} onCommit={(v) => { if (v.trim() === '') return commit({ hostsInUse: null }); const n = Number(v); return Number.isInteger(n) && n >= 0 ? commit({ hostsInUse: n }) : 'Enter a whole number ≥ 0' }} /></Field>
      </div>
      <Field label="Tags" hint="Comma-separated"><CommitInput aria-label="Tags" value={a.tags.join(', ')} onCommit={(v) => commit({ tags: v.split(',').map((t) => t.trim()).filter(Boolean) })} /></Field>
      <Field label="Notes"><CommitInput multiline aria-label="Notes" value={a.notes} onCommit={(v) => commit({ notes: v })} /></Field>
      <div>
        <div className="mb-1 text-xs font-medium text-muted-foreground">Colour</div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Colour">
          {PALETTE.map((c) => (
            <button key={c} type="button" aria-label={`Colour ${c}`} aria-pressed={a.color === c} onClick={() => commit({ color: c })} className={cn('size-5 rounded-full border-2 border-transparent', a.color === c && 'border-foreground')} style={{ background: c }} />
          ))}
          <Button size="xs" variant="ghost" onClick={() => commit({ color: '' })} disabled={!a.color}><Wand2 /> Auto ({allocColor({ ...a, color: '' })})</Button>
        </div>
      </div>
    </div>
  )
}
