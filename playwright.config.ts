import { defineConfig, devices } from '@playwright/test';

/**
 * E2E runs against a production build on port 3200 with an isolated embedded database and the
 * recorded route fixtures (no third-party network calls). Set E2E_BASE_URL to target a running
 * server instead (e.g. a dev server).
 */
const external = process.env.E2E_BASE_URL;
const PORT = 3200;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1, // tests share the demo device; run serially
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    baseURL: external ?? `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
    channel: 'chromium', // full Chromium build in new headless mode
  },
  webServer: external
    ? undefined
    : {
        command: `node scripts/e2e-server.mjs ${PORT}`,
        url: `http://localhost:${PORT}/api/health`,
        timeout: 300_000,
        reuseExistingServer: false,
      },
});
