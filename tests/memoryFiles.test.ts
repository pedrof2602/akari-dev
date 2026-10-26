import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { MIGRATIONS, Store } from '../src/main/db'
import { createMemoryFiles } from '../src/main/memoryFiles'
import { tmp } from './helpers'

const P = { projectId: 'p1234567-aaaa', projectName: 'Mi App', botId: 'b7654321-bbbb', botName: 'Tester' }

describe('memoria: archivos', () => {
  it('escribe en la carpeta del proyecto y del bot, con permisos solo para la persona', () => {
    const root = join(tmp(), 'memoria')
    const f = createMemoryFiles(root)
    f.write('project', P, 'usa pnpm')
    f.write('bot', P, 'tests chicos')
    f.write('user', P, 'habla español')
    expect(readFileSync(join(root, 'mi-app-p1234567', 'proyecto.md'), 'utf8')).toBe('usa pnpm')
    expect(readFileSync(join(root, 'mi-app-p1234567', 'bots', 'tester-b7654321.md'), 'utf8')).toBe('tests chicos')
    expect(readFileSync(join(root, 'persona.md'), 'utf8')).toBe('habla español')
    expect(statSync(join(root, 'mi-app-p1234567')).mode & 0o777).toBe(0o700)
    expect(statSync(join(root, 'mi-app-p1234567', 'proyecto.md')).mode & 0o777).toBe(0o600)
    // Sin temporales sueltos.
    expect(readdirSync(join(root, 'mi-app-p1234567'))).toEqual(['bots', 'proyecto.md'])
  })

  it('un archivo que no existe es una memoria vacía; uno ilegible avisa', () => {
    const root = tmp()
    const f = createMemoryFiles(root)
    expect(f.read('project', P)).toEqual({ text: '', unreadable: false })
    mkdirSync(join(root, 'persona.md'))
    expect(f.read('user', P)).toEqual({ text: '', unreadable: true })
    mkdirSync(join(root, 'mi-app-p1234567'))
    writeFileSync(join(root, 'mi-app-p1234567', 'proyecto.md'), 'a\u0000b')
    expect(f.read('project', P)).toEqual({ text: '', unreadable: true })
  })

  it('renombrar el proyecto o el bot no pierde la memoria', () => {
    const root = tmp()
    const f = createMemoryFiles(root)
    f.write('project', P, 'del proyecto')
    f.write('bot', P, 'del bot')
    const renamed = { ...P, projectName: 'Otra App', botName: 'QA' }
    expect(f.read('project', renamed).text).toBe('del proyecto')
    expect(f.read('bot', renamed).text).toBe('del bot')
    expect(existsSync(join(root, 'otra-app-p1234567', 'bots', 'qa-b7654321.md'))).toBe(true)
    expect(existsSync(join(root, 'mi-app-p1234567'))).toBe(false)
  })

  it('borrar un bot borra su archivo en cada proyecto y deja la memoria del proyecto', () => {
    const root = tmp()
    const f = createMemoryFiles(root)
    const other = { ...P, projectId: 'p9999999', projectName: 'Otro' }
    f.write('bot', P, 'x')
    f.write('bot', other, 'y')
    f.write('project', P, 'queda')
    f.removeBot(P.botId)
    expect(f.read('bot', P).text).toBe('')
    expect(f.read('bot', other).text).toBe('')
    expect(f.read('project', P).text).toBe('queda')
  })
})

describe('memoria: migración v11', () => {
  it('desde v10 deja respaldo y la tabla de cambios', () => {
    const file = join(tmp(), 'db.sqlite')
    // Una base nueva llega a la última versión; para probar el salto 10 → 11 se arma con las primeras diez.
    new Store(file).close()
    const v10 = new Database(file)
    v10.exec('DROP TABLE memory_changes')
    v10.pragma('user_version = 10')
    v10.close()
    const store = new Store(file)
    expect(existsSync(`${file}.v10.bak`)).toBe(true)
    expect(store.db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length)
    const c = store.addMemoryChange({ botId: null, taskId: null, projectId: null, target: 'user', op: { kind: 'add', target: 'user', text: 'x' }, beforeText: '', afterText: 'x', status: 'pending', reason: 'user' })
    expect(store.getMemoryChange(c.id)).toMatchObject({ target: 'user', op: { kind: 'add', text: 'x' }, status: 'pending', reason: 'user' })
    store.close()
  })
})
