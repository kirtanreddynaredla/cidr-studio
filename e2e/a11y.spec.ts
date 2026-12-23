import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

async function audit(page: Page, label: string) {
  const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  const bad = res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  const summary = bad.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)
  expect(summary, `${label}: serious/critical a11y violations`).toEqual([])
}

for (const theme of ['light', 'dark'] as const) {
  test(`accessibility (${theme}): workbench, analysis, import/export, dialogs`, async ({ page }) => {
    test.setTimeout(120_000)
    await page.goto('/')
    if (theme === 'dark') await page.getByTestId('theme').click()
    await page.getByTestId('nav-aws').click()
    await page.getByTestId('example-aws-3tier').click()
    await page.getByTestId('block-10.0.4.0/24').click()
    await audit(page, 'AWS workbench map')
    await page.getByTestId('view-table').click()
    await audit(page, 'table')
    await page.getByTestId('view-tree').click()
    await audit(page, 'tree')
    await page.getByTestId('dock-auto').click()
    await audit(page, 'auto allocate')
    await page.getByTestId('dock-validation').click()
    await audit(page, 'validation')
    await page.getByTestId('nav-analysis').click()
    await audit(page, 'analysis')
    await page.getByTestId('nav-io').click()
    await audit(page, 'import/export')
    await page.getByTestId('share').click()
    await audit(page, 'share dialog')
  })
}
