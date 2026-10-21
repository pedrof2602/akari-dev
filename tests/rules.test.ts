import { describe, expect, it } from 'vitest'
import { classifyCommand, classifyTool } from '../src/main/risk'
import { recommendMode } from '../src/main/recommend'
import { slugify } from '../src/main/git'
import { SecretStore, type Cipher } from '../src/main/secrets'
import { Logger } from '../src/main/logger'
import { categorize, parseBullets, sortFiles } from '../src/main/review'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmp } from './helpers'

describe('riesgo', () => {
  it.each([
    ['npm install', 'safe'],
    ['git status', 'safe'],
    ['pnpm test', 'safe'],
    ['curl https://x', 'review'],
    ['make', 'review'],
    ['rm -rf dist', 'danger'],
    ['git push origin main', 'danger'],
    ['git reset --hard HEAD~1', 'danger'],
    ['sudo dnf install x', 'danger'],
    ['npm run format', 'review']
  ])('%s → %s', (cmd, risk) => expect(classifyCommand(cmd).risk).toBe(risk))
  it('escribir fuera del worktree es "cuidado"', () => {
    expect(classifyTool('Write', { file_path: '/etc/passwd' }, '/wt').risk).toBe('danger')
    expect(classifyTool('Edit', { file_path: '/wt/src/a.ts' }, '/wt')).toMatchObject({ risk: 'review', action: 'Edit src/a.ts' })
  })
})

describe('recomendación de modo', () => {
  it.each([
    ['Revisá el módulo de pagos', 'second'],
    ['Auditá la seguridad del login', 'second'],
    ['Diseñar la arquitectura del sistema de plugins', 'quality'],
    ['Agregar tests al parser', 'economic'],
    ['Renombrar getUser a fetchUser', 'economic'],
    ['Arreglar typo', 'economic']
  ])('%s → %s', (goal, mode) => expect(recommendMode(goal, true).mode).toBe(mode))
  it('sin key de OpenRouter nunca recomienda Económico', () => expect(recommendMode('Agregar tests', false).mode).toBe('quality'))
})

describe('slug de rama', () => {
  it('ASCII, minúsculas, guiones, máx 40', () => {
    expect(slugify('Arreglá el botón de "Guardar" ¡ya!')).toBe('arregla-el-boton-de-guardar-ya')
    expect(slugify('x'.repeat(100)).length).toBe(40)
    expect(slugify('¿¿??')).toBe('tarea')
  })
})

const fakeCipher = (backend: string): Cipher => ({
  isEncryptionAvailable: () => true,
  backend: () => backend,
  encrypt: (s) => Buffer.from(Buffer.from(s).toString('base64').split('').reverse().join('')),
  decrypt: (b) => Buffer.from(b.toString().split('').reverse().join(''), 'base64').toString()
})

describe('secretos', () => {
  it('sin llavero se niega a persistir y deja la key solo en memoria', () => {
    const dir = tmp()
    const s = new SecretStore(join(dir, 'secrets.bin'), fakeCipher('basic_text'))
    expect(s.set('openrouter', 'sk-or-v1-abcdef123456')).toBe('session')
    expect(s.get('openrouter')).toBe('sk-or-v1-abcdef123456')
    expect(readdirSync(dir)).toEqual([])
  })
  it('con llavero la guarda cifrada (nunca en texto plano)', () => {
    const dir = tmp()
    const s = new SecretStore(join(dir, 'secrets.bin'), fakeCipher('gnome_libsecret'))
    expect(s.set('openrouter', 'sk-or-v1-abcdef123456')).toBe('saved')
    expect(readFileSync(join(dir, 'secrets.bin'), 'utf8')).not.toContain('sk-or-v1-abcdef123456')
    expect(new SecretStore(join(dir, 'secrets.bin'), fakeCipher('gnome_libsecret')).get('openrouter')).toBe('sk-or-v1-abcdef123456')
  })
  it('el logger tapa secretos conocidos y con formato de key', () => {
    const dir = tmp()
    const log = new Logger(dir, () => ['mi-secreto-largo'])
    log.info('token mi-secreto-largo y sk-or-v1-zzzzzzzzzzzz')
    const text = readFileSync(join(dir, 'akari.log'), 'utf8')
    expect(text).not.toContain('mi-secreto-largo')
    expect(text).not.toContain('sk-or-v1-zzzz')
  })
})

describe('revisión', () => {
  it('ordena código, tests, docs, config y lockfiles', () => {
    const files = ['pnpm-lock.yaml', 'README.md', 'src/a.test.ts', 'package.json', 'src/a.ts'].map((path) => ({ path }))
    expect(sortFiles(files).map((f) => f.path)).toEqual(['src/a.ts', 'src/a.test.ts', 'README.md', 'package.json', 'pnpm-lock.yaml'])
    expect(categorize('Cargo.lock')).toBe('lock')
  })
  it('extrae viñetas del modelo', () => {
    expect(parseBullets('- Uno\n* Dos\n\n1. Tres\n')).toEqual(['Uno', 'Dos', 'Tres'])
  })
})

describe('ajustes', () => {
  it('actualizar un campo no pisa los demás con valores por defecto', async () => {
    const { SettingsFile } = await import('../src/main/settings')
    const s = new SettingsFile(join(tmp(), 'settings.json'))
    s.update({ onboarded: true, guide: 'expert' })
    s.update({ theme: 'dark' })
    expect(s.get()).toMatchObject({ onboarded: true, guide: 'expert', theme: 'dark' })
  })
  it('un JSON corrupto se aparta y se arranca con valores por defecto', async () => {
    const { SettingsFile } = await import('../src/main/settings')
    const { writeFileSync } = await import('node:fs')
    const dir = tmp()
    writeFileSync(join(dir, 'settings.json'), '{ roto')
    const s = new SettingsFile(join(dir, 'settings.json'))
    expect(s.recoveredFromCorrupt).toBe(true)
    expect(readdirSync(dir).some((f) => f.startsWith('settings.json.corrupto-'))).toBe(true)
  })
})
