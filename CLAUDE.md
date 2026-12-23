# CLAUDE.md: permanent development instructions

Visual Subnet Planner: a **client-side only** IPv4 subnet / AWS VPC planning tool (React + TypeScript + Vite +
Tailwind v4 + shadcn/ui + Zustand + ip-num + ExcelJS). Read `docs/ARCHITECTURE.md` and `docs/CALCULATION-RULES.md`
before changing anything under `src/engine/`.

## Non-negotiables

1. **CIDR mathematical accuracy comes first.** No change ships with a failing or missing engine test. Do not
   "fix" a failing calculation test by weakening the test; find out which side is wrong and prove it.
2. **One calculation path.** Map, tree, table, analysis, exports and share links all read from
   `evaluate(design)` in `src/engine/evaluate.ts`. Never recompute subnet maths in a component or an exporter.
3. **The engine is pure.** `src/engine/**` must not import React, the DOM, the store, or anything in
   `src/components`, `src/lib` or `src/store`. (Tests under `src/engine/__tests__` may import `src/lib/maplayout`
   and `src/store`.)
4. **Integers only for addresses.** An IPv4 address is a uint32 held in a JS `number`. Never use floating point for
   a boundary, size or offset (percentages are display-only). Never apply `<<`, `>>`, `&`, `~`, `|` to a value that
   may be 2^32 (a /0 size) and always normalise bitwise results with `>>> 0`.
5. **No backend, no telemetry, no credentials.** Everything runs in the browser. Do not add network calls,
   analytics, remote fonts/scripts, or anything that would require loosening the production CSP
   (`connect-src 'self'`).
6. **Never silently drop or overwrite user data.** Bad rows stay in the design with a status and a message; imports
   show a validated preview first; destructive actions are confirmed and undoable.
7. **Do not claim something passed unless you ran it.** Report test output honestly, including failures and what was
   not verified (e.g. workbooks have only been re-opened with ExcelJS, never in desktop Excel).

## Commands

```bash
npm install
npm run dev            # http://localhost:5173
npm test               # Vitest: unit + randomized tests. ALWAYS use this, not bare `vitest` (see Windows note)
npm run typecheck      # tsc -b
npm run e2e            # Playwright (dev server on :5199). First run: npx playwright install chromium
E2E_PROD=1 npx playwright test   # same suite against the production build with the CSP active
npm run build          # type-check + production build
npx oxlint             # lint (warnings acceptable, errors not)
```

**Windows note:** a shell cwd with a lowercase drive letter (`c:\…`) makes bare `vitest` load itself twice and every
file fails with `Cannot read properties of undefined (reading 'config')`. `npm test` runs `scripts/vitest.mjs`, which
launches Vitest from the canonical path.

## Definition of done (every change)

- `npm test` green, `npx tsc -b` clean, `npm run build` succeeds.
- UI changes: run the app, exercise the feature in a browser, and run `npm run e2e`. Add/adjust an e2e test for any
  new user-visible flow. Keep the axe accessibility spec (`e2e/a11y.spec.ts`) green in light and dark mode.
- Engine changes: add a unit test that would have caught the bug or covers the rule, and a randomized/invariant
  test where the logic is range-based.
- Update `README.md` and the relevant file in `docs/` when behaviour, rules or the data model change.
- Commit stable milestones. Commit messages end with the attribution line required by the session.

## Engine conventions

- `Cidr = { start, prefix }`, `start` always aligned. Parse user text only through `parseCidr` (strict: rejects host
  bits, leading-zero octets, short forms). `ip-num` is used only for dotted-quad parsing; it accepts host bits and
  returns BigInt, so it must never be the alignment authority.
- Intervals are **inclusive** `{start, end}`. Off-by-one errors live here; use the helpers in `ranges.ts`.
- Free space is computed by interval subtraction and converted with `intervalToCidrs` (maximal aligned blocks).
  Never "merge free blocks" by string or prefix manipulation.
- Allocations are authoritative; trees/free lists are derived. Invalid allocations are kept with a status.
- Mutations go through `ops.ts` and return `OpResult`; they must refuse anything that would create an overlap,
  misalignment, out-of-parent block, or (AWS) a prefix outside /16–/28.
- `String.prototype.replace/replaceAll` with a *string* replacement interprets `$$`, `$&`, `$1` etc. Use a replacer
  function whenever the replacement could contain `$` (this already caused a real escaping bug in the HCL exporter).
- Anything written to CSV, HCL or other text formats must be escaped for that format (see `io.ts`, `terraform.ts`).

## UI conventions

- State lives in `src/store/store.ts` (one design per mode, per-mode undo/redo, selection, view state). Select
  **primitives** in `useStore(selector)`; a selector that returns a fresh object each call causes a render loop.
- Actions available on a block are defined once in `src/lib/actions.ts` and shared by the properties panel, the
  context menu and keyboard shortcuts.
- The map is interval-based: one SVG element per CIDR node, never per address; sub-4px sub-trees fold into a block;
  long lists (tree, table) are virtualised with `useVirtual`. Keep it that way.
- Use shadcn/ui primitives and Lucide icons. Native `<select>` (`NativeSelect`) is used deliberately for reliability
  and accessibility. Text colours must meet WCAG AA in light and dark.
- AWS "public/private" is a user-declared routing field. Never infer it from the subnet type or name.

## Things not to do

- Do not add dependencies casually. shadcn's CLI once generated imports from an unrelated npm package named `cn`;
  review generated code and lockfile changes.
- Do not hard-code calculation results in UI or tests as a shortcut. Expected values in tests must be derivable by
  hand from the rules in `docs/CALCULATION-RULES.md`.
- Do not copy code or branding from the reference calculators (davidc.net, visualsubnetcalc.com / ckabalan, MIT).
  They were consulted for behaviour only.
- Do not put secrets, real customer CIDRs or personal data in tests, examples or docs.
