import { Rocket, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EXAMPLES } from '@/lib/examples'
import { useStore } from '@/store/store'

export function Welcome() {
  const mode = useStore((s) => s.mode)
  const empty = useStore((s) => s.designs[s.mode].allocations.length === 0)
  const dismissed = useStore((s) => s.welcomeDismissed)
  const { loadDesign, dismissWelcome, setDock, split, select } = useStore.getState()
  if (!empty || dismissed) return null
  const parent = useStore.getState().evaluation.parents[0]?.cidr
  return (
    <div className="border-b bg-primary/5 px-3 py-2 text-sm" data-testid="welcome">
      <div className="flex items-start gap-2">
        <Rocket className="mt-0.5 size-4 shrink-0 text-primary" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <p><b>Start planning:</b> pick the parent network on the left, then <b>split</b> it, <b>allocate</b> a free range, or use <b>Auto allocate</b>. Or load an example:</p>
          <div className="flex flex-wrap gap-1.5">
            {EXAMPLES.filter((e) => e.mode === mode).map((e) => (
              <Button key={e.id} size="sm" variant="outline" title={e.description} data-testid={`example-${e.id}`} onClick={() => loadDesign(e.build(), `Loaded example “${e.title}”`)}>{e.title}</Button>
            ))}
            {parent && parent.prefix < (mode === 'aws' ? 27 : 31) ? <Button size="sm" variant="secondary" data-testid="quick-split" onClick={() => { select({ type: 'block', cidr: `${useStore.getState().evaluation.parents[0].text}` }); split(parent, Math.min(parent.prefix + 1, 32)) }}>Split into two</Button> : null}
            <Button size="sm" variant="secondary" onClick={() => setDock('auto')}>Open Auto allocate</Button>
          </div>
        </div>
        <Button size="icon-xs" variant="ghost" aria-label="Dismiss" onClick={dismissWelcome}><X /></Button>
      </div>
    </div>
  )
}
