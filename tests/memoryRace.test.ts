import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { tmp } from './helpers'

// Simula que otro proceso mueve el archivo entre buscarlo y usarlo: la primera llamada a la función falla con ENOENT.
const fail = vi.hoisted(() => ({ read: 0, rename: 0, renameCode: 'ENOENT', readCode: 'ENOENT' }))
vi.mock('node:fs', async (orig) => {
  const fs = await orig<typeof import('node:fs')>()
  return {
    ...fs,
    readFileSync: ((...a: Parameters<typeof fs.readFileSync>) => {
      if (fail.read > 0) {
        fail.read--
        throw Object.assign(new Error('x'), { code: fail.readCode })
      }
      return fs.readFileSync(...a)
    }) as typeof fs.readFileSync,
    renameSync: ((from: string, to: string) => {
      if (fail.rename > 0 && !String(from).endsWith('.tmp')) {
        fail.rename--
        throw Object.assign(new Error('x'), { code: fail.renameCode })
      }
      return fs.renameSync(from, to)
    }) as typeof fs.renameSync
  }
})

const { createMemoryFiles } = await import('../src/main/memoryFiles')

const P = { projectId: 'p1234567-aaaa', projectName: 'Mi App' }

describe('memoria: carrera entre procesos', () => {
  beforeEach(() => {
    fail.read = 0
    fail.rename = 0
    fail.renameCode = 'ENOENT'
    fail.readCode = 'ENOENT'
  })

  function withFile(): { root: string; f: ReturnType<typeof createMemoryFiles> } {
    const root = tmp()
    mkdirSync(join(root, 'mi-app-p1234567'))
    writeFileSync(join(root, 'mi-app-p1234567', 'proyecto.md'), 'hola')
    return { root, f: createMemoryFiles(root) }
  }

  it('si el archivo desaparece al leerlo, se busca una vez más y se lee', () => {
    const { f } = withFile()
    fail.read = 1
    expect(f.read('project', P)).toEqual({ text: 'hola', unreadable: false })
  })

  it('si sigue sin estar tras el reintento, es una memoria vacía y no «ilegible»', () => {
    const { f } = withFile()
    fail.read = 5
    expect(f.read('project', P)).toEqual({ text: '', unreadable: false })
    expect(fail.read).toBe(3) // un intento y un solo reintento
  })

  it('un error de lectura que no es ENOENT sí es «ilegible»', () => {
    const { f } = withFile()
    fail.read = 1
    fail.readCode = 'EACCES'
    expect(f.read('project', P)).toEqual({ text: '', unreadable: true })
  })

  it('al escribir con el proyecto renombrado, si otro ya movió la carpeta (ENOENT) usa la que haya', () => {
    const { root, f } = withFile()
    // La carpeta se llama distinto del nombre actual, así que `write` intenta renombrarla.
    const renamed = { ...P, projectName: 'Nombre Nuevo' }
    fail.rename = 1
    f.write('project', renamed, 'nuevo')
    // Nada se perdió ni quedó un temporal suelto: el texto está en alguna carpeta del proyecto.
    const dirs = [join(root, 'mi-app-p1234567'), join(root, 'nombre-nuevo-p1234567')]
    const found = dirs.map((d) => { try { return readFileSync(join(d, 'proyecto.md'), 'utf8') } catch { return null } })
    expect(found).toContain('nuevo')
    expect(f.read('project', renamed).text).toBe('nuevo')
  })

  it('un error de renombrado que no es ENOENT se propaga y no pierde el archivo original', () => {
    const { root, f } = withFile()
    fail.rename = 1
    fail.renameCode = 'EACCES'
    expect(() => f.write('project', { ...P, projectName: 'Nombre Nuevo' }, 'nuevo')).toThrow()
    expect(readFileSync(join(root, 'mi-app-p1234567', 'proyecto.md'), 'utf8')).toBe('hola')
  })
})
