import { BarChart3, Cloud, Download, FileUp, FolderOpen, HelpCircle, Moon, Network, Redo2, Save, Share2, Sun, Undo2, Waypoints } from 'lucide-react'
import { Tip } from '@/components/common'
import { Button } from '@/components/ui/button'
import { downloadExcel } from '@/lib/exporters'
import { cn } from '@/lib/utils'
import { saveProject, useStore } from '@/store/store'

export function saveCurrent() {
  const st = useStore.getState()
  const d = st.designs[st.mode]
  try {
    saveProject(d.name, d)
    st.notify('success', `Saved “${d.name}” in this browser`)
  } catch {
    st.notify('error', 'Could not save: browser storage is unavailable or full. Download a JSON backup instead.')
  }
}

export function TopBar() {
  const page = useStore((s) => s.page)
  const mode = useStore((s) => s.mode)
  const theme = useStore((s) => s.theme)
  const canUndo = useStore((s) => s.history[s.mode].past.length > 0)
  const canRedo = useStore((s) => s.history[s.mode].future.length > 0)
  const name = useStore((s) => s.designs[s.mode].name)
  const { setMode, setPage, undo, redo, toggleTheme, openDialog } = useStore.getState()
  const active = page === 'workbench' ? mode : page
  const nav = [
    { id: 'standard', label: 'Standard Mode', icon: Network, go: () => { setMode('standard'); setPage('workbench') } },
    { id: 'aws', label: 'AWS Mode', icon: Cloud, go: () => { setMode('aws'); setPage('workbench') } },
    { id: 'analysis', label: 'Network Analysis', icon: BarChart3, go: () => setPage('analysis') },
    { id: 'io', label: 'Import / Export', icon: FileUp, go: () => setPage('io') },
  ] as const
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b bg-card px-3 py-2 print:hidden">
      <div className="flex items-center gap-2">
        <span className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground"><Waypoints className="size-5" /></span>
        <div className="leading-tight">
          <div className="text-sm font-semibold">Visual Subnet Planner</div>
          <div className="max-w-48 truncate text-[11px] text-muted-foreground" title={name}>{name}</div>
        </div>
      </div>
      <nav className="flex flex-wrap gap-1" role="tablist" aria-label="Primary">
        {nav.map((n) => (
          <button key={n.id} role="tab" aria-selected={active === n.id} data-testid={`nav-${n.id}`} onClick={n.go} className={cn('inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors', active === n.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
            <n.icon className="size-4" /> {n.label}
          </button>
        ))}
      </nav>
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <Tip label="Undo (Ctrl+Z)"><Button size="icon" variant="outline" aria-label="Undo" disabled={!canUndo} onClick={undo} data-testid="undo"><Undo2 /></Button></Tip>
        <Tip label="Redo (Ctrl+Shift+Z)"><Button size="icon" variant="outline" aria-label="Redo" disabled={!canRedo} onClick={redo} data-testid="redo"><Redo2 /></Button></Tip>
        <Tip label="Open a saved project"><Button size="sm" variant="outline" onClick={() => openDialog({ type: 'load' })}><FolderOpen /> Open</Button></Tip>
        <Tip label="Save locally (Ctrl+S)"><Button size="sm" variant="outline" onClick={saveCurrent} data-testid="save"><Save /> Save</Button></Tip>
        <Tip label="Create a shareable link"><Button size="sm" variant="outline" onClick={() => openDialog({ type: 'share' })} data-testid="share"><Share2 /> Share</Button></Tip>
        <Tip label="Download the workbook (Ctrl+E)"><Button size="sm" onClick={downloadExcel} data-testid="download-excel"><Download /> DOWNLOAD EXCEL</Button></Tip>
        <Tip label="Toggle light / dark"><Button size="icon" variant="ghost" aria-label="Toggle theme" onClick={toggleTheme} data-testid="theme">{theme === 'dark' ? <Sun /> : <Moon />}</Button></Tip>
        <Tip label="Keyboard shortcuts (?)"><Button size="icon" variant="ghost" aria-label="Keyboard shortcuts" onClick={() => openDialog({ type: 'help' })}><HelpCircle /></Button></Tip>
      </div>
    </header>
  )
}
