import { X } from 'lucide-react'
import { useEffect } from 'react'
import { ContextMenu } from '@/components/ContextMenu'
import { Dialogs } from '@/components/dialogs/Dialogs'
import { AnalysisPage } from '@/components/pages/AnalysisPage'
import { ImportExportPage } from '@/components/pages/ImportExportPage'
import { PrintSheet } from '@/components/PrintSheet'
import { saveCurrent, TopBar } from '@/components/TopBar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Workbench } from '@/components/Workbench'
import { decodeShare } from '@/engine/io'
import { addAllocation } from '@/engine/ops'
import { actionsFor } from '@/lib/actions'
import { downloadExcel } from '@/lib/exporters'
import { cn } from '@/lib/utils'
import { selectedCidr, useStore } from '@/store/store'

function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null
  if (!el) return false
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable
}

function useShortcuts() {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const st = useStore.getState()
      const mod = e.ctrlKey || e.metaKey
      const typing = isTyping(e.target)
      if (st.dialog) return
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); saveCurrent(); return }
      if (mod && e.key.toLowerCase() === 'e') { e.preventDefault(); void downloadExcel(); return }
      if (typing) { if (e.key === 'Escape') (e.target as HTMLElement).blur(); return }
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) st.redo(); else st.undo(); return }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); st.redo(); return }
      if (mod || e.altKey) {
        if (e.altKey && ['1', '2', '3'].includes(e.key)) { e.preventDefault(); st.setView((['map', 'tree', 'table'] as const)[Number(e.key) - 1]) }
        return
      }
      if (e.key === '/') { e.preventDefault(); document.getElementById('search-input')?.focus(); return }
      if (e.key === '?') { st.openDialog({ type: 'help' }); return }
      if (e.key === 'Escape') { st.closeMenu(); st.select(null); return }
      if (st.page !== 'workbench' || !st.selection) return
      const run = (id: string) => { const a = actionsFor(st.selection).find((x) => x.id === id); if (a && !a.disabled) { e.preventDefault(); a.run() } }
      if (e.key === '2') run('split-1')
      else if (e.key === '4') run('split-2')
      else if (e.key === '8') run('split-3')
      else if (e.key.toLowerCase() === 'm') run('merge')
      else if (e.key.toLowerCase() === 'a') {
        const c = selectedCidr(st)
        if (st.selection.type === 'block' && c) { e.preventDefault(); st.apply(addAllocation(st.designs[st.mode], `${st.selection.cidr}`), `Allocated ${st.selection.cidr}`) }
      } else if (e.key === 'Delete' || e.key === 'Backspace') run('delete')
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])
}

/** Load a design from `#d=` share links, after asking. */
function useShareLink() {
  useEffect(() => {
    const m = /^#d=(.+)$/.exec(location.hash)
    if (!m) return
    void decodeShare(m[1]).then((r) => {
      const st = useStore.getState()
      history.replaceState(null, '', location.pathname + location.search)
      if (!r.ok) return st.notify('error', r.error)
      st.openDialog({
        type: 'confirm',
        title: 'Open shared design?',
        body: `This link contains the ${r.design.mode === 'aws' ? 'AWS' : 'Standard'} design “${r.design.name}” (${r.design.allocations.length} subnets). It will replace the current ${r.design.mode} design; you can undo this.`,
        confirmLabel: 'Open design',
        onConfirm: () => st.loadDesign(r.design, `Opened “${r.design.name}”`),
      })
    })
  }, [])
}

function Toasts() {
  const toasts = useStore((s) => s.toasts)
  const dismiss = useStore((s) => s.dismissToast)
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-80 flex-col gap-2 print:hidden" aria-live="polite" role="status">
      {toasts.map((t) => (
        <div key={t.id} data-testid="toast" data-kind={t.kind} className={cn('pointer-events-auto flex items-start gap-2 rounded-lg border bg-popover p-3 text-sm shadow-lg animate-in fade-in slide-in-from-bottom-2', t.kind === 'error' && 'border-destructive/50', t.kind === 'success' && 'border-emerald-500/40')}>
          <span className="flex-1">{t.text}</span>
          <button type="button" aria-label="Dismiss notification" onClick={() => dismiss(t.id)}><X className="size-4" /></button>
        </div>
      ))}
    </div>
  )
}

export default function App() {
  const page = useStore((s) => s.page)
  useShortcuts()
  useShareLink()
  return (
    <TooltipProvider delay={300}>
      <div className="flex h-dvh min-h-0 flex-col bg-background text-foreground">
        <TopBar />
        <main className="flex min-h-0 flex-1 flex-col overflow-auto lg:overflow-hidden print:hidden">
          {page === 'workbench' ? <Workbench /> : page === 'analysis' ? <AnalysisPage /> : <ImportExportPage />}
        </main>
        <PrintSheet />
        <ContextMenu />
        <Dialogs />
        <Toasts />
      </div>
    </TooltipProvider>
  )
}
