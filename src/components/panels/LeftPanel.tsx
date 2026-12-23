import { Plus, Search, X } from 'lucide-react'
import { useState } from 'react'
import { CommitInput } from '@/components/CommitInput'
import { Field, Mono, SectionTitle } from '@/components/common'
import { TreeView } from '@/components/views/TreeView'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { AWS_DOCS } from '@/engine/aws'
import { parseCidr } from '@/engine/cidr'
import { MAX_AWS_PARENTS } from '@/engine/model'
import { fmtInt, fmtPct } from '@/lib/format'
import { useStore } from '@/store/store'

function parentError(text: string): string | null {
  const r = parseCidr(text)
  return r.ok ? null : r.error
}

export function LeftPanel() {
  const ev = useStore((s) => s.evaluation)
  const search = useStore((s) => s.search)
  const { setSearch, edit } = useStore.getState()
  const design = ev.design
  const aws = design.mode === 'aws'
  const [newSecondary, setNewSecondary] = useState('')
  const [secErr, setSecErr] = useState<string | null>(null)

  const setParent = (i: number, text: string): string | null => {
    const t = text.trim()
    const err = parentError(t)
    if (err) return err
    edit((d) => ({ ...d, parents: d.parents.map((p, idx) => (idx === i ? t : p)) }))
    return null
  }
  const s = ev.summary
  const awsIssues = ev.issues.filter((i) => i.category === 'aws' && !i.allocIds)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-3 overflow-y-auto border-b p-3">
        <Field label="Project name"><CommitInput aria-label="Project name" value={design.name} onCommit={(v) => { edit((d) => ({ ...d, name: v.trim() || d.name })); return null }} /></Field>
        {aws ? <Field label="VPC name"><CommitInput aria-label="VPC name" value={design.vpcName} onCommit={(v) => { edit((d) => ({ ...d, vpcName: v.trim() })); return null }} /></Field> : null}
        <Field label={aws ? 'Primary VPC CIDR' : 'Parent CIDR'} hint={aws ? 'AWS VPC blocks are /16–/28.' : 'Any IPv4 network, /0–/32.'}>
          <CommitInput aria-label={aws ? 'Primary VPC CIDR' : 'Parent CIDR'} data-testid="parent-cidr" mono value={design.parents[0] ?? ''} onCommit={(v) => setParent(0, v)} />
        </Field>

        {aws ? (
          <div className="space-y-1.5">
            <SectionTitle right={<span className="text-[11px] text-muted-foreground">{design.parents.length - 1}/{MAX_AWS_PARENTS - 1}</span>}>Secondary CIDRs</SectionTitle>
            {design.parents.slice(1).map((p, i) => (
              <div key={`${i}-${p}`} className="flex items-start gap-1">
                <div className="flex-1 space-y-1"><CommitInput aria-label={`Secondary CIDR ${i + 1}`} mono value={p} onCommit={(v) => setParent(i + 1, v)} /></div>
                <Button size="icon-sm" variant="ghost" aria-label={`Remove secondary CIDR ${p}`} onClick={() => edit((d) => ({ ...d, parents: d.parents.filter((_, idx) => idx !== i + 1) }))}><X /></Button>
              </div>
            ))}
            {design.parents.length < MAX_AWS_PARENTS ? (
              <div>
                <div className="flex gap-1">
                  <Input aria-label="New secondary CIDR" className="font-mono text-[13px]" placeholder="e.g. 10.1.0.0/16" value={newSecondary} onChange={(e) => { setNewSecondary(e.target.value); setSecErr(null) }} onKeyDown={(e) => e.key === 'Enter' && (document.getElementById('add-secondary') as HTMLButtonElement)?.click()} />
                  <Button id="add-secondary" size="icon" variant="outline" aria-label="Add secondary CIDR" onClick={() => { const err = parentError(newSecondary.trim()); if (err) return setSecErr(err); edit((d) => ({ ...d, parents: [...d.parents, newSecondary.trim()] })); setNewSecondary('') }}><Plus /></Button>
                </div>
                {secErr ? <p role="alert" className="mt-1 text-[11px] text-destructive">{secErr}</p> : null}
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground">Maximum of 1 primary + 4 secondary CIDR blocks.</p>
            )}
            {awsIssues.length ? (
              <ul className="space-y-1" aria-label="VPC CIDR validation">
                {awsIssues.map((i, n) => <li key={n} className={i.severity === 'error' ? 'text-[11px] text-destructive' : 'text-[11px] text-amber-700 dark:text-amber-400'}>{i.message}</li>)}
              </ul>
            ) : null}
            <nav aria-label="AWS documentation" className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px]">
              {([['VPC CIDR blocks', AWS_DOCS.vpcCidr], ['Subnet sizing', AWS_DOCS.subnetSizing], ['Subnets & routing', AWS_DOCS.routing], ['Quotas', AWS_DOCS.quotas]] as const).map(([label, href]) => (
                <a key={label} className="text-primary hover:underline" href={href} target="_blank" rel="noreferrer">{label} ↗</a>
              ))}
            </nav>
          </div>
        ) : (
          <label className="flex items-center justify-between gap-3 text-xs">
            <span><span className="font-medium">/31 point-to-point (RFC 3021)</span><br /><span className="text-muted-foreground">/31 = 2 usable, /32 = 1 usable</span></span>
            <Switch aria-label="RFC 3021 semantics" checked={design.hostSemantics === 'rfc3021'} onCheckedChange={(v) => edit((d) => ({ ...d, hostSemantics: v ? 'rfc3021' : 'legacy' }))} />
          </label>
        )}

        {aws ? (
          <Field label="Availability Zones" hint="Comma-separated labels offered in the AZ field.">
            <CommitInput aria-label="Availability Zones" value={design.azs.join(', ')} onCommit={(v) => { const list = v.split(',').map((x) => x.trim()).filter(Boolean); edit((d) => ({ ...d, azs: list.length ? list : d.azs })); return null }} />
          </Field>
        ) : null}
        <Field label="Subnet naming pattern" hint={<>Tokens: <Mono>{'{n}'}</Mono> <Mono>{'{cidr}'}</Mono> <Mono>{'{prefix}'}</Mono></>}>
          <CommitInput aria-label="Naming pattern" mono value={design.namingPattern} onCommit={(v) => { edit((d) => ({ ...d, namingPattern: v.trim() || d.namingPattern })); return null }} />
        </Field>

        <div className="rounded-lg border bg-muted/40 p-2 text-xs" data-testid="mini-stats">
          <div className="flex justify-between"><span className="text-muted-foreground">Utilization</span><b>{fmtPct(s.utilization)}</b></div>
          <div className="my-1 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={Math.round(s.utilization * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Address space allocated"><div className="h-full bg-primary" style={{ width: `${Math.min(100, s.utilization * 100)}%` }} /></div>
          <div className="flex justify-between text-muted-foreground"><span>{fmtInt(s.allocatedAddresses)} allocated</span><span>{fmtInt(s.freeAddresses)} free</span></div>
        </div>
      </div>

      <div className="relative border-b p-2">
        <Search className="pointer-events-none absolute left-4 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input id="search-input" aria-label="Search subnets" className="pl-7" placeholder="Search name, CIDR, purpose, AZ…  ( / )" value={search} onChange={(e) => setSearch(e.target.value)} />
        {search ? <button type="button" aria-label="Clear search" className="absolute right-4 top-1/2 -translate-y-1/2 text-muted-foreground" onClick={() => setSearch('')}><X className="size-3.5" /></button> : null}
      </div>
      <div className="h-72 lg:h-auto lg:min-h-[10rem] lg:flex-1"><TreeView compact /></div>
    </div>
  )
}
