import { create } from 'zustand'
import { type Cidr, cidrToString, parseCidr } from '@/engine/cidr'
import { type Evaluation, evaluate } from '@/engine/evaluate'
import { sanitizeDesign } from '@/engine/io'
import { type Design, emptyDesign } from '@/engine/model'
import type { Mode } from '@/engine/rules'
import type { OpResult } from '@/engine/ops'
import { joinInto, splitBlock } from '@/engine/ops'

export type Page = 'workbench' | 'analysis' | 'io'
export type View = 'map' | 'tree' | 'table'
export type Dock = 'free' | 'auto' | 'validation'
export type Selection = { type: 'alloc'; id: string } | { type: 'block'; cidr: string } | null

export type DialogState =
  | { type: 'split-custom'; cidr: string }
  | { type: 'allocate'; cidr: string; prefix?: number }
  | { type: 'confirm'; title: string; body: string; confirmLabel: string; destructive?: boolean; onConfirm: () => void }
  | { type: 'share' }
  | { type: 'save' }
  | { type: 'load' }
  | { type: 'help' }
  | null

export interface Toast {
  id: number
  kind: 'success' | 'error' | 'info'
  text: string
}

const MAX_HISTORY = 100
const STORAGE_KEY = 'vsp.workspace.v1'

interface History {
  past: Design[]
  future: Design[]
}

export interface State {
  mode: Mode
  page: Page
  designs: Record<Mode, Design>
  history: Record<Mode, History>
  selection: Selection
  view: View
  dock: Dock
  theme: 'light' | 'dark'
  collapsed: string[]
  focus: string | null
  zoom: number
  search: string
  prefixFilter: number | null
  dialog: DialogState
  toasts: Toast[]
  menu: { x: number; y: number; target: Selection } | null
  welcomeDismissed: boolean
  evaluation: Evaluation

  setMode: (m: Mode) => void
  setPage: (p: Page) => void
  setView: (v: View) => void
  setDock: (d: Dock) => void
  toggleTheme: () => void
  select: (s: Selection) => void
  toggleCollapsed: (cidr: string) => void
  setCollapsed: (list: string[]) => void
  setFocus: (cidr: string | null) => void
  setZoom: (z: number) => void
  setSearch: (s: string) => void
  setPrefixFilter: (p: number | null) => void
  openDialog: (d: DialogState) => void
  closeDialog: () => void
  openMenu: (x: number, y: number, target: Selection) => void
  closeMenu: () => void
  notify: (kind: Toast['kind'], text: string) => void
  dismissToast: (id: number) => void
  dismissWelcome: () => void

  /** Apply an operation result: pushes history on success, shows the error on failure. Returns success. */
  apply: (r: OpResult, successMessage?: string) => boolean
  /** Replace the active design (history is kept so it can be undone). */
  replaceDesign: (d: Design, message?: string) => void
  /** Replace the design of a mode and switch to it. */
  loadDesign: (d: Design, message?: string) => void
  edit: (fn: (d: Design) => Design) => void
  undo: () => void
  redo: () => void
  split: (cidr: Cidr, prefix: number) => void
  join: (cidr: Cidr) => void
}

function loadWorkspace(): Partial<Pick<State, 'mode' | 'designs' | 'theme' | 'welcomeDismissed' | 'view'>> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const data = JSON.parse(raw) as Record<string, unknown>
    const out: Partial<Pick<State, 'mode' | 'designs' | 'theme' | 'welcomeDismissed' | 'view'>> = {}
    const designs = data.designs as Record<string, unknown> | undefined
    if (designs) {
      const standard = sanitizeDesign(designs.standard)
      const aws = sanitizeDesign(designs.aws)
      out.designs = {
        standard: standard.ok && standard.design.mode === 'standard' ? standard.design : emptyDesign('standard'),
        aws: aws.ok && aws.design.mode === 'aws' ? aws.design : emptyDesign('aws'),
      }
    }
    if (data.mode === 'aws' || data.mode === 'standard') out.mode = data.mode
    if (data.theme === 'dark' || data.theme === 'light') out.theme = data.theme
    if (data.view === 'map' || data.view === 'tree' || data.view === 'table') out.view = data.view
    if (typeof data.welcomeDismissed === 'boolean') out.welcomeDismissed = data.welcomeDismissed
    return out
  } catch {
    return {}
  }
}

const saved = typeof localStorage === 'undefined' ? {} : loadWorkspace()
const initialTheme: 'light' | 'dark' =
  saved.theme ?? (typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')

const initialDesigns: Record<Mode, Design> = saved.designs ?? { standard: emptyDesign('standard'), aws: emptyDesign('aws') }
const initialMode: Mode = saved.mode ?? 'standard'

let toastId = 1

export const useStore = create<State>((set, get) => ({
  mode: initialMode,
  page: 'workbench',
  designs: initialDesigns,
  history: { standard: { past: [], future: [] }, aws: { past: [], future: [] } },
  selection: null,
  view: saved.view ?? 'map',
  dock: 'free',
  theme: initialTheme,
  collapsed: [],
  focus: null,
  zoom: 1,
  search: '',
  prefixFilter: null,
  dialog: null,
  toasts: [],
  menu: null,
  welcomeDismissed: saved.welcomeDismissed ?? false,
  evaluation: evaluate(initialDesigns[initialMode]),

  setMode: (mode) => set((s) => ({ mode, page: s.page === 'analysis' || s.page === 'io' ? s.page : 'workbench', selection: null, focus: null, collapsed: [], evaluation: evaluate(s.designs[mode]) })),
  setPage: (page) => set({ page }),
  setView: (view) => set({ view }),
  setDock: (dock) => set({ dock }),
  toggleTheme: () => set((s) => ({ theme: s.theme === 'dark' ? 'light' : 'dark' })),
  select: (selection) => set({ selection }),
  toggleCollapsed: (cidr) => set((s) => ({ collapsed: s.collapsed.includes(cidr) ? s.collapsed.filter((c) => c !== cidr) : [...s.collapsed, cidr] })),
  setCollapsed: (collapsed) => set({ collapsed }),
  setFocus: (focus) => set({ focus }),
  setZoom: (zoom) => set({ zoom: Math.min(256, Math.max(1, zoom)) }),
  setSearch: (search) => set({ search }),
  setPrefixFilter: (prefixFilter) => set({ prefixFilter }),
  openDialog: (dialog) => set({ dialog, menu: null }),
  closeDialog: () => set({ dialog: null }),
  openMenu: (x, y, target) => set({ menu: { x, y, target } }),
  closeMenu: () => set({ menu: null }),
  notify: (kind, text) => {
    const id = toastId++
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, text }] }))
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 7000 : 3500)
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  dismissWelcome: () => set({ welcomeDismissed: true }),

  replaceDesign: (design, message) => {
    const s = get()
    const h = s.history[s.mode]
    set({
      designs: { ...s.designs, [s.mode]: design },
      history: { ...s.history, [s.mode]: { past: [...h.past, s.designs[s.mode]].slice(-MAX_HISTORY), future: [] } },
      evaluation: evaluate(design),
    })
    if (message) get().notify('success', message)
  },
  loadDesign: (design, message) => {
    const s = get()
    const m = design.mode
    const h = s.history[m]
    set({
      mode: m,
      page: 'workbench',
      designs: { ...s.designs, [m]: design },
      history: { ...s.history, [m]: { past: [...h.past, s.designs[m]].slice(-MAX_HISTORY), future: [] } },
      selection: null,
      focus: null,
      collapsed: [],
      evaluation: evaluate(design),
    })
    if (message) get().notify('success', message)
  },
  edit: (fn) => get().replaceDesign(fn(get().designs[get().mode])),
  apply: (r, message) => {
    if (!r.ok) {
      get().notify('error', r.error)
      return false
    }
    get().replaceDesign(r.design, message)
    const created = r.created
    const s = get()
    if (created?.length === 1) set({ selection: { type: 'alloc', id: created[0] } })
    else if (s.selection?.type === 'alloc' && !r.design.allocations.some((a) => a.id === (s.selection as { id: string }).id)) set({ selection: null })
    return true
  },
  undo: () => {
    const s = get()
    const h = s.history[s.mode]
    if (!h.past.length) return
    const prev = h.past[h.past.length - 1]
    set({
      designs: { ...s.designs, [s.mode]: prev },
      history: { ...s.history, [s.mode]: { past: h.past.slice(0, -1), future: [s.designs[s.mode], ...h.future] } },
      evaluation: evaluate(prev),
      selection: null,
    })
  },
  redo: () => {
    const s = get()
    const h = s.history[s.mode]
    if (!h.future.length) return
    const next = h.future[0]
    set({
      designs: { ...s.designs, [s.mode]: next },
      history: { ...s.history, [s.mode]: { past: [...h.past, s.designs[s.mode]], future: h.future.slice(1) } },
      evaluation: evaluate(next),
      selection: null,
    })
  },
  split: (cidr, prefix) => {
    const d = get().designs[get().mode]
    const n = 2 ** (prefix - cidr.prefix)
    get().apply(splitBlock(d, cidr, prefix), `Split ${cidrToString(cidr)} into ${n} × /${prefix}`)
  },
  join: (cidr) => {
    get().apply(joinInto(get().designs[get().mode], cidr), `Joined into ${cidrToString(cidr)}`)
  },
}))

export const useDesign = () => useStore((s) => s.designs[s.mode])

/** Selected block's CIDR text (stable primitive, safe to use as a zustand selector result). */
export function selectedCidrText(s: Pick<State, 'selection' | 'designs' | 'mode'>): string | null {
  if (!s.selection) return null
  if (s.selection.type === 'block') return s.selection.cidr
  const id = s.selection.id
  return s.designs[s.mode].allocations.find((x) => x.id === id)?.cidr ?? null
}

/** Selected block as a parsed CIDR (alloc or block), or null. Not for use directly as a selector. */
export function selectedCidr(s: Pick<State, 'selection' | 'designs' | 'mode'>): Cidr | null {
  const t = selectedCidrText(s)
  if (!t) return null
  const r = parseCidr(t)
  return r.ok ? r.value : null
}

// ---- persistence -----------------------------------------------------------------
function persist(s: State) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ designs: s.designs, mode: s.mode, theme: s.theme, view: s.view, welcomeDismissed: s.welcomeDismissed }))
  } catch {
    /* storage full or unavailable: autosave is best-effort */
  }
}

if (typeof localStorage !== 'undefined') {
  let timer: ReturnType<typeof setTimeout> | undefined
  let dirty = false
  const flush = () => {
    clearTimeout(timer)
    if (dirty) persist(useStore.getState())
    dirty = false
  }
  useStore.subscribe((s, prev) => {
    if (s.theme !== prev.theme) document.documentElement.classList.toggle('dark', s.theme === 'dark')
    if (s.designs === prev.designs && s.mode === prev.mode && s.theme === prev.theme && s.view === prev.view && s.welcomeDismissed === prev.welcomeDismissed) return
    dirty = true
    clearTimeout(timer)
    timer = setTimeout(flush, 250)
  })
  // A reload or tab close inside the debounce window must not lose the last change.
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush())
  document.documentElement.classList.toggle('dark', useStore.getState().theme === 'dark')
}

export const PROJECTS_KEY = 'vsp.projects.v1'
export interface SavedProject {
  name: string
  savedAt: string
  design: Design
}

export function listProjects(): SavedProject[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PROJECTS_KEY) ?? '[]') as unknown[]
    const out: SavedProject[] = []
    for (const p of raw) {
      const rec = p as Record<string, unknown>
      const d = sanitizeDesign(rec.design)
      if (d.ok && typeof rec.name === 'string') out.push({ name: rec.name, savedAt: String(rec.savedAt ?? ''), design: d.design })
    }
    return out
  } catch {
    return []
  }
}

export function saveProject(name: string, design: Design): void {
  const list = listProjects().filter((p) => p.name !== name)
  list.unshift({ name, savedAt: new Date().toISOString(), design })
  localStorage.setItem(PROJECTS_KEY, JSON.stringify(list))
}

export function deleteProject(name: string): void {
  localStorage.setItem(PROJECTS_KEY, JSON.stringify(listProjects().filter((p) => p.name !== name)))
}
