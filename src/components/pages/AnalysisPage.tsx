import { CheckCircle2, ShieldAlert } from 'lucide-react'
import { Mono, SectionTitle, Stat } from '@/components/common'
import { ValidationPanel } from '@/components/panels/ValidationPanel'
import { byAz, byPurpose, type Distribution } from '@/engine/analysis'
import { cidrToString } from '@/engine/cidr'
import { fmtInt, fmtPct } from '@/lib/format'
import { useStore } from '@/store/store'

function Bars({ title, data, total, empty }: { title: string; data: Distribution[]; total: number; empty: string }) {
  const max = Math.max(1, ...data.map((d) => d.addresses))
  return (
    <section className="rounded-lg border bg-card p-3" aria-label={title}>
      <SectionTitle>{title}</SectionTitle>
      {data.length === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : (
        <ul className="space-y-2">
          {data.map((d) => (
            <li key={d.label} className="text-xs">
              <div className="mb-0.5 flex justify-between gap-2"><span className="truncate font-medium">{d.label}</span><span className="tabular-nums text-muted-foreground">{d.count} subnet{d.count === 1 ? '' : 's'} · {fmtInt(d.addresses)} addr · {fmtPct(total ? d.addresses / total : 0)}</span></div>
              <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${(d.addresses / max) * 100}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function AnalysisPage() {
  const ev = useStore((s) => s.evaluation)
  const s = ev.summary
  const aws = ev.design.mode === 'aws'
  const overlaps = ev.issues.filter((i) => i.category === 'overlap').length
  const outOfRange = ev.allocations.filter((a) => a.status === 'out-of-range').length
  const invalid = ev.allocations.filter((a) => a.status === 'invalid').length
  const f = s.fragmentation
  return (
    <div tabIndex={0} role="region" aria-label="Network analysis" className="mx-auto w-full max-w-6xl space-y-4 overflow-auto p-4 outline-none" data-testid="analysis-page">
      <div>
        <h1 className="text-xl font-semibold">Network analysis</h1>
        <p className="text-sm text-muted-foreground">Analysing <b>{ev.design.name}</b> ({aws ? 'AWS VPC' : 'Standard IPv4'} · {ev.design.parents.join(', ')}). Every figure is derived from the current allocations.</p>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Stat label="Parent address space" value={fmtInt(s.totalAddresses)} sub={ev.design.parents.join(', ')} />
        <Stat label="Allocated" value={fmtInt(s.allocatedAddresses)} sub={`${fmtPct(s.utilization)} of space`} />
        <Stat label="Free" value={fmtInt(s.freeAddresses)} sub={`${fmtPct(s.totalAddresses ? s.freeAddresses / s.totalAddresses : 0)} of space`} />
        <Stat label="Allocated subnets" value={fmtInt(s.allocatedCount)} />
        <Stat label="Free CIDR blocks" value={fmtInt(s.freeBlockCount)} />
        <Stat label="Largest free block" value={s.largestFree ? <Mono className="text-base">{s.largestFree.text}</Mono> : '—'} sub={s.largestFree ? `${fmtInt(s.largestFree.total)} addresses` : undefined} />
        <Stat label="Smallest allocation" value={s.smallestAllocated ? <Mono className="text-base">/{s.smallestAllocated.prefix}</Mono> : '—'} sub={s.smallestAllocated ? `${fmtInt(2 ** (32 - s.smallestAllocated.prefix))} addresses` : undefined} />
        <Stat label="Fragmentation" value={f.band === 'none' ? 'n/a' : `${f.band[0].toUpperCase()}${f.band.slice(1)} · ${f.score.toFixed(2)}`} tone={f.band === 'high' ? 'bad' : f.band === 'moderate' ? 'warn' : f.band === 'low' ? 'good' : undefined} />
      </div>

      <section className="rounded-lg border bg-card p-3 text-sm" aria-label="Fragmentation definition">
        <SectionTitle>How fragmentation is measured</SectionTitle>
        <p>Fragmentation = 1 − (largest free CIDR block ÷ total free addresses). <b>0</b> means all free space is one block; values approaching <b>1</b> mean free space is scattered in many small blocks. Bands: low &lt; 0.25, moderate 0.25–0.60, high ≥ 0.60.</p>
        <p className="mt-1 text-muted-foreground">Now: {f.explanation}{s.largestFree ? ` Largest free block ${s.largestFree.text} = ${fmtInt(s.largestFree.total)} of ${fmtInt(s.freeAddresses)} free addresses.` : ''}</p>
      </section>

      <div className="grid gap-3 md:grid-cols-3" aria-label="Validation checks">
        {[
          { label: 'Overlap validation', bad: overlaps, ok: 'No overlapping allocations', fail: `${overlaps} overlap${overlaps === 1 ? '' : 's'} found` },
          { label: 'Out-of-parent-range validation', bad: outOfRange, ok: 'All allocations are inside the parent', fail: `${outOfRange} allocation${outOfRange === 1 ? '' : 's'} outside the parent` },
          { label: 'CIDR validity', bad: invalid, ok: 'All CIDRs are valid and aligned', fail: `${invalid} invalid allocation${invalid === 1 ? '' : 's'}` },
        ].map((c) => (
          <div key={c.label} className="flex items-start gap-2 rounded-lg border bg-card p-3 text-sm" data-testid={`check-${c.label}`}>
            {c.bad ? <ShieldAlert className="mt-0.5 size-5 text-destructive" /> : <CheckCircle2 className="mt-0.5 size-5 text-emerald-500" />}
            <div><div className="font-medium">{c.label}</div><div className={c.bad ? 'text-destructive' : 'text-muted-foreground'}>{c.bad ? c.fail : c.ok}</div></div>
          </div>
        ))}
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <Bars title="Subnets by purpose" data={byPurpose(ev)} total={s.allocatedAddresses} empty="No allocated subnets yet." />
        <Bars title="Subnets by Availability Zone" data={byAz(ev)} total={s.allocatedAddresses} empty="No allocated subnets yet." />
      </div>

      <section className="rounded-lg border bg-card" aria-label="Findings and recommendations"><ValidationPanel /></section>
      {s.hostUtilization.subnetsReporting ? <p className="text-sm text-muted-foreground">Host data reported for {s.hostUtilization.subnetsReporting} subnet(s): {fmtInt(s.hostUtilization.inUse)} of {fmtInt(s.hostUtilization.capacity)} host addresses used ({fmtInt(s.hostUtilization.unused)} unused inside allocated subnets).</p> : null}
      {ev.free.length ? <p className="text-xs text-muted-foreground">Free blocks: {ev.free.slice(0, 12).map((x) => cidrToString(x.cidr)).join(', ')}{ev.free.length > 12 ? ` … (+${ev.free.length - 12} more)` : ''}</p> : null}
    </div>
  )
}
