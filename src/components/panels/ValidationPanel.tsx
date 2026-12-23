import { recommendations } from '@/engine/analysis'
import { SeverityIcon } from '@/components/common'
import { useStore } from '@/store/store'

export function ValidationPanel({ showRecommendations = true }: { showRecommendations?: boolean }) {
  const ev = useStore((s) => s.evaluation)
  const { select } = useStore.getState()
  const recs = recommendations(ev)
  return (
    <div className="grid gap-4 overflow-auto p-3 md:grid-cols-2" data-testid="validation-panel">
      <section aria-label="Validation results">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Validation ({ev.issues.length})</h3>
        {ev.issues.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400"><SeverityIcon severity="success" /> No overlaps, invalid CIDRs, out-of-range or rule violations.</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {ev.issues.map((i, n) => (
              <li key={n} className="flex gap-2">
                <SeverityIcon severity={i.severity} className="mt-0.5" />
                {i.allocIds?.[0] ? <button type="button" className="text-left hover:underline" onClick={() => select({ type: 'alloc', id: i.allocIds![0] })}>{i.message}</button> : <span>{i.message}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
      {showRecommendations ? (
        <section aria-label="Recommendations">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recommendations</h3>
          <ul className="space-y-1.5 text-sm">
            {recs.map((r, n) => <li key={n} className="flex gap-2"><SeverityIcon severity={r.severity} className="mt-0.5" /><span>{r.text}</span></li>)}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
