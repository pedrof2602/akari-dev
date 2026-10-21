import { defineConfig } from '@playwright/test'

// Flujos críticos sobre la app Electron construida (`pnpm build` antes), con agentes simulados.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  reporter: 'list',
  use: { trace: 'retain-on-failure' }
})
