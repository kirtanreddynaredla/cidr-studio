# Saved states

Named snapshots of the app. Each is an annotated git tag, so it can be inspected or restored later:

```bash
git show state-1                 # what it contains
git checkout state-1             # look at it (detached HEAD)
git switch -c back-to-state-1 state-1   # branch from it
```

## State 1

The app as it stood at the end of the first working session. Product name: **CIDR Studio**.

**Features**
- Standard IPv4 mode and AWS VPC mode (one design each, per-mode undo/redo, autosave, saved projects, share links).
- Proportional map, hierarchy tree and allocation table; split, merge, join, delete; free-CIDR finder; auto-allocate (VLSM, first/best fit); validation and recommendations; Network Analysis page.
- AWS rules: /16–/28, five reserved addresses per subnet, up to five VPC CIDR blocks, association restrictions, declared public/private routing.
- Subnet names: the generated name (`subnet-1`, `subnet-1-1`, …) is kept; an optional **custom name** (for example `dev-web-01`) is shown beside it and carried into the table, CSV, JSON, Excel and the Terraform `Name` tag.
- **Export & Import** page: Excel workbook (5 sheets), design diagram as SVG / PNG / PDF, CSV and JSON export, CSV import with validated preview, JSON restore, Terraform (AWS), local projects, share link.
- Light and dark themes, keyboard shortcuts, print layout, responsive layout, axe-clean (WCAG A/AA).

**Verified at this state** (all run, see the commit history for the exact runs)
- `npm test`: 119 unit tests passing.
- `npx tsc -b` clean; `npm run build` succeeds.
- Playwright: 18 passing against the dev server (16 workflow tests plus light/dark accessibility); the 16 workflow tests also pass against the production build with the CSP.

**Not verified at this state**
- Excel workbooks have not been opened in desktop Excel (only re-read with ExcelJS).
- Only Chromium has been tested.
- PDF export is a raster image (text is not selectable); the PDF was checked structurally and by opening it with PyMuPDF, not in Acrobat.
- Not yet deployed anywhere.
