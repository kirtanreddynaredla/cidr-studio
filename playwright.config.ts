import { defineConfig, devices } from '@playwright/test'

// E2E_PROD=1 runs the suite against the production build (served by `vite preview`) instead of the dev server.
const prod = !!process.env.E2E_PROD
const port = prod ? 5198 : 5199

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${port}`, trace: 'retain-on-failure', acceptDownloads: true },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: prod ? `npm run build && npx vite preview --port ${port} --host 127.0.0.1 --strictPort` : `npm run dev -- --port ${port} --host 127.0.0.1 --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
})
