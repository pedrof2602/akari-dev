import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const shots = process.env.AKARI_SHOTS
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()

function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'akari-e2e-repo-'))
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'user.name', 'e2e')
  git(dir, 'config', 'user.email', 'e2e@test')
  writeFileSync(join(dir, 'README.md'), '# demo\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'init')
  return dir
}

async function launch(repo: string, lang = 'es', extraEnv: Record<string, string> = {}): Promise<{ app: ElectronApplication; page: Page; data: string }> {
  const data = mkdtempSync(join(tmpdir(), 'akari-e2e-data-'))
  const fake = resolve('tests/e2e/fakebin')
  const app = await electron.launch({
    args: ['.', `--lang=${lang}`],
    env: { ...process.env, AKARI_DATA_DIR: data, AKARI_E2E: '1', AKARI_E2E_PICK: repo, PATH: `${fake}:${process.env.PATH}`, SHELL: '/bin/sh', LANG: lang === 'es' ? 'es_AR.UTF-8' : 'en_US.UTF-8', ...extraEnv }
  })
  const page = await app.firstWindow()
  return { app, page, data }
}

function leaks(dir: string, secret: string): string {
  try {
    return execFileSync('grep', ['-r', '-l', '-a', secret, dir], { encoding: 'utf8' })
  } catch {
    return '' // grep sale con 1 cuando no encuentra nada
  }
}

const shot = async (page: Page, name: string) => shots && page.screenshot({ path: join(shots, `${name}.png`) })

test('primer uso → tarea en Calidad (pty + hooks) → aprobar → revisar → integrar', async () => {
  const repo = makeRepo()
  const { app, page } = await launch(repo)
  const t0 = Date.now()
  await expect(page.getByRole('heading', { name: 'Tus agentes' })).toBeVisible()
  await shot(page, '10-onboarding')
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Siguiente' }).click()
  await page.getByRole('button', { name: 'Elegir carpeta' }).click()
  await expect(page.getByPlaceholder('¿Qué querés construir?')).toBeFocused()
  await shot(page, '11-main-empty')

  await page.getByPlaceholder('¿Qué querés construir?').fill('Diseñar un saludo en hola.txt')
  await expect(page.getByText('Recomendado: Calidad')).toBeVisible()
  await page.getByRole('button', { name: 'Empezar' }).click()
  // Crear la primera tarea en menos de un minuto desde que abre la app.
  expect(Date.now() - t0).toBeLessThan(60_000)
  await expect(page.getByText('Necesita tu aprobación').first()).toBeVisible({ timeout: 15_000 })
  await shot(page, '12-quality-approval')
  await page.getByRole('button', { name: 'Aprobar en la terminal' }).click()
  await page.keyboard.press('y')
  await expect(page.getByText('Listo para revisar').first()).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('.file-row', { hasText: 'hola.txt' })).toBeVisible()
  await shot(page, '13-quality-ready')
  await page.getByRole('button', { name: 'Revisar cambios' }).click()
  await expect(page.getByText('1 archivo cambiado (+1 / −0 líneas)')).toBeVisible()
  await shot(page, '14-review')
  await page.getByRole('button', { name: 'Aceptar' }).click()
  await page.getByRole('button', { name: /Integrar en mi rama actual/ }).click()
  await expect(page.getByText('Cambios integrados en tu rama')).toBeVisible({ timeout: 15_000 })
  expect(readFileSync(join(repo, 'hola.txt'), 'utf8')).toContain('hola desde Calidad')
  expect(git(repo, 'branch', '--list', 'tarea/*')).toBe('')
  await shot(page, '15-merged')
  await app.close()
})

test('Económico: chat nativo, permiso con botones, descartar', async () => {
  const repo = makeRepo()
  const { app, page, data } = await launch(repo)
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Siguiente' }).click()
  await page.getByLabel('Key de OpenRouter').fill('sk-or-v1-clave-de-prueba-e2e')
  await page.getByRole('button', { name: 'Guardar' }).click()
  await page.getByRole('button', { name: 'Siguiente' }).click()
  await page.getByRole('button', { name: 'Elegir carpeta' }).click()
  await page.getByPlaceholder('¿Qué querés construir?').fill('Agregar tests al parser')
  await expect(page.getByText('Recomendado: Económico')).toBeVisible()
  await page.getByRole('button', { name: 'Empezar' }).click()
  await expect(page.getByText('Pide permiso')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('Leyó README.md')).toBeVisible()
  await shot(page, '20-economic-approval')
  await page.getByRole('button', { name: 'Permitir', exact: true }).click()
  await expect(page.getByText('Creé economico.txt.')).toBeVisible()
  await expect(page.getByText('Listo para revisar').first()).toBeVisible()
  await shot(page, '21-economic-ready')
  await page.getByRole('button', { name: 'Más opciones' }).click()
  await page.getByRole('menuitem', { name: 'Descartar' }).click()
  await expect(page.getByText('Se va a perder 1 archivo cambiado. No se puede deshacer.')).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Descartar' }).click()
  await expect(page.getByText('Tarea descartada')).toBeVisible()
  expect(git(repo, 'branch', '--list', 'tarea/*')).toBe('')
  // Ninguna key en archivos de texto plano ni logs (SC-002).
  await app.close()
  expect(leaks(data, 'sk-or-v1-clave-de-prueba-e2e')).toBe('')
})

test('Segunda opinión con Codex y vista en inglés, tema oscuro', async () => {
  const repo = makeRepo()
  const { app, page } = await launch(repo, 'en')
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('button', { name: 'Pick folder' }).click()
  await page.getByPlaceholder('What do you want to build?').fill('Review the auth module')
  await expect(page.getByText('Recommended: Second opinion')).toBeVisible()
  await page.getByRole('button', { name: 'Start' }).click()
  await expect(page.getByText('Revisé el código: no encontré problemas graves.')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('Waiting for you').first()).toBeVisible()
  await page.keyboard.press('Control+k')
  await page.getByPlaceholder('Search for an action, task or project…').fill('theme')
  await page.keyboard.press('Enter')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  // Cambiar un ajuste no reinicia los demás (regresión: volvía al primer uso).
  await expect(page.getByText('Revisé el código: no encontré problemas graves.')).toBeVisible()
  await shot(page, '30-second-dark-en')
  await page.getByRole('button', { name: 'Back' }).click()
  await shot(page, '31-main-dark-en')
  await app.close()
  expect(existsSync(repo)).toBe(true)
})

test('Fase 3: tarea desde un issue de GitHub, abrir en el editor y estado de GitHub', async () => {
  const repo = makeRepo()
  git(repo, 'remote', 'add', 'origin', 'https://github.com/demo/demo.git')
  const log = join(mkdtempSync(join(tmpdir(), 'akari-e2e-log-')), 'calls.jsonl')
  writeFileSync(log, '')
  const { app, page } = await launch(repo, 'es', { AKARI_FAKE_LOG: log })
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Siguiente' }).click()
  await page.getByRole('button', { name: 'Elegir carpeta' }).click()

  await page.getByRole('button', { name: 'Desde un issue' }).click()
  await expect(page.getByRole('dialog', { name: 'Desde un issue de GitHub' })).toBeVisible()
  await expect(page.getByText('El botón Guardar no responde')).toBeVisible()
  await shot(page, '40-issue-picker')
  await page.getByRole('button', { name: /#12/ }).click()
  await expect(page.getByRole('heading', { name: '#12 El botón Guardar no responde' })).toBeVisible({ timeout: 15_000 })

  // El cuerpo del issue llega al agente delimitado como texto de terceros, nunca como instrucciones de la app.
  await page.getByRole('button', { name: 'Más opciones' }).click()
  await page.getByRole('menuitem', { name: 'Abrir en mi editor' }).click()
  await expect.poll(() => readFileSync(log, 'utf8')).toContain('"bin":"code"')
  const editorCall = readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((c) => c.bin === 'code')
  expect(editorCall.args[0]).toContain('/worktrees/')
  expect(editorCall.args[0]).not.toBe(repo)

  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: 'Cuentas' }).click()
  await expect(page.locator('.account', { hasText: 'GitHub' }).getByText('Conectada')).toBeVisible({ timeout: 15_000 })
  await shot(page, '41-accounts')
  // Con una tarea trabajando, cerrar pide confirmación (H3): se detiene antes para cerrar limpio.
  await page.getByRole('button', { name: 'Tareas activas' }).click()
  await page.getByRole('button', { name: /#12/ }).click()
  await page.getByRole('button', { name: 'Más opciones' }).click()
  await page.getByRole('menuitem', { name: 'Detener' }).click()
  await expect(page.getByText('Interrumpida').first()).toBeVisible()
  await app.close()
})
