import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { MIGRATIONS, Store, revertFlowsFile } from '../src/main/db'
import { createMemoryFiles } from '../src/main/memoryFiles'
import type { MemoryChange } from '../src/shared/memory'
import { tmp } from './helpers'

const P = { projectId: 'p1234567-aaaa', projectName: 'Mi App', botId: 'b7654321-bbbb', botName: 'Tester' }

describe('memoria: enlaces simbólicos (spec D18)', () => {
  /** Un archivo fuera de la carpeta de memoria, como sería `~/.ssh/id_rsa`. */
  const outside = () => {
    const f = join(tmp(), 'secreto')
    writeFileSync(f, 'CLAVE PRIVADA')
    return f
  }

  it('persona.md como enlace se lee ilegible y escribir no toca el destino', () => {
    const root = tmp()
    const target = outside()
    symlinkSync(target, join(root, 'persona.md'))
    const f = createMemoryFiles(root)
    expect(f.read('user', P)).toEqual({ text: '', unreadable: true })
    expect(() => f.write('user', P, 'pisado')).toThrow()
    expect(readFileSync(target, 'utf8')).toBe('CLAVE PRIVADA')
  })

  it('bots/ o la carpeta del proyecto como enlace dan ilegible', () => {
    const root = tmp()
    const elsewhere = tmp()
    writeFileSync(join(elsewhere, 'tester-b7654321.md'), 'ajeno')
    writeFileSync(join(elsewhere, 'proyecto.md'), 'ajeno')
    mkdirSync(join(root, 'mi-app-p1234567'))
    symlinkSync(elsewhere, join(root, 'mi-app-p1234567', 'bots'))
    const f = createMemoryFiles(root)
    expect(f.read('bot', P)).toEqual({ text: '', unreadable: true })
    expect(f.read('project', P)).toEqual({ text: '', unreadable: false })
    const root2 = tmp()
    symlinkSync(elsewhere, join(root2, 'mi-app-p1234567'))
    expect(createMemoryFiles(root2).read('project', P)).toEqual({ text: '', unreadable: true })
    expect(() => createMemoryFiles(root2).write('project', P, 'pisado')).toThrow()
    expect(readFileSync(join(elsewhere, 'proyecto.md'), 'utf8')).toBe('ajeno')
  })

  it('borrar un bot no entra en un bots/ que es un enlace', () => {
    const root = tmp()
    const elsewhere = tmp()
    writeFileSync(join(elsewhere, 'tester-b7654321.md'), 'ajeno')
    mkdirSync(join(root, 'mi-app-p1234567'))
    symlinkSync(elsewhere, join(root, 'mi-app-p1234567', 'bots'))
    createMemoryFiles(root).removeBot(P.botId)
    expect(readFileSync(join(elsewhere, 'tester-b7654321.md'), 'utf8')).toBe('ajeno')
  })

  it('una raíz con barra final igual detecta los enlaces', () => {
    const root = tmp()
    symlinkSync(outside(), join(root, 'persona.md'))
    expect(createMemoryFiles(`${root}/`).read('user')).toEqual({ text: '', unreadable: true })
  })

  it('la raíz puede ser un enlace (carpeta de datos movida)', () => {
    const real = tmp()
    const link = join(tmp(), 'memoria')
    symlinkSync(real, link)
    const f = createMemoryFiles(link)
    f.write('project', P, 'usa pnpm')
    expect(f.read('project', P)).toEqual({ text: 'usa pnpm', unreadable: false })
    expect(readFileSync(join(real, 'mi-app-p1234567', 'proyecto.md'), 'utf8')).toBe('usa pnpm')
  })

  it('un temporal que ya existe como enlace no se sigue', () => {
    const root = tmp()
    const target = outside()
    symlinkSync(target, join(root, `persona.md.${process.pid}.tmp`))
    const f = createMemoryFiles(root)
    f.write('user', P, 'habla español')
    expect(readFileSync(target, 'utf8')).toBe('CLAVE PRIVADA')
    expect(f.read('user', P)).toEqual({ text: 'habla español', unreadable: false })
    expect(readdirSync(root)).toEqual(['persona.md'])
  })
})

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
    // Leer no renombra nada; escribir sí deja los nombres nuevos.
    expect(readdirSync(root)).toEqual(['mi-app-p1234567'])
    f.write('bot', renamed, 'del bot, otra vez')
    expect(existsSync(join(root, 'otra-app-p1234567', 'bots', 'qa-b7654321.md'))).toBe(true)
    expect(existsSync(join(root, 'mi-app-p1234567'))).toBe(false)
    expect(f.read('project', renamed).text).toBe('del proyecto')
  })

  it('por el sufijo, un proyecto solo es una carpeta y un bot solo es un archivo .md', () => {
    const root = tmp()
    const f = createMemoryFiles(root)
    writeFileSync(join(root, 'a-p1234567'), 'no es una carpeta')
    mkdirSync(join(root, 'z-p1234567', 'bots', 'x-b7654321.md'), { recursive: true })
    writeFileSync(join(root, 'z-p1234567', 'proyecto.md'), 'del proyecto')
    writeFileSync(join(root, 'z-p1234567', 'bots', 'y-b7654321.md'), 'del bot')
    expect(f.read('project', P).text).toBe('del proyecto')
    expect(f.read('bot', P)).toEqual({ text: 'del bot', unreadable: false })
  })

  it('con dos carpetas que terminan igual usa la del nombre esperado, y si ninguna lo tiene no renombra', () => {
    const root = tmp()
    const f = createMemoryFiles(root)
    for (const [dir, text] of [['b-p1234567', 'de b'], ['a-p1234567', 'de a']]) {
      mkdirSync(join(root, dir!))
      writeFileSync(join(root, dir!, 'proyecto.md'), text!)
    }
    expect(f.read('project', P).text).toBe('de a')
    f.write('project', P, 'escrito')
    expect(readdirSync(root).sort()).toEqual(['a-p1234567', 'b-p1234567'])
    expect(readFileSync(join(root, 'a-p1234567', 'proyecto.md'), 'utf8')).toBe('escrito')
    mkdirSync(join(root, 'mi-app-p1234567'))
    writeFileSync(join(root, 'mi-app-p1234567', 'proyecto.md'), 'el esperado')
    expect(f.read('project', P).text).toBe('el esperado')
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

  it('una base v11 de antes de seen_at recibe la columna al abrirse', () => {
    const file = join(tmp(), 'db.sqlite')
    new Store(file).close()
    const old = new Database(file)
    old.exec('ALTER TABLE memory_changes DROP COLUMN seen_at')
    old.close()
    const store = new Store(file)
    expect((store.db.pragma('table_info(memory_changes)') as { name: string }[]).some((c) => c.name === 'seen_at')).toBe(true)
    expect(store.listUnreviewedMemory('p1')).toEqual([])
    store.close()
    // Abrirla de nuevo no repite el arreglo.
    new Store(file).close()
  })

  it('revertFlowsFile desde la v11 borra el registro, deja la base en v9 y no toca la carpeta de memoria', () => {
    const dir = tmp()
    const file = join(dir, 'db.sqlite')
    new Store(file).close()
    const f = createMemoryFiles(join(dir, 'memoria'))
    f.write('user', undefined, 'perfil')
    f.write('project', P, 'del proyecto')
    expect(revertFlowsFile(file)).toBe(true)
    const db = new Database(file)
    expect(db.pragma('user_version', { simple: true })).toBe(9)
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'memory_changes'").get()).toBeUndefined()
    db.close()
    expect(f.read('user').text).toBe('perfil')
    expect(f.read('project', P).text).toBe('del proyecto')
  })
})

describe('memoria: historial', () => {
  type Change = Omit<MemoryChange, 'id' | 'createdAt' | 'seenAt'>
  const change = (o: Partial<Change> = {}): Change => ({
    botId: null, taskId: null, projectId: null, target: 'user', op: { kind: 'add', target: 'user', text: 'x' }, beforeText: 'antes', afterText: 'después', status: 'applied', reason: null, ...o
  })

  it('la poda borra el texto de los cambios resueltos más viejos de esa memoria, nunca lo pendiente ni otras memorias', () => {
    const store = new Store(join(tmp(), 'db.sqlite'))
    const pending = store.addMemoryChange(change({ status: 'pending', reason: 'user' }))
    const old = Array.from({ length: 5 }, () => store.addMemoryChange(change()))
    const kept = Array.from({ length: 50 }, (_, i) => store.addMemoryChange(change({ status: i % 2 ? 'applied' : 'undone' })))
    store.db.prepare("INSERT INTO projects (id, name, path, created_at) VALUES ('p1', 'P', '/p', 0)").run()
    const otherMemory = store.addMemoryChange(change({ target: 'project', projectId: 'p1' }))
    store.pruneMemoryChanges({ target: 'user', projectId: null, botId: null })
    for (const c of old) expect(store.getMemoryChange(c.id)).toMatchObject({ status: 'applied', beforeText: null, afterText: null })
    for (const c of kept) expect(store.getMemoryChange(c.id)).toMatchObject({ beforeText: 'antes', afterText: 'después' })
    expect(store.getMemoryChange(pending.id)!.beforeText).toBe('antes')
    expect(store.getMemoryChange(otherMemory.id)!.beforeText).toBe('antes')
    store.close()
  })

  it('la poda no borra el texto de los cambios del proyecto sin revisar (spec FR-056)', () => {
    const store = new Store(join(tmp(), 'db.sqlite'))
    store.db.prepare("INSERT INTO projects (id, name, path, created_at) VALUES ('p1', 'P', '/p', 0)").run()
    const proj = (o: Partial<Change> = {}) => store.addMemoryChange(change({ target: 'project', projectId: 'p1', op: { kind: 'add', target: 'project', text: 'x' }, ...o }))
    const unseen = Array.from({ length: 5 }, () => proj())
    const seen = Array.from({ length: 5 }, () => proj())
    store.markMemorySeen('p1', seen.map((c) => c.id))
    Array.from({ length: 50 }, () => proj({ status: 'undone' }))
    store.pruneMemoryChanges({ target: 'project', projectId: 'p1', botId: null })
    for (const c of unseen) expect(store.getMemoryChange(c.id)).toMatchObject({ beforeText: 'antes', seenAt: null })
    for (const c of seen) expect(store.getMemoryChange(c.id)).toMatchObject({ beforeText: null })
    store.close()
  })

  it('marcar como visto: solo cambios aplicados del proyecto, por id o todos', () => {
    const store = new Store(join(tmp(), 'db.sqlite'))
    store.db.prepare("INSERT INTO projects (id, name, path, created_at) VALUES ('p1', 'P', '/p', 0), ('p2', 'Q', '/q', 0)").run()
    const proj = (o: Partial<Change> = {}) => store.addMemoryChange(change({ target: 'project', projectId: 'p1', ...o }))
    const [a, b] = [proj(), proj()]
    proj({ status: 'pending', reason: 'external' })
    proj({ status: 'accepted' })
    proj({ target: 'bot' })
    proj({ projectId: 'p2' })
    expect(store.listUnreviewedMemory('p1').map((c) => c.id)).toEqual([b.id, a.id])
    expect(store.markMemorySeen('p1', [a.id])).toBe(1)
    expect(store.listUnreviewedMemory('p1').map((c) => c.id)).toEqual([b.id])
    expect(store.markMemorySeen('p1', [])).toBe(0)
    expect(store.markMemorySeen('p1')).toBe(1)
    expect(store.markMemorySeen('p1')).toBe(0)
    expect(store.listUnreviewedMemory('p2')).toHaveLength(1)
    store.close()
  })
})
