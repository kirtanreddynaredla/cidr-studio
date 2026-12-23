import { Check, ClipboardPaste, ListPlus, Plus, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Mono, NativeSelect, SeverityIcon } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { applyPlan, planAllocation, type Requirement, type Strategy } from '@/engine/allocator'
import { cidrToString } from '@/engine/cidr'
import { newId } from '@/engine/model'
import { fmtInt } from '@/lib/format'
import { useStore } from '@/store/store'

const EXAMPLE: [string, string, string, string][] = [
  ['Web-AZ-A', '/24', 'AZ-A', 'Public'],
  ['Web-AZ-B', '/24', 'AZ-B', 'Public'],
  ['App-AZ-A', '/23', 'AZ-A', 'Private Application'],
  ['App-AZ-B', '/23', 'AZ-B', 'Private Application'],
  ['DB-AZ-A', '/25', 'AZ-A', 'Private Database'],
  ['DB-AZ-B', '/25', 'AZ-B', 'Private Database'],
  ['Management', '/26', 'AZ-A', 'Management'],
]

const blank = (): Requirement => ({ id: newId(), name: '', size: '/24', az: '', purpose: '' })

export function AutoAllocate() {
  const design = useStore((s) => s.designs[s.mode])
  const [rows, setRows] = useState<Requirement[]>([blank()])
  const [strategy, setStrategy] = useState<Strategy>('best-fit')
  const [paste, setPaste] = useState('')
  const [showPaste, setShowPaste] = useState(false)
  const [rejected, setRejected] = useState<Set<string>>(new Set())
  const aws = design.mode === 'aws'

  const plan = useMemo(() => {
    const active = rows.filter((r) => r.size.trim() || r.name.trim())
    return active.length ? planAllocation(design, active, strategy) : null
  }, [rows, design, strategy])

  const patch = (id: string, p: Partial<Requirement>) => setRows((r) => r.map((x) => (x.id === id ? { ...x, ...p } : x)))
  const accepted = plan?.items.filter((i) => i.status === 'placed' && !rejected.has(i.req.id)) ?? []

  const importPaste = () => {
    const parsed = paste.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => l.split(/\s*[|\t]\s*|\s*,\s*/)).filter((c) => !/^subnet name$/i.test(c[0]))
    setRows(parsed.map((c) => ({ id: newId(), name: c[0] ?? '', size: c[1] ?? '', az: c[2] ?? '', purpose: c[3] ?? '' })))
    setShowPaste(false)
    setPaste('')
  }

  return (
    <div className="grid h-full min-h-0 gap-4 overflow-auto p-3 lg:grid-cols-2" data-testid="auto-allocate">
      <section className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Requirements</h3>
          <label className="ml-auto flex items-center gap-1.5 text-xs">
            Strategy
            <NativeSelect aria-label="Allocation strategy" className="h-7 w-44" value={strategy} onChange={(e) => setStrategy(e.target.value as Strategy)}>
              <option value="best-fit">Best fit (preserve large blocks)</option>
              <option value="first-fit">First fit (lowest address)</option>
            </NativeSelect>
          </label>
        </div>
        <div className="space-y-1" role="group" aria-label="Subnet requirements">
          <div className="grid grid-cols-[1.4fr_1fr_0.8fr_1.2fr_auto] gap-1 px-0.5 text-[11px] font-medium text-muted-foreground">
            <span>Subnet name</span><span>Prefix or hosts</span><span>AZ</span><span>Purpose</span><span className="w-7" />
          </div>
          {rows.map((r, i) => (
            <div key={r.id} className="grid grid-cols-[1.4fr_1fr_0.8fr_1.2fr_auto] gap-1">
              <Input aria-label={`Name ${i + 1}`} value={r.name} placeholder="Web-AZ-A" onChange={(e) => patch(r.id, { name: e.target.value })} />
              <Input aria-label={`Size ${i + 1}`} className="font-mono text-[13px]" value={r.size} placeholder="/24 or 250 hosts" onChange={(e) => patch(r.id, { size: e.target.value })} />
              <Input aria-label={`AZ ${i + 1}`} value={r.az} placeholder={aws ? 'AZ-A' : 'site'} list="az-list-auto" onChange={(e) => patch(r.id, { az: e.target.value })} />
              <Input aria-label={`Purpose ${i + 1}`} value={r.purpose} placeholder="Public" onChange={(e) => patch(r.id, { purpose: e.target.value })} />
              <Button size="icon-sm" variant="ghost" aria-label={`Remove requirement ${i + 1}`} onClick={() => setRows((x) => (x.length > 1 ? x.filter((y) => y.id !== r.id) : [blank()]))}><Trash2 /></Button>
            </div>
          ))}
          <datalist id="az-list-auto">{design.azs.map((z) => <option key={z} value={z} />)}</datalist>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" onClick={() => setRows((r) => [...r, blank()])}><Plus /> Add row</Button>
          <Button size="sm" variant="outline" onClick={() => setShowPaste((v) => !v)}><ClipboardPaste /> Paste table</Button>
          <Button size="sm" variant="outline" data-testid="load-example-reqs" onClick={() => { setRows(EXAMPLE.map(([name, size, az, purpose]) => ({ id: newId(), name, size, az, purpose }))); setRejected(new Set()) }}><ListPlus /> Example requirements</Button>
        </div>
        {showPaste ? (
          <div className="mt-2 space-y-1.5">
            <Textarea aria-label="Pasted requirements" rows={5} className="font-mono text-xs" placeholder={'Web-AZ-A | /24 | AZ-A | Public\nApp-AZ-A | 500 hosts | AZ-A | Application'} value={paste} onChange={(e) => setPaste(e.target.value)} />
            <Button size="sm" onClick={importPaste} disabled={!paste.trim()}>Replace rows with pasted table</Button>
          </div>
        ) : null}
        <p className="mt-2 text-[11px] text-muted-foreground">
          A bare number up to 32 is read as a prefix; write “250 hosts” for a host count.{' '}
          {aws ? 'Host counts include the 5 AWS reserved addresses and are limited to /16–/28.' : `Host counts use ${design.hostSemantics === 'rfc3021' ? 'RFC 3021 semantics (/31 = 2 hosts)' : 'legacy semantics (network + broadcast excluded)'}.`}
        </p>
      </section>

      <section className="min-w-0" aria-label="Allocation preview" data-testid="plan-preview">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Preview (largest first, {strategy})</h3>
        {!plan ? <p className="text-sm text-muted-foreground">Enter requirements to preview where they will fit.</p> : (
          <>
            <ul className="divide-y rounded-md border text-xs">
              {[...plan.items].sort((a, b) => (a.prefix ?? 99) - (b.prefix ?? 99)).map((it) => (
                <li key={it.req.id} className="flex items-start gap-2 px-2 py-1.5" data-testid={`plan-${it.req.name || it.req.id}`}>
                  {it.status === 'placed' ? <Checkbox aria-label={`Accept ${it.req.name || cidrToString(it.cidr!)}`} checked={!rejected.has(it.req.id)} onCheckedChange={(v) => setRejected((s) => { const n = new Set(s); if (v) n.delete(it.req.id); else n.add(it.req.id); return n })} className="mt-0.5" /> : <SeverityIcon severity="error" className="mt-0.5" />}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2"><b>{it.req.name || 'Unnamed'}</b>{it.cidr ? <Mono className="text-primary">{cidrToString(it.cidr)}</Mono> : <span className="text-destructive">not placed</span>}{it.prefix !== null ? <span className="text-muted-foreground">/{it.prefix} · {fmtInt(2 ** (32 - it.prefix))} addresses</span> : null}</div>
                    {it.error ? <div className="text-destructive">{it.error}</div> : null}
                    {it.warnings.map((w, n) => <div key={n} className="text-amber-700 dark:text-amber-400">{w}</div>)}
                  </div>
                </li>
              ))}
            </ul>
            {plan.warnings.map((w, n) => <p key={n} className="mt-1 flex gap-1.5 text-xs text-amber-700 dark:text-amber-400"><SeverityIcon severity="warning" className="size-3.5" />{w}</p>)}
            <div className="mt-2 flex gap-1.5">
              <Button size="sm" disabled={!accepted.length} data-testid="accept-plan" onClick={() => { useStore.getState().replaceDesign(applyPlan(useStore.getState().designs[useStore.getState().mode], accepted), `${accepted.length} subnet${accepted.length === 1 ? '' : 's'} allocated`); setRows([blank()]); setRejected(new Set()) }}><Check /> Accept {accepted.length} allocation{accepted.length === 1 ? '' : 's'}</Button>
              <Button size="sm" variant="outline" onClick={() => { setRows([blank()]); setRejected(new Set()) }}><X /> Reject all</Button>
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">Accepted subnets can be edited, split, merged or deleted afterwards.</p>
          </>
        )}
      </section>
    </div>
  )
}
