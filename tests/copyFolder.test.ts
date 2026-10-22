import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { BotInput } from '../src/main/bots'
import { OR, setup, tmp, waitFor } from './helpers'

const bot = (): BotInput => ({
  projectId: null, name: 'Documentador', icon: 'file-text', description: '', basePrompt: 'Ordená los apuntes.', suggested: OR, autonomy: 'auto',
  expert: { web: true }, skills: [], connectors: [], monthlyCapUsd: null, codexRunsCap: null
})

function folder(): string {
  const dir = tmp('akari-folder-')
  writeFileSync(join(dir, 'a.txt'), 'uno\n')
  mkdirSync(join(dir, 'sub'))
  writeFileSync(join(dir, 'sub', 'b.md'), '# b\n')
  mkdirSync(join(dir, 'node_modules', 'x'), { recursive: true })
  writeFileSync(join(dir, 'node_modules', 'x', 'y.js'), 'no se copia')
  return dir
}

/** El agente edita a.txt, borra sub/b.md y crea report.md en la copia. */
const edits = (task: { worktreePath: string }, cb: { signal: (s: unknown) => void }, prompt: string) => {
  if (!prompt) return
  cb.signal({ type: 'working' })
  writeFileSync(join(task.worktreePath, 'a.txt'), 'uno\ndos\n')
  void import('node:fs').then((fs) => {
    fs.rmSync(join(task.worktreePath, 'sub', 'b.md'))
    fs.writeFileSync(join(task.worktreePath, 'report.md'), '# informe\n')
  })
  setTimeout(() => cb.signal({ type: 'turn_done' }), 40)
}

async function ready(script = edits) {
  const real = folder()
  const h = setup(script as never)
  const p = await h.tm.addFolder(real)
  const b = h.bots.save(bot())
  const t = await h.tm.create({ projectId: p.id, goal: 'Ordenar la carpeta', model: OR, botId: b.id })
  await waitFor(() => h.store.getTask(t.id)?.status === 'ready')
  return { ...h, real, p, b, t }
}

describe('carpetas sin git: el bot trabaja sobre una copia', () => {
  it('solo un bot puede trabajar en una carpeta sin git; las tareas comunes exigen git', async () => {
    const h = setup((() => undefined) as never)
    const p = await h.tm.addFolder(folder())
    expect(p.kind).toBe('folder')
    await expect(h.tm.create({ projectId: p.id, goal: 'x', model: OR })).rejects.toMatchObject({ code: 'not_git_bot_only' })
    expect(h.store.listTasks()).toHaveLength(0)
  })

  it('la copia no trae node_modules ni toca la carpeta real; la revisión lista los archivos cambiados', async () => {
    const { tm, t, real } = await ready()
    expect(t.workdirKind).toBe('copy')
    expect(existsSync(join(t.worktreePath, 'node_modules'))).toBe(false)
    expect(existsSync(join(real, '.git'))).toBe(false)
    expect(readFileSync(join(real, 'a.txt'), 'utf8')).toBe('uno\n')
    expect(existsSync(join(real, 'sub', 'b.md'))).toBe(true)
    const r = await tm.review(t.id)
    expect(r.kind).toBe('copy')
    expect(r.canPr).toBe(false)
    expect(r.files.map((f) => `${f.kind}:${f.path}`).sort()).toEqual(['added:report.md', 'deleted:sub/b.md', 'modified:a.txt'])
  })

  it('aplicar copia los cambios a la carpeta real y borra la copia', async () => {
    const { tm, store, t, real } = await ready()
    const r = await tm.acceptMerge(t.id)
    expect(r.ok).toBe(true)
    expect(readFileSync(join(real, 'a.txt'), 'utf8')).toBe('uno\ndos\n')
    expect(readFileSync(join(real, 'report.md'), 'utf8')).toBe('# informe\n')
    expect(existsSync(join(real, 'sub', 'b.md'))).toBe(false)
    expect(existsSync(join(real, 'node_modules', 'x', 'y.js'))).toBe(true)
    expect(existsSync(t.worktreePath)).toBe(false)
    expect(store.getTask(t.id)?.status).toBe('merged')
    expect(existsSync(join(real, '.git'))).toBe(false)
  })

  it('si un archivo cambió en la carpeta real, no se aplica nada y se listan los conflictos', async () => {
    const { tm, store, t, real } = await ready()
    writeFileSync(join(real, 'a.txt'), 'lo edité yo\n')
    const r = await tm.acceptMerge(t.id)
    expect(r).toMatchObject({ ok: false, reason: 'copy_conflict', files: ['a.txt'] })
    expect(readFileSync(join(real, 'a.txt'), 'utf8')).toBe('lo edité yo\n')
    expect(existsSync(join(real, 'report.md'))).toBe(false)
    expect(existsSync(join(real, 'sub', 'b.md'))).toBe(true)
    expect(store.getTask(t.id)?.status).toBe('ready')
    expect(existsSync(t.worktreePath)).toBe(true)
  })

  it('un archivo que ya existe en la carpeta real con otro contenido también es conflicto; idéntico, no', async () => {
    const a = await ready()
    writeFileSync(join(a.real, 'report.md'), 'otro\n')
    expect(await a.tm.acceptMerge(a.t.id)).toMatchObject({ ok: false, reason: 'copy_conflict', files: ['report.md'] })
    const b = await ready()
    writeFileSync(join(b.real, 'report.md'), '# informe\n')
    expect((await b.tm.acceptMerge(b.t.id)).ok).toBe(true)
  })

  it('descartar borra la copia y deja la carpeta real como estaba', async () => {
    const { tm, store, t, real } = await ready()
    await tm.discard(t.id)
    expect(store.getTask(t.id)?.status).toBe('discarded')
    expect(existsSync(t.worktreePath)).toBe(false)
    expect(readFileSync(join(real, 'a.txt'), 'utf8')).toBe('uno\n')
    expect(existsSync(join(real, 'report.md'))).toBe(false)
  })

  it('un archivo que la carpeta ignora (.gitignore) también se ve en la Revisión y se aplica', async () => {
    const real = folder()
    writeFileSync(join(real, '.gitignore'), '*.log\n')
    writeFileSync(join(real, 'notas.log'), 'viejo\n')
    const h = setup(((task: { worktreePath: string }, cb: { signal: (s: unknown) => void }, prompt: string) => {
      if (!prompt) return
      cb.signal({ type: 'working' })
      writeFileSync(join(task.worktreePath, 'notas.log'), 'nuevo\n')
      setTimeout(() => cb.signal({ type: 'turn_done' }), 30)
    }) as never)
    const p = await h.tm.addFolder(real)
    const b = h.bots.save(bot())
    const t = await h.tm.create({ projectId: p.id, goal: 'Ordenar los logs', model: OR, botId: b.id })
    await waitFor(() => h.store.getTask(t.id)?.status === 'ready')
    expect((await h.tm.review(t.id)).files.map((f) => f.path)).toEqual(['notas.log'])
    expect(await h.tm.acceptMerge(t.id)).toMatchObject({ ok: true })
    expect(readFileSync(join(real, 'notas.log'), 'utf8')).toBe('nuevo\n')
  })

  it('los enlaces simbólicos no se aplican y se informan', async () => {
    const { tm, t, real } = await ready((task: { worktreePath: string }, cb: { signal: (s: unknown) => void }, prompt: string) => {
      if (!prompt) return
      cb.signal({ type: 'working' })
      writeFileSync(join(task.worktreePath, 'ok.txt'), 'ok\n')
      symlinkSync('/etc/hostname', join(task.worktreePath, 'enlace'))
      setTimeout(() => cb.signal({ type: 'turn_done' }), 30)
    })
    const r = await tm.acceptMerge(t.id)
    expect(r).toMatchObject({ ok: true, skipped: ['enlace'] })
    expect(existsSync(join(real, 'ok.txt'))).toBe(true)
    expect(existsSync(join(real, 'enlace'))).toBe(false)
  })

  it('nunca escribe fuera de la carpeta real, aunque ahí haya un enlace a otro lado', async () => {
    const outside = tmp('akari-outside-')
    const real = folder()
    symlinkSync(outside, join(real, 'salida'))
    const h = setup(((task: { worktreePath: string }, cb: { signal: (s: unknown) => void }, prompt: string) => {
      if (!prompt) return
      cb.signal({ type: 'working' })
      mkdirSync(join(task.worktreePath, 'salida'))
      writeFileSync(join(task.worktreePath, 'salida', 'robo.txt'), 'x')
      setTimeout(() => cb.signal({ type: 'turn_done' }), 30)
    }) as never)
    const p = await h.tm.addFolder(real)
    const t = await h.tm.create({ projectId: p.id, goal: 'Escapar', model: OR, botId: h.bots.save(bot()).id })
    await waitFor(() => h.store.getTask(t.id)?.status === 'ready')
    await expect(h.tm.acceptMerge(t.id)).rejects.toMatchObject({ code: 'outside_root' })
    expect(existsSync(join(outside, 'robo.txt'))).toBe(false)
    expect(h.store.getTask(t.id)?.status).toBe('ready')
  })

  it('una carpeta demasiado grande no se copia y no deja restos', async () => {
    const real = tmp('akari-big-')
    for (let i = 0; i < 2001; i++) writeFileSync(join(real, `f${i}.txt`), 'x')
    const h = setup((() => undefined) as never)
    const p = await h.tm.addFolder(real)
    await expect(h.tm.create({ projectId: p.id, goal: 'Grande', model: OR, botId: h.bots.save(bot()).id })).rejects.toMatchObject({ code: 'folder_too_big' })
    expect(h.store.listTasks()).toHaveLength(0)
  })

  it('una carpeta que ya es un repo se agrega como proyecto común', async () => {
    const h = setup((() => undefined) as never)
    const { makeRepo } = await import('./helpers')
    expect((await h.tm.addFolder(makeRepo())).kind).toBe('git')
  })
})
