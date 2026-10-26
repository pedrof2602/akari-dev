import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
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

/** Lo que hay en `dir` que termina en `-<id8><ext>`, renombrado a `want` si cambió el nombre. */
function locate(dir: string, id: string, want: string, ext: string): string {
  const path = join(dir, want + ext)
  if (existsSync(path) || !existsSync(dir)) return path
  const found = readdirSync(dir).find((f) => f.endsWith(`-${id8(id)}${ext}`))
  if (!found) return path
  renameSync(join(dir, found), path)
  return path
}

export function createMemoryFiles(root: string) {
  const projectDir = (p: MemoryPlace) => locate(root, p.projectId, entryName(p.projectName, p.projectId), '')

  /** `p` hace falta salvo para el perfil de la persona, que es uno solo. */
  function fileOf(target: MemoryTarget, p?: MemoryPlace): string {
    if (target === 'user') return join(root, 'persona.md')
    if (!p) throw new Error('memory: falta el proyecto')
    const dir = projectDir(p)
    if (target === 'project') return join(dir, 'proyecto.md')
    if (!p.botId || !p.botName) throw new Error('memory: falta el bot')
    return locate(join(dir, 'bots'), p.botId, entryName(p.botName, p.botId), '.md')
  }

  return {
    root,
    projectDir,

    /** Texto del archivo ('' si no existe). `unreadable`: no es un archivo de texto o no se pudo leer. */
    read(target: MemoryTarget, p?: MemoryPlace): { text: string; unreadable: boolean } {
      try {
        const file = fileOf(target, p)
        if (!existsSync(file)) return { text: '', unreadable: false }
        if (!statSync(file).isFile()) return { text: '', unreadable: true }
        const text = readFileSync(file, 'utf8')
        return text.includes('\u0000') ? { text: '', unreadable: true } : { text, unreadable: false }
      } catch {
        return { text: '', unreadable: true }
      }
    },

    /** Escritura atómica (temporal + rename), carpetas `0700` y archivos `0600`. */
    write(target: MemoryTarget, p: MemoryPlace | undefined, text: string): void {
      const file = fileOf(target, p)
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      const tmp = `${file}.${process.pid}.tmp`
      writeFileSync(tmp, text, { mode: 0o600 })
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
        if (!existsSync(bots)) continue
        for (const f of readdirSync(bots)) if (f.endsWith(`-${id8(botId)}.md`)) rmSync(join(bots, f), { force: true })
      }
    }
  }
}

export type MemoryFiles = ReturnType<typeof createMemoryFiles>
