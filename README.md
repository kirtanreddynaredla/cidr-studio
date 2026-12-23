# CIDR Studio

A client-side network planning tool. Enter an IPv4 parent CIDR, split it visually into subnets, allocate
unequal VLSM blocks, find the free CIDR ranges that remain, check an AWS VPC design against AWS's rules, and
download the whole plan as a formatted Excel workbook.

Everything runs in your browser. There is no backend, no account, no database, no AWS credentials and no
telemetry. A strict Content-Security-Policy (`connect-src 'self'`) is injected into production builds so the page
cannot send CIDR data to a third party.

## Features

| Area | What it does |
| --- | --- |
| **Standard mode** | Any IPv4 network /0–/32. Network, mask, wildcard, first/last, broadcast, total and usable hosts. /31 point-to-point (RFC 3021) and /32 host routes are handled explicitly (switchable to legacy semantics). |
| **AWS mode** | Primary VPC CIDR plus up to four secondary CIDRs. Subnets /16–/28, five reserved addresses per subnet with the reason for each, AWS-assignable vs conventional usable counts, containment in a *single* VPC CIDR, overlap checks, and the documented secondary-CIDR association restrictions (RFC 1918 families, 198.19.0.0/16, 172.31.0.0/16, forbidden ranges, quota). Public/private is a declared *routing* field, never inferred from the subnet type. |
| **Visual designer** | Proportional SVG map (an interval-based icicle chart, never one element per address), hierarchy tree and allocation table, all rendered from the same evaluation. Split ×2/×4/×8/custom, merge siblings, join, delete (with confirmation), expand/collapse levels, zoom, focus, colours, labels, undo/redo, context menu, keyboard shortcuts. |
| **Free CIDR finder** | After every change, unallocated space is recomputed as the *maximal* aligned CIDR blocks that exactly cover it, never crossing a parent/VPC boundary. Filter by required prefix; one-click “Allocate this free range”. Unallocated ranges are kept separate from unused hosts inside allocated subnets (shown only when you supply “Hosts in use”). |
| **Auto allocate** | Requirements table (prefix *or* host count). Largest first, first-fit or best-fit, preview with per-item accept/reject, warnings. AWS host counts include the five reserved addresses. |
| **Network analysis** | Utilisation, free space, largest/smallest blocks, fragmentation, distribution by purpose and AZ, overlap/out-of-range validation, and recommendations derived only from the actual CIDR data. |
| **Import / export** | Excel (5 sheets), CSV (with validated preview), JSON backup/restore, copy CIDRs / table, print layout, shareable URL, local project saving. |

### Fragmentation metric

`fragmentation = 1 − (largest free CIDR block ÷ total free addresses)`

`0` means all free space is one block; values approaching `1` mean it is scattered over many small blocks.
Bands: low < 0.25, moderate 0.25–0.60, high ≥ 0.60. With no free space the metric is “n/a”.

### Excel workbook

*Network Summary* (with `IFERROR(allocated/total,0)` style formulas for percentages), *Subnet Allocation*,
*Free CIDR Ranges*, *Validation Report* and *AWS Reserved Addresses* (a “not applicable” note in Standard mode).
Frozen header rows, filters, number formats, column widths and conditional formatting. Text cells are always
written as text, never evaluated. CSV exports prefix cells that start with `= + - @` with `'` to defuse spreadsheet
formula injection (and strip it again on import).

### Subnet names and the design diagram

Every subnet has a generated **name** (`subnet-1`, and `subnet-1-1`, `subnet-1-2` when it is split) that is never
replaced, and an optional **custom name** (for example `dev-web-01`) set in the subnet's properties next to its
Availability Zone. Both appear in the table, tree, map tooltip, CSV (`Name`, `CustomName`), JSON, the Excel
*Subnet Allocation* and *AWS Reserved Addresses* sheets (columns *Subnet Name* and *Custom Name*), and the Terraform
`Name` tag (custom name when set; the generated name is kept as a `PlanName` tag). Splitting a subnet does not copy
its custom name to the children. A custom name used twice raises a warning.

Export & Import can download the finished design as **SVG** (vector), **PNG** or **PDF**: a diagram with the VPC and
its CIDR blocks, an address-space strip, and subnets grouped into Availability Zone lanes (custom name, generated
name, CIDR, assignable IPs, declared routing, problems). PNG and PDF are rasterised locally on a canvas (up to 2×;
very large designs are refused with a hint to use SVG), so PDF text is not selectable.

## Getting started

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # unit + randomized tests (Vitest)
npm run e2e          # browser tests (Playwright; first run: npx playwright install chromium)
E2E_PROD=1 npx playwright test   # same suite against the production build (CSP active)
npm run build        # type-check + production build into dist/
npm run preview      # serve the production build
```

> **Windows note:** use `npm test` rather than calling `vitest` directly. When a terminal's working directory has a
> lowercase drive letter (`c:\…`), Vitest loads itself twice and every test file fails with
> “Cannot read properties of undefined (reading 'config')”. `scripts/vitest.mjs` launches Vitest from the
> canonical path.

## Documentation

| File | Contents |
| --- | --- |
| [CLAUDE.md](CLAUDE.md) | Permanent development rules: non-negotiables, commands, definition of done |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Layers, data model, data flow, visualisation, security, testing |
| [docs/CALCULATION-RULES.md](docs/CALCULATION-RULES.md) | Exact CIDR / Standard / AWS rules and the calculation risk register |
| [docs/IMPLEMENTATION-PLAN.md](docs/IMPLEMENTATION-PLAN.md) | Phases 1–6, status and evidence, backlog |
| [docs/STATES.md](docs/STATES.md) | Named snapshots of the app (git tags), starting with State 1 |

## Architecture

```
src/engine/      Pure TypeScript, no React/DOM. Everything calculated lives here.
  ipv4.ts          strict dotted-quad parsing (ip-num) + integer helpers
  cidr.ts          Cidr type, strict CIDR parser (rejects host bits), contain/overlap/split/sibling/parent
  ranges.ts        interval merge/subtract, interval → minimal maximal CIDR cover
  rules.ts         Standard and AWS subnet semantics, host-count → prefix
  aws.ts           VPC CIDR + association restrictions
  evaluate.ts      THE single calculation entry point: parents, allocations, free ranges, validation, summary
  tree.ts          hierarchy derived from allocations (leaves = allocations or maximal free blocks)
  ops.ts           pure design mutations: add / update / delete / split / merge / join
  allocator.ts     VLSM auto-allocation (first-fit / best-fit)
  analysis.ts      distributions + recommendations
  io.ts            JSON, CSV (+ preview), share-URL codec, input sanitising
  xlsx.ts          Excel workbook builder (ExcelJS, loaded on demand)
src/store/       Zustand store: two designs (Standard, AWS), per-design undo/redo, selection, view state, autosave
src/components/  React UI (shadcn/ui on Base UI + Tailwind v4 + Lucide)
src/lib/         map geometry, shared actions (menu + panel + shortcuts), exporters, virtual list hook
e2e/             Playwright tests
```

Design decisions worth knowing:

* **Numbers, not BigInt.** An IPv4 address is a uint32 and every size/offset is below 2⁵³, so JavaScript `number`
  arithmetic is exact. No floating point is used for any boundary; percentages are only used for display.
* **Allocations are authoritative.** The tree is derived from the allocation list, so map, tree, table, free finder
  and exports can never disagree. A node that equals an allocation is a leaf; a node with allocations inside is
  divided into halves; a node with nothing inside is a *maximal free CIDR*, exactly what the free-range engine
  reports (a test asserts this).
* **Bad data is kept, flagged and exported.** Imported or edited allocations that are malformed, misaligned,
  overlapping or outside the parent stay in the design with a status instead of being dropped, are excluded from
  free-space maths (so allocated + free always equals total) and appear in validation and the Excel report.
* **Multiple parents** are evaluated independently (an earlier parent masks later overlapping ones) and aggregated
  without double counting. Free blocks never straddle two parent CIDRs.
* **No arbitrary dragging.** All rearrangement goes through split/merge/join operations that can only produce
  aligned, contained, non-overlapping CIDRs.

### `ip-num`

`ip-num` 1.6.2 is used for strict dotted-quad parsing. Its API was verified before use: `IPv4.fromDecimalDottedString`
returns BigInt values and `Validator.isValidIPv4CidrNotation` *accepts* host bits (`10.0.0.1/24`), so alignment is
enforced by this project's own parser.

## Privacy

* All calculation, storage and export happen locally. Saved projects and autosave live in `localStorage`.
* **Share links contain your entire design** (CIDRs, names, owners, notes), deflate-compressed and Base64URL
  encoded in the URL fragment. The fragment is not sent to servers, but *anyone who has the link can decode and
  read it*. The app says so wherever a link is created.
* Imported JSON/CSV and share links are sanitised (types, lengths, colour format) before use.

## Deployment

`npm run build` produces a static site in `dist/`. Host it on any static host (S3 + CloudFront, GitHub Pages,
Netlify, nginx). For a sub-path, set `base` in `vite.config.ts`. The production `index.html` carries a
Content-Security-Policy meta tag; if you also control response headers, serving the same policy there is preferable.
ExcelJS (~0.9 MB, ~250 kB gzipped) is lazy-loaded the first time you export.

## Verification status

Unit tests cover splitting, VLSM, first/best fit, overlap, merge, free-range maths (including randomized checks
against brute force and invariants: no overlap, aligned, maximal, allocated + free = total), /31 and /32, AWS rules,
multi-CIDR associations, /8 parents, hostile input, Excel round trips (workbooks are re-opened with ExcelJS and
inspected), CSV/JSON/share round trips and undo/redo. Browser tests drive the real UI. Workbooks have been
validated by re-reading them with ExcelJS; they have not been opened in desktop Excel by this project's tests.

## Dependencies and attribution

The following public references were consulted for *behaviour* only: davidc.net's subnet calculator, Visual Subnet
Calculator (visualsubnetcalc.com, `ckabalan/visualsubnetcalc`, MIT) and AWS's VPC documentation. No source code,
branding or assets were copied from either calculator; the UI, data model and algorithms here are original. `npm
audit` flags `unzipper` (a dependency of ExcelJS used only for *reading* xlsx in Node); this app only writes
workbooks in the browser and never calls it.

AWS documentation: [VPC CIDR blocks](https://docs.aws.amazon.com/vpc/latest/userguide/vpc-cidr-blocks.html),
[subnet sizing](https://docs.aws.amazon.com/vpc/latest/userguide/subnet-sizing.html).
