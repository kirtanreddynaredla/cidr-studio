# Implementation plan and status

Each phase ends with: unit tests run, app run, compile errors fixed, UI checked in a browser, README updated, stable
milestone committed. No phase starts while a critical calculation defect is open.

Status legend: ✅ done and verified by a test or a browser run · ⚠️ done with a stated limitation · ⬜ not done.

## Phase 1: foundation, Standard mode, visual hierarchy, split/join, table: **IMPLEMENTED ✅**

| Item | Status | Evidence |
| --- | --- | --- |
| Project init (Vite, React, TS, Tailwind v4, shadcn/ui, Zustand, ip-num, ExcelJS, Vitest, Playwright) | ✅ | `package.json`, `npm run build` |
| IPv4 parser, CIDR calculator, splitter, merger, overlap detector | ✅ | `cidr.test.ts`, `free.test.ts` |
| Standard subnet rules incl. /31 (RFC 3021) and /32 | ✅ | `rules.test.ts` |
| Standard mode UI (parent CIDR, validation, properties, naming pattern) | ✅ | `e2e/app.spec.ts` |
| Visual hierarchy: proportional map, tree, table; selection; expand/collapse | ✅ | e2e; `maplayout.test.ts` |
| Split ×2/×4/×8/custom, merge siblings, join, delete with confirmation | ✅ | `ops.test.ts`, e2e |
| Allocation table (search, bulk delete, copy) | ✅ | e2e |

## Phase 2: free CIDR finder, overlaps, VLSM, auto allocate, analysis: **✅**

Free-range engine (maximal CIDRs, randomized invariants), overlap detection, VLSM allocator (first/best fit,
host-count input, preview, accept/reject), analysis dashboard and data-derived recommendations.
Limitation ⚠️: the free-CIDR table is not virtualised (fine for hundreds of blocks).

## Phase 3: AWS mode: **✅**

VPC name, primary + ≤4 secondary CIDRs, AZ and subnet-type fields, /16–/28 rules, five reserved addresses with
reasons, assignable counts, single-VPC-CIDR containment, association restrictions, AWS doc links.
Limitation ⚠️: the AWS 10.0.0.0/15 sentence is ambiguous and is enforced only as a warning; quota fixed at 5.

## Phase 4: exports, import, persistence: **✅**

Excel (5 sheets, formulas, filters, frozen headers, conditional formatting), CSV import preview/export, JSON
backup/restore, Terraform (AWS, optional), share URL with privacy warning, local projects + autosave.
Limitation ⚠️: workbooks verified by re-reading with ExcelJS only; not opened in desktop Excel.

## Phase 5: polish: **✅**

Zoom/focus/levels, folding of sub-pixel nodes, virtualised tree/table, undo/redo, context menu, keyboard
shortcuts, light/dark themes, responsive layout (390 / 1024 / 1440 checked), print layout, axe-clean (A/AA).

## Phase 6: verification and release: **mostly ✅**

| Item | Status |
| --- | --- |
| Unit + randomized tests (107) | ✅ run, passing |
| Browser tests (15 workflow + 2 accessibility) | ✅ run against dev server and production build |
| Production build with CSP | ✅ |
| Deployment notes | ✅ README, ARCHITECTURE |
| Cross-browser (Firefox, Safari) | ⬜ only Chromium tested |
| Open generated workbooks in desktop Excel | ⬜ manual check outstanding |
| Real AWS cross-check of association rules against the console | ⬜ outstanding |

## Post-release additions

- Optional per-subnet custom name beside the generated name (UI, CSV, JSON, Excel, Terraform) ✅
- Design diagram download: SVG / PNG / PDF ✅ (PDF is a raster image; vector PDF is a backlog item)

## Backlog / ideas

- Vector PDF (selectable text).

- Virtualise the free-range table.
- Configurable AWS CIDR-block quota (up to 50).
- IPv6 (out of scope for the first release).
- Show the auto-allocation preview directly on the map.
- Persist saved projects with an export-all/import-all option.
