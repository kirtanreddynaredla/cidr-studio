import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react'
import type { ReactElement, ReactNode, SelectHTMLAttributes } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

export function Tip({ label, children }: { label: ReactNode; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export function NativeSelect({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={cn(
        'h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30 [&>option]:bg-popover [&>option]:text-popover-foreground',
        className,
      )}
    />
  )
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn('flex flex-col gap-1 text-xs font-medium text-muted-foreground', className)}>
      <span>{label}</span>
      {children}
      {hint ? <span className="font-normal text-[11px] leading-snug">{hint}</span> : null}
    </label>
  )
}

export function Stat({ label, value, sub, tone, className, compact }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'good' | 'warn' | 'bad'; className?: string; compact?: boolean }) {
  return (
    <div className={cn('rounded-lg border bg-card', compact ? 'px-2.5 py-1.5' : 'px-3 py-2', className)}>
      <div className="truncate text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={cn('font-semibold tabular-nums leading-tight', compact ? 'text-base' : 'text-lg', tone === 'bad' && 'text-destructive', tone === 'warn' && 'text-amber-700 dark:text-amber-400', tone === 'good' && 'text-emerald-700 dark:text-emerald-400')}>{value}</div>
      {sub ? <div className="truncate text-[11px] text-muted-foreground">{sub}</div> : null}
    </div>
  )
}

export function SeverityIcon({ severity, className }: { severity: 'error' | 'warning' | 'info' | 'success'; className?: string }) {
  const cls = cn('size-4 shrink-0', className)
  if (severity === 'error') return <XCircle className={cn(cls, 'text-destructive')} aria-label="Error" />
  if (severity === 'warning') return <AlertTriangle className={cn(cls, 'text-amber-500')} aria-label="Warning" />
  if (severity === 'success') return <CheckCircle2 className={cn(cls, 'text-emerald-500')} aria-label="OK" />
  return <Info className={cn(cls, 'text-sky-500')} aria-label="Info" />
}

export function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('font-mono text-[0.8em] tabular-nums', className)}>{children}</span>
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{children}</h3>
      {right}
    </div>
  )
}
