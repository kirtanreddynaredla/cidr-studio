import { Table2, GitBranch, Map as MapIcon } from 'lucide-react'
import { LeftPanel } from '@/components/panels/LeftPanel'
import { AutoAllocate } from '@/components/panels/AutoAllocate'
import { FreeExplorer } from '@/components/panels/FreeExplorer'
import { Properties } from '@/components/panels/Properties'
import { ValidationPanel } from '@/components/panels/ValidationPanel'
import { Welcome } from '@/components/Welcome'
import { MapView } from '@/components/views/MapView'
import { TableView } from '@/components/views/TableView'
import { TreeView } from '@/components/views/TreeView'
import { cn } from '@/lib/utils'
import { type Dock, type View, useStore } from '@/store/store'

const VIEWS: { id: View; label: string; icon: typeof MapIcon }[] = [
  { id: 'map', label: 'Proportional map', icon: MapIcon },
  { id: 'tree', label: 'Hierarchy', icon: GitBranch },
  { id: 'table', label: 'Allocation table', icon: Table2 },
]

export function Workbench() {
  const view = useStore((s) => s.view)
  const dock = useStore((s) => s.dock)
  const issues = useStore((s) => s.evaluation.issues)
  const freeCount = useStore((s) => s.evaluation.free.length)
  const { setView, setDock } = useStore.getState()
  const errors = issues.filter((i) => i.severity === 'error').length
  const docks: { id: Dock; label: string; badge?: string }[] = [
    { id: 'free', label: 'Free CIDR finder', badge: String(freeCount) },
    { id: 'auto', label: 'Auto allocate' },
    { id: 'validation', label: 'Validation & recommendations', badge: issues.length ? String(issues.length) : undefined },
  ]
  return (
    <div className="grid flex-none grid-cols-1 lg:min-h-0 lg:flex-1 lg:grid-cols-[17.5rem_minmax(0,1fr)] xl:grid-cols-[18.5rem_minmax(0,1fr)_21rem] lg:grid-rows-[minmax(0,1fr)] print:hidden">
      <aside aria-label="Network" className="order-2 min-h-0 border-t bg-card lg:order-none lg:border-r lg:border-b-0"><LeftPanel /></aside>

      <section aria-label="Designer" className="order-1 flex min-h-0 flex-col lg:order-none">
        <Welcome />
        <div className="flex items-center gap-1 border-b px-3 py-1.5" role="tablist" aria-label="Views">
          {VIEWS.map((v, i) => (
            <button key={v.id} role="tab" aria-selected={view === v.id} data-testid={`view-${v.id}`} title={`Alt+${i + 1}`} onClick={() => setView(v.id)} className={cn('inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm', view === v.id ? 'bg-accent font-medium' : 'text-muted-foreground hover:bg-muted')}>
              <v.icon className="size-4" />{v.label}
            </button>
          ))}
          {errors ? <span className="ml-auto rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive" role="status">{errors} error{errors === 1 ? '' : 's'}</span> : null}
        </div>
        <div className="h-[26rem] min-h-0 flex-none lg:h-auto lg:flex-[3_1_0%]">
          {view === 'map' ? <MapView /> : view === 'tree' ? <TreeView /> : <TableView />}
        </div>
        <div className="flex h-[22rem] min-h-0 flex-none flex-col border-t lg:h-auto lg:flex-[2_1_0%]">
          <div className="flex gap-1 border-b px-3 py-1" role="tablist" aria-label="Tools">
            {docks.map((d) => (
              <button key={d.id} role="tab" aria-selected={dock === d.id} data-testid={`dock-${d.id}`} onClick={() => setDock(d.id)} className={cn('rounded-md px-2.5 py-1 text-sm', dock === d.id ? 'bg-accent font-medium' : 'text-muted-foreground hover:bg-muted')}>
                {d.label}{d.badge ? <span className="ml-1.5 rounded-full bg-muted px-1.5 text-[11px] tabular-nums">{d.badge}</span> : null}
              </button>
            ))}
          </div>
          <div tabIndex={0} role="region" aria-label="Tool panel" className="min-h-0 flex-1 overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-ring">{dock === 'free' ? <FreeExplorer /> : dock === 'auto' ? <AutoAllocate /> : <ValidationPanel />}</div>
        </div>
      </section>

      <aside aria-label="Properties" className="order-3 min-h-0 overflow-y-auto border-t bg-card lg:col-span-2 lg:max-h-72 xl:col-span-1 xl:max-h-none xl:border-t-0 xl:border-l"><Properties /></aside>
    </div>
  )
}
