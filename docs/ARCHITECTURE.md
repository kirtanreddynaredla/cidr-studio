# Architecture

## Goals and constraints

- Standard IPv4 subnetting and AWS VPC subnet planning in one tool, entirely **client-side** (no backend, accounts,
  database, credentials or telemetry).
- CIDR arithmetic must be exact and independent of the UI. Every number shown or exported comes from one engine.
- Interactive visual designer that scales from a /30 to a /0 and to thousands of subnets.

## Layers

```
┌──────────────────────────────────────────────────────────────────────────┐
│ src/components/  React UI (shadcn/ui on Base UI, Tailwind v4, Lucide)      │
│   TopBar · Workbench(LeftPanel · MapView/TreeView/TableView · Properties   │
│   · docks: FreeExplorer / AutoAllocate / ValidationPanel) · pages · dialogs │
├──────────────────────────────────────────────────────────────────────────┤
│ src/store/store.ts   Zustand: designs, history, selection, view, autosave   │
│ src/lib/             actions (shared), maplayout, exporters, useVirtual,    │
│                      colors, examples, format                              │
├──────────────────────────────────────────────────────────────────────────┤
│ src/engine/          PURE TypeScript. No React / DOM / store imports.       │
└──────────────────────────────────────────────────────────────────────────┘
```

Dependency direction is strictly downward. `src/engine` imports nothing from the layers above it.

## Engine modules (`src/engine/`)

| Module | Responsibility |
| --- | --- |
| `ipv4.ts` | Strict dotted-quad parse (via `ip-num`), format, mask/wildcard, `Result` helpers |
| `cidr.ts` | `Cidr`/`Interval` types, strict `parseCidr`, contain/overlap, parent/sibling/halves, `splitCidr`, common ancestor |
| `ranges.ts` | Interval merge, subtract, intersect, **`intervalToCidrs`** (maximal aligned cover) |
| `rules.ts` | Standard (RFC 3021 / legacy) and AWS subnet semantics, reserved addresses, host count → prefix |
| `aws.ts` | VPC CIDR validation and secondary-association restrictions, AWS doc URLs |
| `model.ts` | `Design`, `Allocation`, constants, factories |
| `evaluate.ts` | **The single calculation entry point** → `Evaluation` |
| `tree.ts` | Binary hierarchy derived from allocations |
| `ops.ts` | Pure mutations: add / update / delete / split / merge option / join |
| `allocator.ts` | Requirement parsing, first-fit / best-fit VLSM planning, plan application |
| `analysis.ts` | Distributions by purpose / AZ, recommendations |
| `io.ts` | JSON, CSV (+ validated preview), share-URL codec, `sanitizeDesign`, file names |
| `xlsx.ts` | Excel workbook (ExcelJS, dynamically imported) |
| `terraform.ts` | HCL export for AWS designs |

Presentation-layer exporters (`src/lib/`): `diagram.ts` builds the design diagram as an SVG string from an `Evaluation`
(AZ lanes, no recomputation); `diagramExport.ts` rasterises it on a canvas for PNG/PDF; `pdf.ts` is a dependency-free
single-page PDF writer (image + Flate).

## Data model

```ts
type Mode = 'standard' | 'aws'
type HostSemantics = 'rfc3021' | 'legacy'

interface Cidr      { start: number; prefix: number }      // start is always aligned to the prefix
interface Interval  { start: number; end: number }          // inclusive

interface Design {                       // the persisted / exported unit (one per mode)
  version: 1
  name: string
  mode: Mode
  vpcName: string                        // AWS
  parents: string[]                      // Standard: exactly 1. AWS: primary first, then ≤ 4 secondary (CIDR *text*)
  allocations: Allocation[]
  hostSemantics: HostSemantics
  azs: string[]                          // AZ labels offered in AWS mode
  namingPattern: string                  // tokens {n} {cidr} {prefix}
}

interface Allocation {
  id: string
  name: string                           // generated identifier, e.g. subnet-1-1-1 (a split appends -1, -2)
  customName: string                     // optional human name, e.g. dev-web-01; shown beside `name`, never replaces it
  cidr: string                           // TEXT, so malformed imports can be shown, flagged and fixed
  purpose: string                        // Standard: free text; AWS: subnet type (label only)
  environment: 'Production'|'Development'|'Test'|'DR'|'Management'|'Other'
  az: string
  description: string; owner: string; tags: string[]; notes: string
  color: string                          // '' = automatic by purpose
  routing: 'unspecified'|'public'|'private'   // AWS, user-declared; never inferred
  hostsInUse: number | null              // optional utilisation data
}
```

**Why CIDR is stored as text:** invalid input must survive import, appear in validation/exports and be editable.
Parsing happens in `evaluate`, never at storage time.

### Derived data (`Evaluation`)

```ts
interface Evaluation {
  design: Design
  parents: ParentEval[]        // parsed CIDR, effective intervals, total / allocated / free
  allocations: AllocEval[]     // parsed cidr, parentIndex, status, issues, SubnetInfo
  free: FreeBlock[]            // maximal free CIDRs with %, suggested use
  issues: Issue[]              // error | warning | info × overlap | invalid | range | aws | warning
  summary: Summary             // totals, counts, largest free, smallest allocated, fragmentation, host utilisation
}
```

`TreeNode` (`tree.ts`): `{ cidr, key, kind: 'allocation' | 'free' | 'divided', allocId?, children, depth }`. It is built from
the allocation list: a node equal to an allocation is a leaf; one with allocations inside is divided into its two
halves; one with nothing inside is a maximal free block. Because it is derived, the tree, table and free list cannot disagree.

### Application state (`store.ts`)

`designs: Record<Mode, Design>` and `history: Record<Mode, {past, future}>` (100 steps, per design),
`evaluation` (cached `evaluate()` of the active design), plus view state (selection, view, dock, collapsed levels,
focus, zoom, search, theme). `apply(OpResult)` is the single write path for operations: failures become toasts and
leave state and history untouched. Autosave writes `designs/mode/theme/view` to `localStorage` (debounced,
flushed on `pagehide`). Named projects are stored under a separate key.

## Key flows

1. **Edit**: UI action → `ops.*` (pure, validates) → `store.apply` → new `Design` pushed on history → `evaluate()` →
   all views re-render from the new `Evaluation`.
2. **Free space**: `evaluate` subtracts allocations from each parent's effective intervals and converts gaps with
   `intervalToCidrs`; the finder, map (free leaves), analysis and Excel all read `ev.free`.
3. **Auto allocate**: `planAllocation(design, requirements, strategy)` → preview → user accepts a subset →
   `applyPlan` → ordinary history step.
4. **Export**: `buildXlsx(evaluation)` / `designToCsv` / `designToJson` / `designToTerraform` / `encodeShare`.
5. **Import**: parse → `sanitizeDesign` or `previewCsvImport` (validated row by row against the live design) →
   explicit confirmation → `replaceDesign`/`loadDesign` (undoable).

## Visualisation

`MapView` is an SVG icicle chart: x = exact address-space proportion (`layoutTree`), one row per prefix level.
One element per CIDR node, never per address. Nodes outside the horizontal viewport are culled; sub-trees narrower
than 4 px are folded into one block; zoom (1×–256×) widens the SVG; "focus" re-roots the map on any block. AWS
reserved edges are drawn as fixed 3 px marks (explicitly labelled *not to scale*). There is no dragging: structure
changes only via split / merge / join, which can only yield aligned, contained, non-overlapping CIDRs.
`TreeView` and `TableView` are virtualised (`useVirtual`, fixed row heights).

## Security and privacy

- No network calls. Production `index.html` carries a CSP (`default-src 'self'`, `connect-src 'self'`, no remote
  scripts/fonts/images).
- All untrusted input (JSON, CSV, share links, localStorage) passes through `sanitizeDesign` / the CSV preview.
- Output encoders: CSV formula guard, HCL string escaping, Excel text cells, React escaping in the UI.
- Share links hold the entire design in the URL fragment (compressed, not encrypted); the UI warns about this.

## Testing strategy

| Layer | Tool | What |
| --- | --- | --- |
| Engine | Vitest (`src/engine/__tests__`) | Rules, boundaries, parsing, splitting, merging, free ranges, VLSM, AWS, IO round trips, Excel re-read, undo/redo store, performance; randomized property tests |
| UI | Playwright (`e2e/app.spec.ts`) | Real-browser workflows incl. downloads (parsed with ExcelJS) and share links in a second context; also run against the production build |
| Accessibility | axe via Playwright (`e2e/a11y.spec.ts`) | WCAG 2.x A/AA serious+critical, light and dark |

## Deployment

Static build (`npm run build` → `dist/`) on any static host. ExcelJS (~250 kB gzipped) loads on first export.
