import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { botSlug } from '../shared/bots'
import type { MemoryTarget } from '../shared/memory'

// La carpeta de memoria (spec: docs/specs/memoria.md): la persona la ve y la edita con cualquier editor; Akari es el
// único proceso que la escribe y los bots no tienen acceso.
//   <root>/persona.md
//   <root>/<proyecto>-<id8>/proyecto.md
//   <root>/<proyecto>-<id8>/bots/<bot>-<id8>.md
// Se busca por el sufijo `-<id8>`: renombrar un proyecto o un bot no pierde su memoria (se renombra al nombre nuevo).

export interface MemoryPlace {
  projectId: string
  projectName: string
  botId?: string
  botName?: string
}

const id8 = (id: string) => id.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 8)
const entryName = (name: string, id: string) => `${botSlug(name) || 'sin-nombre'}-${id8(id)}`

/** Las entradas del tipo pedido (carpeta o archivo) que terminan en `-<id8><ext>`, por orden alfabético. */
function candidates(dir: string, id: string, ext: string, isDir: boolean): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => (isDir ? e.isDirectory() : e.isFile()) && e.name.endsWith(`-${id8(id)}${ext}`))
    .map((e) => join(dir, e.name))
    .sort()
}

/** Lo que hay en `dir` para `id`: `want` si existe; si no, lo que se encuentre por el sufijo. Nunca renombra. */
function find(dir: string, id: string, want: string, ext: string, isDir: boolean): string {
  const path = join(dir, want + ext)
  return existsSync(path) ? path : (candidates(dir, id, ext, isDir)[0] ?? path)
}

/**
 * Como `find`, pero deja la entrada con el nombre nuevo (solo al escribir). Con más de una que termina igual no adivina:
 * usa la primera sin renombrar. Si otro ya la movió (ENOENT), la vuelve a buscar.
 */
function normalize(dir: string, id: string, want: string, ext: string, isDir: boolean): string {
  const path = join(dir, want + ext)
  if (existsSync(path)) return path
  const found = candidates(dir, id, ext, isDir)
  if (found.length !== 1) return found[0] ?? path
  try {
    renameSync(found[0]!, path)
    return path
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    return find(dir, id, want, ext, isDir)
  }
}

export function createMemoryFiles(dir: string) {
  // Sin barra final ni tramos relativos: `inside` compara prefijos de ruta.
  const root = resolve(dir)
  /**
   * Ningún tramo entre la raíz y `file` es un enlace simbólico (spec D18): un agente que pueda escribir en la carpeta no
   * consigue que Akari lea o escriba fuera de ella. La raíz sí puede serlo (la carpeta de datos movida a otro disco).
   */
  function inside(file: string): boolean {
    for (let p = file; p.startsWith(root + sep); p = dirname(p)) {
      try {
        if (lstatSync(p).isSymbolicLink()) return false
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return false
      }
    }
    return true
  }

  /** `fix`: renombrar al nombre actual lo que se encuentre por el sufijo (al escribir); si no, solo se busca. */
  const projectDir = (p: MemoryPlace, fix = false) => (fix ? normalize : find)(root, p.projectId, entryName(p.projectName, p.projectId), '', true)

  /** `p` hace falta salvo para el perfil de la persona, que es uno solo. */
  function fileOf(target: MemoryTarget, p?: MemoryPlace, fix = false): string {
    if (target === 'user') return join(root, 'persona.md')
    if (!p) throw new Error('memory: falta el proyecto')
    const dir = projectDir(p, fix)
    if (target === 'project') return join(dir, 'proyecto.md')
    if (!p.botId || !p.botName) throw new Error('memory: falta el bot')
    return (fix ? normalize : find)(join(dir, 'bots'), p.botId, entryName(p.botName, p.botId), '.md', false)
  }

  return {
    root,
    projectDir,

    /** Texto del archivo ('' si no existe). `unreadable`: no es un archivo de texto o no se pudo leer. */
    read(target: MemoryTarget, p?: MemoryPlace): { text: string; unreadable: boolean } {
      // Si otro proceso la movió entre buscarla y leerla (ENOENT), se busca una vez más antes de darla por vacía.
      for (let i = 0; ; i++) {
        try {
          const file = fileOf(target, p)
          if (!inside(file)) return { text: '', unreadable: true }
          if (!existsSync(file)) return { text: '', unreadable: false }
          if (!lstatSync(file).isFile()) return { text: '', unreadable: true }
          const text = readFileSync(file, 'utf8')
          return text.includes('\u0000') ? { text: '', unreadable: true } : { text, unreadable: false }
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
            if (i === 0) continue
            return { text: '', unreadable: false }
          }
          return { text: '', unreadable: true }
        }
      }
    },

    /** Escritura atómica (temporal + rename), carpetas `0700` y archivos `0600`. Nunca a través de un enlace simbólico. */
    write(target: MemoryTarget, p: MemoryPlace | undefined, text: string): void {
      const file = fileOf(target, p, true)
      if (!inside(file)) throw new Error('memory: enlace simbólico en la carpeta de memoria')
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      const tmp = `${file}.${process.pid}.tmp`
      // `wx`: un temporal que ya existe (de un cierre a medias, o un enlace puesto ahí) no se sigue; se borra y se crea de nuevo.
      try {
        writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' })
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
        rmSync(tmp, { force: true })
        writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' })
      }
      renameSync(tmp, file)
    },

    ensureDir(dir: string): string {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      return dir
    },

    /** Al borrar un bot: su archivo en cada proyecto. */
    removeBot(botId: string): void {
      if (!existsSync(root)) return
      for (const d of readdirSync(root, { withFileTypes: true })) {
        if (!d.isDirectory()) continue
        const bots = join(root, d.name, 'bots')
        // Un `bots/` que es un enlace apunta fuera de la carpeta: no se borra nada ahí (spec D18).
        if (!existsSync(bots) || lstatSync(bots).isSymbolicLink()) continue
        for (const f of readdirSync(bots)) if (f.endsWith(`-${id8(botId)}.md`)) rmSync(join(bots, f), { force: true })
      }
    }
  }
}

export type MemoryFiles = ReturnType<typeof createMemoryFiles>
