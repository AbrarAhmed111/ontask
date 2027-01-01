import { defineConfig } from '@playwright/test'
import { API_PORT, APP_PORT } from './e2e/settings.mjs'

// npm run test:e2e
// Uses the browser that is installed: Edge on Windows, Chrome elsewhere.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.mjs',
  // One database for all of them.
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  outputDir: 'node_modules/.cache/e2e',
  use: {
    baseURL: `http://localhost:${APP_PORT}`,
    channel: process.platform === 'win32' ? 'msedge' : 'chrome',
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node e2e/backend.mjs',
      url: `http://127.0.0.1:${API_PORT}/auth/v1/.well-known/jwks.json`,
      timeout: 120_000,
    },
    {
      command: 'node e2e/app.mjs',
      url: `http://localhost:${APP_PORT}`,
      timeout: 300_000,
    },
  ],
})
