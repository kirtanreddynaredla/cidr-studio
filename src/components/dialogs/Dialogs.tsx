import { Copy, Download, FolderOpen, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Field, Mono, NativeSelect } from '@/components/common'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { type Cidr, cidrToString, parseCidr, splitCount } from '@/engine/cidr'
import { SHARE_URL_WARNING_LENGTH } from '@/engine/io'
import { addAllocation } from '@/engine/ops'
import { AWS_MAX_PREFIX } from '@/engine/rules'
import { buildShareUrl } from '@/lib/exporters'
import { copyText, fmtInt } from '@/lib/format'
import { deleteProject, listProjects, useStore, type SavedProject } from '@/store/store'

export function Dialogs() {
  const dialog = useStore((s) => s.dialog)
  const close = useStore((s) => s.closeDialog)
  if (!dialog) return null
  switch (dialog.type) {
    case 'confirm':
      return (
        <AlertDialog open onOpenChange={(o) => !o && close()}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{dialog.title}</AlertDialogTitle>
              <AlertDialogDescription>{dialog.body}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction variant={dialog.destructive ? 'destructive' : 'default'} data-testid="confirm-ok" onClick={() => { close(); dialog.onConfirm() }}>{dialog.confirmLabel}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )
    case 'split-custom':
      return <SplitDialog cidrText={dialog.cidr} />
    case 'allocate':
      return <AllocateDialog cidrText={dialog.cidr} prefix={dialog.prefix} />
    case 'share':
      return <ShareDialog />
    case 'load':
      return <LoadDialog />
    case 'help':
      return <HelpDialog />
    default:
      return null
  }
}

function useBlock(text: string): Cidr | null {
  const r = parseCidr(text)
  return r.ok ? r.value : null
}

function SplitDialog({ cidrText }: { cidrText: string }) {
  const close = useStore((s) => s.closeDialog)
  const design = useStore((s) => s.designs[s.mode])
  const block = useBlock(cidrText)
  const max = design.mode === 'aws' ? AWS_MAX_PREFIX : 32
  const [prefix, setPrefix] = useState(block ? Math.min(block.prefix + 4, max) : 24)
  if (!block) return null
  const options = Array.from({ length: max - block.prefix }, (_, i) => block.prefix + 1 + i)
  const n = splitCount(block, prefix)
  const tooMany = n > 4096
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Split {cidrText}</DialogTitle>
          <DialogDescription>Divide this block into equal subnets of the prefix you choose.</DialogDescription>
        </DialogHeader>
        <Field label="New prefix length">
          <NativeSelect aria-label="New prefix length" data-testid="split-prefix" value={prefix} onChange={(e) => setPrefix(Number(e.target.value))}>
            {options.map((p) => <option key={p} value={p}>/{p} ({fmtInt(2 ** (32 - p))} addresses each)</option>)}
          </NativeSelect>
        </Field>
        <p className="text-sm" data-testid="split-summary">{tooMany ? <span className="text-destructive">{fmtInt(n)} subnets is over the limit of 4,096. Choose a shorter prefix.</span> : <>Creates <b>{fmtInt(n)}</b> × <Mono>/{prefix}</Mono> subnets.</>}</p>
        <DialogFooter>
          <Button variant="outline" onClick={close}>Cancel</Button>
          <Button disabled={tooMany} data-testid="split-ok" onClick={() => { close(); useStore.getState().split(block, prefix) }}>Split</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function AllocateDialog({ cidrText, prefix: initial }: { cidrText: string; prefix?: number }) {
  const close = useStore((s) => s.closeDialog)
  const design = useStore((s) => s.designs[s.mode])
  const block = useBlock(cidrText)
  const max = design.mode === 'aws' ? AWS_MAX_PREFIX : 32
  const min = block ? Math.max(block.prefix, design.mode === 'aws' ? 16 : 0) : 0
  const [prefix, setPrefix] = useState(Math.min(Math.max(initial ?? (block?.prefix ?? 24), min), max))
  const [name, setName] = useState('')
  if (!block) return null
  const target: Cidr = { start: block.start, prefix }
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Allocate within {cidrText}</DialogTitle>
          <DialogDescription>Reserve one subnet at the start of this free range. The remainder stays free.</DialogDescription>
        </DialogHeader>
        <Field label="Subnet size">
          <NativeSelect aria-label="Subnet prefix" data-testid="allocate-prefix" value={prefix} onChange={(e) => setPrefix(Number(e.target.value))}>
            {Array.from({ length: max - min + 1 }, (_, i) => min + i).map((p) => <option key={p} value={p}>/{p} ({fmtInt(2 ** (32 - p))} addresses)</option>)}
          </NativeSelect>
        </Field>
        <Field label="Name (optional)"><Input aria-label="Subnet name" value={name} onChange={(e) => setName(e.target.value)} placeholder="auto-generated if empty" /></Field>
        <p className="text-sm">Will allocate <Mono>{cidrToString(target)}</Mono>.</p>
        <DialogFooter>
          <Button variant="outline" onClick={close}>Cancel</Button>
          <Button data-testid="allocate-ok" onClick={() => { const st = useStore.getState(); close(); st.apply(addAllocation(st.designs[st.mode], cidrToString(target), { name }), `Allocated ${cidrToString(target)}`) }}>Allocate</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ShareSection() {
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const notify = useStore((s) => s.notify)
  const design = useStore((s) => s.designs[s.mode])
  useEffect(() => setUrl(null), [design])
  const generate = async () => {
    setBusy(true)
    try { setUrl(await buildShareUrl()) } catch (e) { notify('error', `Could not create link: ${(e as Error).message}`) } finally { setBusy(false) }
  }
  return (
    <div className="space-y-2 text-sm">
      <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs" role="note">
        <b>Privacy:</b> a share link contains your entire design (CIDRs, names, owners, notes) encoded in the URL. Anyone who has the link can decode and read it. Nothing is uploaded: the data lives only in the link itself.
      </p>
      {url ? (
        <>
          <Input readOnly aria-label="Share URL" value={url} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} data-testid="share-url" />
          {url.length > SHARE_URL_WARNING_LENGTH ? <p className="text-xs text-amber-700 dark:text-amber-400">This link is {fmtInt(url.length)} characters long; some chat tools and browsers truncate very long URLs. Prefer a JSON backup.</p> : null}
          <Button size="sm" onClick={async () => notify((await copyText(url)) ? 'success' : 'error', 'Share link copied')}><Copy /> Copy link</Button>
        </>
      ) : (
        <Button size="sm" onClick={generate} disabled={busy} data-testid="generate-share"><Copy /> Generate share link</Button>
      )}
    </div>
  )
}

function ShareDialog() {
  const close = useStore((s) => s.closeDialog)
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Share this design</DialogTitle><DialogDescription>Create a link that restores the current design in any browser.</DialogDescription></DialogHeader>
        <ShareSection />
      </DialogContent>
    </Dialog>
  )
}

function LoadDialog() {
  const close = useStore((s) => s.closeDialog)
  const [list, setList] = useState<SavedProject[]>(() => listProjects())
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Open a saved project</DialogTitle><DialogDescription>Projects are stored in this browser only.</DialogDescription></DialogHeader>
        {list.length === 0 ? <p className="text-sm text-muted-foreground">No saved projects yet. Use Save to keep the current design.</p> : (
          <ul className="max-h-72 divide-y overflow-auto rounded-md border text-sm">
            {list.map((p) => (
              <li key={p.name} className="flex items-center gap-2 px-3 py-2" data-testid={`project-${p.name}`}>
                <div className="min-w-0 flex-1"><div className="truncate font-medium">{p.name}</div><div className="text-xs text-muted-foreground">{p.design.mode === 'aws' ? 'AWS' : 'Standard'} · {p.design.allocations.length} subnets · saved {new Date(p.savedAt).toLocaleString()}</div></div>
                <Button size="sm" variant="outline" onClick={() => { close(); useStore.getState().loadDesign(p.design, `Loaded “${p.name}”`) }}><FolderOpen /> Open</Button>
                <Button size="icon-sm" variant="ghost" aria-label={`Delete saved project ${p.name}`} onClick={() => { deleteProject(p.name); setList(listProjects()) }}><Trash2 /></Button>
              </li>
            ))}
          </ul>
        )}
        <DialogFooter><Button variant="outline" onClick={close}>Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export const SHORTCUTS: [string, string][] = [
  ['Ctrl + Z / Ctrl + Shift + Z', 'Undo / redo'],
  ['Ctrl + S', 'Save project locally'],
  ['Ctrl + E', 'Download Excel workbook'],
  ['/', 'Focus search'],
  ['2  4  8', 'Split selected block into 2 / 4 / 8'],
  ['M', 'Merge selected subnet with its sibling'],
  ['A', 'Allocate the selected free block'],
  ['Delete', 'Delete selected subnet (asks first)'],
  ['Alt + 1 / 2 / 3', 'Map / Tree / Table view'],
  ['Ctrl + scroll', 'Zoom the map'],
  ['Esc', 'Clear selection / close menu'],
  ['?', 'This help'],
]

function HelpDialog() {
  const close = useStore((s) => s.closeDialog)
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Keyboard shortcuts</DialogTitle><DialogDescription>Shortcuts are ignored while typing in a field.</DialogDescription></DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          {SHORTCUTS.map(([k, v]) => (<div key={k} className="contents"><dt><kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs">{k}</kbd></dt><dd>{v}</dd></div>))}
        </dl>
        <DialogFooter><Button variant="outline" onClick={close}><Download className="hidden" />Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
