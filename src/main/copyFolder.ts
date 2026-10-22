import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { changedFiles, git, revParse } from './git'
import { TaskError } from './tasks'

// Carpetas sin git: el bot trabaja sobre una COPIA. La copia lleva su propio git (en la carpeta de la app, nunca en la
// carpeta real) para reutilizar la revisión; "aplicar" copia a la carpeta real solo los archivos que no cambiaron
// desde que se hizo la copia. Spec: docs/specs/bots.md §4.

export const COPY_LIMITS = { files: 2000, bytes: 200 * 1024 * 1024 }
const SKIP = new Set(['node_modules', '.git'])

/** Archivos regulares de una carpeta (sin node_modules ni .git); lanza `folder_too_big` si pasa los límites. */
function scan(root: string): { rel: string; size: number }[] {
  const out: { rel: string; size: number }[] = []
  let bytes = 0
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue
      const abs = join(dir, e.name)
      if (e.isDirectory()) walk(abs)
      else if (e.isFile()) {
        const size = lstatSync(abs).size
        bytes += size
        out.push({ rel: relative(root, abs), size })
        if (out.length > COPY_LIMITS.files || bytes > COPY_LIMITS.bytes) throw new TaskError('folder_too_big', `${COPY_LIMITS.files} / ${COPY_LIMITS.bytes / 1024 / 1024} MB`)
      }
    }
  }
  walk(root)
  return out
}

const GIT_ID = ['-c', 'user.name=Akari Dev', '-c', 'user.email=akari@localhost', '-c', 'commit.gpgsign=false']

/** Copia `src` en `dest`, le hace un git propio con el estado de partida y devuelve ese commit. */
export async function createCopy(src: string, dest: string): Promise<string> {
  const files = scan(src)
  try {
    mkdirSync(dest, { recursive: true })
    for (const f of files) {
      mkdirSync(dirname(join(dest, f.rel)), { recursive: true })
      copyFileSync(join(src, f.rel), join(dest, f.rel))
    }
    const must = async (args: string[]) => {
      const r = await git(dest, args)
      if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim())
    }
    await must(['init', '-q', '-b', 'copia'])
    // Sin conversiones: el contenido comparado con la carpeta real tiene que ser el mismo, byte a byte.
    await must(['config', 'core.autocrlf', 'false'])
    // Sin tu gitignore global y con `-f`: un archivo ignorado que el bot edita o borra tiene que verse en la Revisión.
    // shortcut: un archivo NUEVO que coincide con un .gitignore de la carpeta no se ve; si molesta, listar con `ls-files -o`.
    await must(['config', 'core.excludesFile', '/dev/null'])
    await must(['add', '-A', '-f'])
    await must([...GIT_ID, 'commit', '-q', '--allow-empty', '-m', 'Estado de partida'])
    return await revParse(dest, 'HEAD')
  } catch (e) {
    rmSync(dest, { recursive: true, force: true })
    throw e instanceof TaskError ? e : new TaskError('worktree_failed', (e as Error).message)
  }
}

const blobSha = (buf: Buffer) => createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex')

/** Ruta dentro de la carpeta real; lanza si el archivo (o un enlace en el camino) sale de ella. */
function inside(real: string, rel: string): string {
  const abs = resolve(real, rel)
  const r = relative(real, abs)
  if (!r || r.startsWith('..') || isAbsolute(r)) throw new TaskError('outside_root', rel)
  let probe = dirname(abs)
  while (!existsSync(probe)) probe = dirname(probe)
  const back = relative(realpathSync(real), realpathSync(probe))
  if (back.startsWith('..') || isAbsolute(back)) throw new TaskError('outside_root', rel)
  return abs
}

export type ApplyResult = { ok: true; applied: string[]; skipped: string[] } | { ok: false; conflicts: string[] }

/**
 * Aplica los cambios de la copia a la carpeta real. Antes mira cada archivo que se va a tocar: si en la carpeta real ya
 * no está como cuando se hizo la copia (lo editaste, lo borraste o apareció uno igual), no toca nada y lista los conflictos.
 * Los enlaces simbólicos no se aplican (se devuelven en `skipped`).
 */
export async function applyCopy(copyDir: string, baseCommit: string, real: string): Promise<ApplyResult> {
  const files = await changedFiles(copyDir, baseCommit)
  const baseBlob = async (p: string) => {
    const r = await git(copyDir, ['rev-parse', '--verify', '-q', `${baseCommit}:${p}`])
    return r.code === 0 ? r.stdout.trim() : null
  }
  const current = (abs: string) => {
    try {
      const st = lstatSync(abs)
      return st.isFile() ? blobSha(readFileSync(abs)) : 'no-es-archivo'
    } catch {
      return null
    }
  }
  const conflicts: string[] = []
  const skipped: string[] = []
  const todo: FileTodo[] = []
  for (const f of files) {
    const from = join(copyDir, f.path)
    if (f.kind !== 'deleted' && lstatSync(from).isSymbolicLink()) {
      skipped.push(f.path)
      continue
    }
    const target = inside(real, f.path)
    const now = current(target)
    // Un archivo nuevo puede existir ya en la carpeta real solo si es idéntico; el resto tiene que seguir como estaba.
    if (f.kind === 'added' || f.kind === 'renamed') {
      if (now !== null && now !== blobSha(readFileSync(from))) conflicts.push(f.path)
    } else if (now !== (await baseBlob(f.path))) conflicts.push(f.path)
    if (f.oldPath) {
      const old = inside(real, f.oldPath)
      if (current(old) !== (await baseBlob(f.oldPath))) conflicts.push(f.oldPath)
      todo.push({ remove: old })
    }
    todo.push(f.kind === 'deleted' ? { remove: target } : { from, to: target })
  }
  if (conflicts.length) return { ok: false, conflicts }
  for (const t of todo) {
    if ('remove' in t) rmSync(t.remove, { force: true })
    else {
      mkdirSync(dirname(t.to), { recursive: true })
      copyFileSync(t.from, t.to)
    }
  }
  return { ok: true, applied: files.map((f) => f.path).filter((p) => !skipped.includes(p)), skipped }
}

type FileTodo = { remove: string } | { from: string; to: string }
