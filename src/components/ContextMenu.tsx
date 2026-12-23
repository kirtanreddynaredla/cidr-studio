import { useEffect, useRef } from 'react'
import { actionsFor } from '@/lib/actions'
import { cn } from '@/lib/utils'
import { useStore } from '@/store/store'

/** Lightweight context menu that works for SVG blocks, tree rows and table rows alike. */
export function ContextMenu() {
  const menu = useStore((s) => s.menu)
  const close = useStore((s) => s.closeMenu)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close() }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, true)
    ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', close, true)
    }
  }, [menu, close])
  if (!menu) return null
  const actions = actionsFor(menu.target)
  if (actions.length === 0) return null
  const x = Math.min(menu.x, window.innerWidth - 250)
  const y = Math.min(menu.y, window.innerHeight - actions.length * 32 - 16)
  return (
    <div ref={ref} role="menu" aria-label="Subnet actions" data-testid="context-menu" style={{ left: x, top: y }} className="fixed z-50 min-w-56 rounded-lg border bg-popover p-1 text-sm text-popover-foreground shadow-lg">
      {actions.map((a, i) => (
        <div key={a.id}>
          {i > 0 && a.group !== actions[i - 1].group ? <div role="separator" className="my-1 h-px bg-border" /> : null}
          <button
            type="button"
            role="menuitem"
            disabled={!!a.disabled}
            title={a.disabled}
            onClick={() => { close(); a.run() }}
            className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:bg-accent disabled:cursor-not-allowed disabled:opacity-45', a.danger && 'text-red-700 dark:text-red-300')}
          >
            <a.icon className="size-4" /> {a.label}
          </button>
        </div>
      ))}
    </div>
  )
}
