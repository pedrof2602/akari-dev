import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import { TaskError } from './tasks'

// Imágenes adjuntas (por ejemplo, la captura de un bug). Viven en la carpeta de datos de la app, nunca en la copia
// del proyecto (así no terminan en un commit). La interfaz solo puede referirse a archivos que guardó la app.

const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
const MAX_BYTES = 10 * 1024 * 1024
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

export interface Attachment {
  path: string
  name: string
  size: number
}

export function createAttachments(root: string) {
  const staging = join(root, 'staging')
  const taskDir = (taskId: string) => join(root, 'tasks', taskId.replace(/[^A-Za-z0-9-]/g, ''))
  const inside = (p: string, dir: string) => resolve(p).startsWith(resolve(dir) + sep)

  return {
    taskDir,

    /** Guarda una imagen que mandó la interfaz (base64). Solo PNG, JPEG, GIF o WebP de hasta 10 MB. */
    save(name: string, mime: string, base64: string): Attachment {
      const ext = TYPES[mime]
      if (!ext) throw new TaskError('attachment_type')
      const buf = Buffer.from(base64, 'base64')
      if (!buf.length || buf.length > MAX_BYTES) throw new TaskError('attachment_size')
      mkdirSync(staging, { recursive: true })
      const safe = basename(name).replace(/[^\w.-]+/g, '_').replace(/\.[^.]*$/, '').slice(0, 60) || 'imagen'
      const path = join(staging, `${randomUUID().slice(0, 8)}-${safe}.${ext}`)
      writeFileSync(path, buf, { mode: 0o600 })
      return { path, name: `${safe}.${ext}`, size: buf.length }
    },

    /**
     * Pasa las imágenes a la carpeta de la tarea (la que el agente puede leer). Rechaza cualquier ruta que no haya
     * guardado la app: la interfaz no puede hacer leer al agente un archivo cualquiera.
     */
    adopt(taskId: string, paths: string[]): string[] {
      const dest = taskDir(taskId)
      mkdirSync(dest, { recursive: true })
      return paths.map((p) => {
        if (inside(p, dest) && existsSync(p)) return resolve(p)
        if (!inside(p, staging) || !existsSync(p)) throw new TaskError('attachment_missing', basename(p))
        const to = join(dest, basename(p))
        renameSync(p, to)
        return to
      })
    },

    /** Al arrancar: borra lo que quedó sin usar o es de hace más de 30 días. */
    cleanup(now = Date.now()): void {
      for (const dir of [staging, join(root, 'tasks')]) {
        if (!existsSync(dir)) continue
        for (const e of readdirSync(dir)) {
          const p = join(dir, e)
          try {
            if (now - statSync(p).mtimeMs > MAX_AGE_MS) rmSync(p, { recursive: true, force: true })
          } catch {
            /* ya no está */
          }
        }
      }
    }
  }
}

export type Attachments = ReturnType<typeof createAttachments>

/** Texto que acompaña al mensaje para Claude: la ruta de cada imagen, que lee con su herramienta Read. */
export function imagesNote(paths: string[], lang: 'es' | 'en'): string {
  if (!paths.length) return ''
  const head = lang === 'es' ? 'Imágenes adjuntas (miralas con la herramienta Read):' : 'Attached images (look at them with the Read tool):'
  return `\n\n${head}\n${paths.map((p) => `- ${p}`).join('\n')}`
}
