import { expect, test, type Page } from '@playwright/test'
import ExcelJS from 'exceljs'
import fs from 'node:fs'

const rowsOf = (page: Page) => page.locator('[data-testid^="row-"]')

async function toTable(page: Page) {
  await page.getByTestId('view-table').click()
}

test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  ;(page as unknown as { _errors: string[] })._errors = errors
  await page.goto('/')
})
test.afterEach(async ({ page }) => {
  expect((page as unknown as { _errors: string[] })._errors, 'no console/page errors').toEqual([])
})

test('parent CIDR validation: invalid and misaligned input is rejected with a helpful message', async ({ page }) => {
  const input = page.getByTestId('parent-cidr')
  await input.fill('10.0.0.5/24')
  await input.blur()
  await expect(page.getByRole('alert')).toContainText('10.0.0.0/24')
  await input.fill('300.1.1.1/8')
  await input.blur()
  await expect(page.getByRole('alert')).toContainText('255')
  await input.fill('10.0.0.0/33')
  await input.blur()
  await expect(page.getByRole('alert')).toContainText('0–32')
  await input.fill('10.0.0.0/16')
  await input.blur()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByTestId('block-10.0.0.0/16')).toBeVisible()
})

test('split, undo, redo and merge keep map, tree and table in sync', async ({ page }) => {
  await page.getByTestId('block-192.168.0.0/16').click()
  await page.getByTestId('action-split-2').click() // four /18
  await toTable(page)
  await expect(rowsOf(page)).toHaveCount(4)
  await expect(page.getByTestId('row-192.168.64.0/18')).toBeVisible()

  await page.getByTestId('undo').click()
  await expect(rowsOf(page)).toHaveCount(0)
  await page.getByTestId('redo').click()
  await expect(rowsOf(page)).toHaveCount(4)

  // tree view mirrors the table
  await page.getByTestId('view-tree').click()
  await expect(page.getByTestId('tree-view').getByTestId('tree-192.168.192.0/18')).toBeVisible()

  // merge two siblings
  await toTable(page)
  await page.getByTestId('row-192.168.0.0/18').click()
  await page.getByTestId('action-merge').click()
  await page.getByTestId('confirm-ok').click()
  await expect(rowsOf(page)).toHaveCount(3)
  await expect(page.getByTestId('row-192.168.0.0/17')).toBeVisible()
  // the free finder reports no free space (fully allocated)
  await expect(page.getByTestId('free-explorer')).toContainText('No free space')
})

test('right-click context menu offers split / delete and delete asks for confirmation', async ({ page }) => {
  await page.getByTestId('example-office').click()
  await toTable(page)
  await rowsOf(page).first().click({ button: 'right' })
  const menu = page.getByTestId('context-menu')
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: /Split into 2/ })).toBeVisible()
  await menu.getByRole('menuitem', { name: /Delete allocation/ }).click()
  await expect(page.getByRole('alertdialog')).toContainText('Delete allocation?')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(rowsOf(page)).toHaveCount(3)
  await page.keyboard.press('Delete')
  await page.getByTestId('confirm-ok').click()
  await expect(rowsOf(page)).toHaveCount(2)
})

test('free CIDR finder: filter by prefix and allocate a free range', async ({ page }) => {
  await page.getByTestId('example-campus').click()
  const explorer = page.getByTestId('free-explorer')
  await expect(explorer.getByTestId('free-192.168.2.0/23')).toBeVisible()
  await explorer.getByLabel('Required subnet prefix').selectOption('22')
  await expect(page.getByTestId('filter-summary')).toContainText('can hold a /22')
  await expect(explorer.getByTestId('free-192.168.2.0/23')).toHaveCount(0) // a /23 cannot hold a /22
  await explorer.getByLabel('Required subnet prefix').selectOption('')
  await explorer.getByTestId('allocate-192.168.2.0/23').click()
  await toTable(page)
  await expect(page.getByTestId('row-192.168.2.0/23')).toBeVisible()
  await expect(explorer.getByTestId('free-192.168.2.0/23')).toHaveCount(0)
})

test('auto allocate: preview, reject one, accept the rest', async ({ page }) => {
  await page.getByTestId('nav-aws').click()
  await page.getByTestId('dock-auto').click()
  await page.getByTestId('load-example-reqs').click()
  const preview = page.getByTestId('plan-preview')
  await expect(preview).toContainText('10.0.0.0/23') // largest first
  await expect(preview).not.toContainText('not placed')
  await preview.getByLabel('Accept Management').uncheck()
  await page.getByTestId('accept-plan').click()
  await toTable(page)
  await expect(rowsOf(page)).toHaveCount(6)
  await expect(page.getByTestId('view-table')).toBeVisible()
  await expect(page.locator('td', { hasText: 'Out of range' })).toHaveCount(0)
})

test('AWS mode shows the five reserved addresses with reasons and the 251 assignable', async ({ page }) => {
  await page.getByTestId('nav-aws').click()
  await page.getByTestId('example-aws-3tier').click()
  await page.getByTestId('view-table').click()
  await page.getByTestId('row-10.0.4.0/24').click()
  const reserved = page.getByTestId('aws-reserved')
  for (const t of ['10.0.4.0', '10.0.4.1', '10.0.4.2', '10.0.4.3', '10.0.4.255']) await expect(reserved).toContainText(t)
  await expect(reserved).toContainText('AWS VPC router')
  await expect(reserved).toContainText('AWS DNS reservation')
  await expect(reserved).toContainText('AWS future use')
  await expect(reserved).toContainText('AWS reserved final address')
  await expect(page.getByTestId('properties')).toContainText('251')
  // AWS prefix limits: splitting below /28 is disabled
  await page.getByTestId('row-10.0.7.0/26').click()
  await expect(page.getByTestId('action-split-3')).toBeDisabled()
})

test('AWS secondary CIDR validation', async ({ page }) => {
  await page.getByTestId('nav-aws').click()
  const add = page.getByLabel('New secondary CIDR')
  await add.fill('10.0.128.0/17')
  await page.getByRole('button', { name: 'Add secondary CIDR' }).click()
  await expect(page.getByLabel('VPC CIDR validation')).toContainText('overlaps')
  await page.getByRole('button', { name: /Remove secondary CIDR/ }).click()
  await add.fill('172.16.0.0/16')
  await page.getByRole('button', { name: 'Add secondary CIDR' }).click()
  await expect(page.getByLabel('VPC CIDR validation')).toContainText('cannot be added')
})

test('Excel download contains all sheets with live values', async ({ page }) => {
  await page.getByTestId('example-campus').click()
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-excel').click()])
  expect(dl.suggestedFilename()).toBe('Campus-network.xlsx')
  const path = await dl.path()
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(path!)
  expect(wb.worksheets.map((w) => w.name)).toEqual(['Network Summary', 'Subnet Allocation', 'Free CIDR Ranges', 'Validation Report', 'AWS Reserved Addresses'])
  const alloc = wb.getWorksheet('Subnet Allocation')!
  expect(alloc.rowCount).toBe(7)
  const sum = wb.getWorksheet('Network Summary')!
  const kv = new Map<unknown, unknown>(Array.from({ length: sum.rowCount }, (_, i) => [sum.getCell(`A${i + 1}`).value, sum.getCell(`B${i + 1}`).value]))
  expect(kv.get('Parent CIDR')).toBe('192.168.0.0/16')
  expect(kv.get('Total address space')).toBe(65536)
  expect(kv.get('Allocated address space')).toBe(2114)
  expect(fs.statSync(path!).size).toBeGreaterThan(5000)
})

test('Excel download in AWS mode includes reserved addresses', async ({ page }) => {
  await page.getByTestId('nav-aws').click()
  await page.getByTestId('example-aws-3tier').click()
  const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+e')])
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile((await dl.path())!)
  const res = wb.getWorksheet('AWS Reserved Addresses')!
  expect(res.rowCount).toBe(1 + 7 * 5)
})

test('CSV import shows a preview with errors and does not silently overwrite', async ({ page }) => {
  await page.getByTestId('example-office').click()
  await page.getByTestId('nav-io').click()
  const csv = 'Name,CIDR,Purpose\nNew,10.10.0.192/26,Guest\nClash,10.10.0.0/25,x\nBad,10.10.0.5/26,y\nNope,banana,z'
  await page.getByLabel('CSV text').fill(csv)
  const prev = page.getByTestId('csv-preview')
  await expect(prev).toContainText('1 valid')
  await expect(prev).toContainText('overlaps')
  await expect(prev).toContainText('10.10.0.0/26') // misaligned row suggests the network address
  await page.getByTestId('apply-csv').click()
  await page.getByTestId('nav-standard').click()
  await toTable(page)
  await expect(rowsOf(page)).toHaveCount(4)
  await expect(page.getByTestId('row-10.10.0.192/26')).toBeVisible()
  // replace mode asks first
  await page.getByTestId('nav-io').click()
  await page.getByLabel('CSV import mode').selectOption('replace')
  await page.getByLabel('CSV text').fill('Name,CIDR\nOnly,10.10.0.0/24')
  await page.getByTestId('apply-csv').click()
  await expect(page.getByRole('alertdialog')).toContainText('Replace all existing allocations?')
  await page.getByTestId('confirm-ok').click()
  await page.getByTestId('nav-standard').click()
  await toTable(page)
  await expect(rowsOf(page)).toHaveCount(1)
  await page.getByTestId('undo').click() // replacement is undoable
  await expect(rowsOf(page)).toHaveCount(4)
})

test('JSON backup round trip, save/open project, and share link', async ({ page, context }) => {
  await page.getByTestId('example-campus').click()
  await page.getByTestId('nav-io').click()
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-json').click()])
  const json = fs.readFileSync((await dl.path())!, 'utf8')
  expect(JSON.parse(json).design.allocations).toHaveLength(6)

  // wipe the design by loading another example, then restore from the backup
  await page.getByTestId('nav-standard').click()
  await page.getByTestId('view-table').click()
  await page.getByRole('checkbox', { name: 'Select all' }).check()
  await page.getByRole('button', { name: /Delete selected/ }).click()
  await page.getByTestId('confirm-ok').click()
  await expect(rowsOf(page)).toHaveCount(0)
  await page.getByTestId('nav-io').click()
  await page.getByLabel('JSON text').fill(json)
  await expect(page.getByTestId('json-preview')).toContainText('6 subnets')
  await page.getByTestId('apply-json').click()
  await page.getByTestId('confirm-ok').click()
  await toTable(page)
  await expect(rowsOf(page)).toHaveCount(6)

  // save + reopen
  await page.getByTestId('save').click()
  await expect(page.getByTestId('toast').last()).toContainText('Saved')
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(page.getByTestId('project-Campus network')).toBeVisible()
  await page.keyboard.press('Escape')

  // share link opens the same design in a fresh browser context
  await page.getByTestId('share').click()
  await page.getByTestId('generate-share').click()
  await expect(page.getByText('Anyone who has the link can decode')).toBeVisible()
  const url = await page.getByTestId('share-url').inputValue()
  expect(url).toContain('#d=')
  const other = await context.browser()!.newContext()
  const p2 = await other.newPage()
  await p2.goto(url)
  await expect(p2.getByRole('alertdialog')).toContainText('Open shared design?')
  await p2.getByTestId('confirm-ok').click()
  await p2.getByTestId('view-table').click()
  await expect(p2.locator('[data-testid^="row-"]')).toHaveCount(6)
  await other.close()
})

test('network analysis reflects the current design', async ({ page }) => {
  await page.getByTestId('example-campus').click()
  await page.getByTestId('nav-analysis').click()
  const a = page.getByTestId('analysis-page')
  await expect(a).toContainText('65,536')
  await expect(a).toContainText('2,114')
  await expect(a).toContainText('192.168.128.0/17')
  await expect(a).toContainText('No overlapping allocations')
  await expect(a).toContainText('How fragmentation is measured')
  await expect(a).toContainText('Your largest available contiguous range is 192.168.128.0/17')
})

test('overlap from an edit is rejected; theme and keyboard help work', async ({ page }) => {
  await page.getByTestId('example-office').click()
  await toTable(page)
  await page.getByTestId('row-10.10.0.0/26').click()
  const cidr = page.getByTestId('field-cidr')
  await cidr.fill('10.10.0.64/26')
  await cidr.blur()
  await expect(page.getByTestId('properties').getByRole('alert')).toContainText('overlaps')
  await page.getByTestId('theme').click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.reload()
  await expect(page.locator('html')).toHaveClass(/dark/) // persisted
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog')).toContainText('Keyboard shortcuts')
})

test('map is interval based: a /8 renders quickly and zoom works', async ({ page }) => {
  const input = page.getByTestId('parent-cidr')
  await input.fill('10.0.0.0/8')
  await input.blur()
  await page.getByTestId('block-10.0.0.0/8').click()
  await page.getByTestId('action-split-1').click()
  const count = await page.locator('[data-testid^="block-"]').count()
  expect(count).toBeLessThan(20)
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect(page.getByTestId('zoom-level')).toHaveText('1.5×')
  const w0 = Number(await page.getByTestId('map-svg').getAttribute('width'))
  await page.getByRole('button', { name: 'Zoom in' }).click()
  const w1 = Number(await page.getByTestId('map-svg').getAttribute('width'))
  expect(w1).toBeGreaterThan(w0)
})

test('large designs stay responsive: 4,096 subnets in every view', async ({ page }) => {
  await page.getByTestId('parent-cidr').fill('10.0.0.0/16')
  await page.getByTestId('parent-cidr').blur()
  await page.getByTestId('block-10.0.0.0/16').click()
  await page.getByTestId('action-split-custom').click()
  await page.getByTestId('split-prefix').selectOption('28')
  await expect(page.getByTestId('split-summary')).toContainText('4,096')
  const t0 = Date.now()
  await page.getByTestId('split-ok').click()
  await expect(page.getByTestId('mini-stats')).toContainText('100.0%')
  await page.getByTestId('view-table').click()
  await expect(page.getByTestId('table-view')).toContainText('4096 of 4096')
  await page.getByTestId('view-tree').click()
  await expect(page.getByTestId('tree-view')).toBeVisible()
  await page.getByTestId('view-map').click()
  expect(await page.locator('[data-testid^="block-"]').count()).toBeLessThan(600) // off-screen blocks are culled
  expect(Date.now() - t0).toBeLessThan(15000)
  // 5,000 subnets would exceed the limit: the dialog refuses
})

test('AWS custom name + AZ appear next to the generated name in the table, Excel and the SVG/PNG/PDF diagram', async ({ page }) => {
  await page.getByTestId('nav-aws').click()
  await page.getByTestId('example-aws-3tier').click()
  await page.getByTestId('view-table').click()
  await page.getByTestId('row-10.0.4.0/24').click()
  const generated = await page.getByTestId('field-name').inputValue()
  expect(generated).not.toBe('')
  await page.getByTestId('field-custom-name').fill('dev-web-01')
  await page.getByTestId('field-custom-name').press('Enter')
  await page.getByTestId('field-az').fill('us-east-1a')
  await page.getByTestId('field-az').press('Enter')
  // generated name is retained; custom name shown alongside it
  await expect(page.getByTestId('field-name')).toHaveValue(generated)
  await expect(page.getByTestId('prop-title')).toHaveText('dev-web-01')
  await expect(page.getByTestId('prop-generated-name')).toContainText(generated)
  const row = page.getByTestId('row-10.0.4.0/24')
  await expect(row).toContainText('dev-web-01')
  await expect(row).toContainText(generated)

  // Excel
  const [xl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+e')])
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile((await xl.path())!)
  const al = wb.getWorksheet('Subnet Allocation')!
  expect(al.getRow(1).getCell('A').value).toBe('Subnet Name')
  expect(al.getRow(1).getCell('B').value).toBe('Custom Name')
  let found = false
  al.eachRow((r) => {
    if (r.getCell('C').value === '10.0.4.0/24') {
      found = true
      expect(r.getCell('A').value).toBe(generated)
      expect(r.getCell('B').value).toBe('dev-web-01')
      expect(r.getCell('P').value).toBe('us-east-1a')
    }
  })
  expect(found).toBe(true)

  // Diagram
  await page.getByTestId('nav-io').click()
  await expect(page.getByTestId('diagram-preview')).toBeVisible()
  const [svgDl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-svg').click()])
  expect(svgDl.suggestedFilename()).toMatch(/-diagram\.svg$/)
  const svg = fs.readFileSync((await svgDl.path())!, 'utf8')
  for (const t of ['dev-web-01', generated, '10.0.4.0/24', 'us-east-1a']) expect(svg).toContain(t)
  // the SVG must parse as real XML in a real browser
  const parsed = await page.evaluate((s) => {
    const doc = new DOMParser().parseFromString(s, 'image/svg+xml')
    return { errors: doc.getElementsByTagName('parsererror').length, subnets: doc.querySelectorAll('[data-subnet]').length }
  }, svg)
  expect(parsed.errors).toBe(0)
  expect(parsed.subnets).toBe(7)

  const [pngDl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-png').click()])
  const png = fs.readFileSync((await pngDl.path())!)
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const w = png.readUInt32BE(16)
  const h = png.readUInt32BE(20)
  expect(w).toBeGreaterThan(1000)
  expect(h).toBeGreaterThan(500)
  // not a blank canvas: far more than a few hundred bytes of compressed pixel data
  expect(png.length).toBeGreaterThan(15000)

  const [pdfDl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-pdf').click()])
  const pdf = fs.readFileSync((await pdfDl.path())!)
  expect(pdf.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4')
  expect(pdf.subarray(-6).toString('latin1')).toContain('%%EOF')
  expect(pdf.toString('latin1')).toContain('/Subtype /Image')
  expect(pdf.length).toBeGreaterThan(15000)
})
