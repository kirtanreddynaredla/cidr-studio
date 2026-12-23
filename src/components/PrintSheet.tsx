import { cidrToString } from '@/engine/cidr'
import { fmtInt, fmtPct } from '@/lib/format'
import { useStore } from '@/store/store'

/** Print-friendly layout: hidden on screen, the only thing shown when printing. */
export function PrintSheet() {
  const ev = useStore((s) => s.evaluation)
  const s = ev.summary
  const aws = ev.design.mode === 'aws'
  const rows = [...ev.allocations].sort((a, b) => (a.cidr?.start ?? Infinity) - (b.cidr?.start ?? Infinity))
  return (
    <div className="hidden p-6 text-[11px] text-black print:block" data-testid="print-sheet">
      <h1 className="text-lg font-bold">{ev.design.name}</h1>
      <p>{aws ? `AWS VPC ${ev.design.vpcName}` : 'Standard IPv4'} · Parent {ev.design.parents.join(', ')} · {fmtInt(s.totalAddresses)} addresses · {fmtPct(s.utilization)} allocated · printed {new Date().toLocaleString()}</p>
      <h2 className="mt-3 font-semibold">Allocations</h2>
      <table className="w-full border-collapse"><thead><tr>{['Name', 'CIDR', 'Range', 'Total', aws ? 'AWS assignable' : 'Usable', 'Purpose', 'AZ', 'Owner'].map((h) => <th key={h} className="border-b border-black p-1 text-left">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.alloc.id}><td className="p-1">{r.alloc.customName ? `${r.alloc.customName} (${r.alloc.name})` : r.alloc.name}</td><td className="p-1 font-mono">{r.alloc.cidr}</td><td className="p-1 font-mono">{r.info ? `${r.info.first}–${r.info.last}` : ''}</td><td className="p-1">{r.info ? fmtInt(r.info.total) : ''}</td><td className="p-1">{r.info ? fmtInt(aws ? r.info.awsAssignable : r.info.usable) : ''}</td><td className="p-1">{r.alloc.purpose}</td><td className="p-1">{r.alloc.az}</td><td className="p-1">{r.alloc.owner}</td></tr>)}</tbody></table>
      <h2 className="mt-3 font-semibold">Free CIDR ranges</h2>
      <p className="font-mono">{ev.free.length ? ev.free.map((f) => cidrToString(f.cidr)).join('  ·  ') : 'None'}</p>
      {ev.issues.length ? <><h2 className="mt-3 font-semibold">Validation</h2><ul className="list-disc pl-4">{ev.issues.map((i, n) => <li key={n}>{i.message}</li>)}</ul></> : null}
    </div>
  )
}
