import { defineConfig } from '@playwright/test'

// Flujos críticos sobre la app Electron construida (`pnpm build` antes), con agentes simulados.
export default defineConfig({
  testDir: 'tests/e2e',
  // Flujos largos de varios pasos; con la máquina cargada el arranque de cada app (shell, agentes) se estira.
  timeout: 120_000,
  workers: 1,
  reporter: 'list',
  use: { trace: 'retain-on-failure' }
})
