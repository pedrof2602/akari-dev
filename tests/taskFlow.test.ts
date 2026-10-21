import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { initRepo } from '../src/main/git'
import { makeRepo, setup, sh, tmp, waitFor } from './helpers'

const writesFile = (name = 'feature.ts', content = 'export const f = 2\n') =>
  (task: { worktreePath: string }, cb: { signal: (s: never) => void }) => {
    cb.signal({ type: 'working' } as never)
    writeFileSync(join(task.worktreePath, name), content)
    setTimeout(() => cb.signal({ type: 'turn_done' } as never), 20)
  }

describe('flujo de tarea de punta a punta (agente simulado)', () => {
  it('crear → trabajando → listo para revisar → aceptar con merge → worktree eliminado', async () => {
    const repo = makeRepo()
    const { tm, store, seen } = setup(writesFile() as never)
    const p = await tm.addProject(repo)
    const statusBefore = sh(repo, 'status', '--porcelain')
    const t = await tm.create({ projectId: p.id, goal: 'Agregar feature F', mode: 'economic' })
    expect(t.branch).toBe('tarea/agregar-feature-f')
    expect(t.worktreePath.startsWith(repo)).toBe(false)
    await waitFor(() => store.getTask(t.id)?.status === 'ready')
    expect(seen.map((x) => x.status)).toContain('working')
    // Crear la tarea no tocó el repo del usuario (SC-001).
    expect(sh(repo, 'status', '--porcelain')).toBe(statusBefore)
    expect(sh(repo, 'branch', '--show-current')).toBe('main')

    const review = await tm.review(t.id)
    expect(review.files.map((f) => f.path)).toEqual(['feature.ts'])
    expect(review.summary.source).toBe('stats')
    expect(review.summary.stats.added).toBe(1)

    const r = await tm.acceptMerge(t.id)
    expect(r.ok).toBe(true)
    expect(store.getTask(t.id)?.status).toBe('merged')
    expect(existsSync(join(repo, 'feature.ts'))).toBe(true)
    expect(existsSync(t.worktreePath)).toBe(false)
    expect(sh(repo, 'worktree', 'list')).not.toContain(t.worktreePath)
    expect(sh(repo, 'branch', '--list', t.branch)).toBe('')
  })

  it('terminar sin cambios → Esperando tu respuesta', async () => {
    const repo = makeRepo()
    const { tm, store } = setup(((_t: unknown, cb: { signal: (s: unknown) => void }) => cb.signal({ type: 'turn_done' })) as never)
    const p = await tm.addProject(repo)
    const t = await tm.create({ projectId: p.id, goal: 'Solo pregunto algo', mode: 'economic' })
    await waitFor(() => store.getTask(t.id)?.status === 'waiting')
  })

  it('descartar elimina rama y worktree', async () => {
    const repo = makeRepo()
    const { tm, store } = setup(writesFile() as never)
    const p = await tm.addProject(repo)
    const t = await tm.create({ projectId: p.id, goal: 'Algo para descartar', mode: 'economic' })
    await waitFor(() => store.getTask(t.id)?.status === 'ready')
    expect((await tm.discardInfo(t.id)).files).toBe(1)
    await tm.discard(t.id)
    expect(store.getTask(t.id)?.status).toBe('discarded')
    expect(existsSync(t.worktreePath)).toBe(false)
    expect(sh(repo, 'worktree', 'list')).not.toContain(t.worktreePath)
    expect(sh(repo, 'branch', '--list', t.branch)).toBe('')
  })

  it('tres tareas a la vez: ramas, carpetas y diffs independientes', async () => {
    const repo = makeRepo()
    let n = 0
    const { tm, store } = setup(((task: { worktreePath: string }, cb: { signal: (s: unknown) => void }) => {
      writeFileSync(join(task.worktreePath, `f${++n}.ts`), 'x\n')
      cb.signal({ type: 'turn_done' })
    }) as never)
    const p = await tm.addProject(repo)
    const ts = await Promise.all([1, 2, 3].map((i) => tm.create({ projectId: p.id, goal: 'Misma meta', mode: 'economic', id: `id-${i}` })))
    expect(new Set(ts.map((t) => t.branch)).size).toBe(3)
    expect(new Set(ts.map((t) => t.worktreePath)).size).toBe(3)
    await waitFor(() => ts.every((t) => store.getTask(t.id)?.status === 'ready'))
    for (const t of ts) expect((await tm.refreshChanges(t.id)).length).toBe(1)
  })

  it('crear con el mismo id dos veces es idempotente', async () => {
    const repo = makeRepo()
    const { tm, store } = setup(writesFile() as never)
    const p = await tm.addProject(repo)
    const [a, b] = await Promise.all([
      tm.create({ id: 'fijo', projectId: p.id, goal: 'Doble clic', mode: 'economic' }),
      tm.create({ id: 'fijo', projectId: p.id, goal: 'Doble clic', mode: 'economic' })
    ])
    expect(a?.id).toBe('fijo')
    expect(b?.id).toBe('fijo')
    expect(store.listTasks().length).toBe(1)
  })

  it('merge con conflictos deja la rama del usuario igual (HEAD y árbol limpio)', async () => {
    const repo = makeRepo()
    const { tm, store } = setup(writesFile('app.ts', 'export const a = 2\n') as never)
    const p = await tm.addProject(repo)
    const t = await tm.create({ projectId: p.id, goal: 'Cambiar a', mode: 'economic' })
    await waitFor(() => store.getTask(t.id)?.status === 'ready')
    writeFileSync(join(repo, 'app.ts'), 'export const a = 3\n')
    sh(repo, 'commit', '-qam', 'cambio del usuario')
    const head = sh(repo, 'rev-parse', 'HEAD')
    const r = await tm.acceptMerge(t.id)
    expect(r).toMatchObject({ ok: false, reason: 'conflict', files: ['app.ts'] })
    expect(sh(repo, 'rev-parse', 'HEAD')).toBe(head)
    expect(sh(repo, 'status', '--porcelain')).toBe('')
    expect(store.getTask(t.id)?.status).toBe('ready')
  })

  it('squash con conflicto conserva los cambios sin commitear del usuario que no se pisan', async () => {
    const repo = makeRepo()
    const ctx = setup(writesFile('app.ts', 'export const a = 2\n') as never)
    const { tm, store } = ctx
    const p = await tm.addProject(repo)
    const t = await tm.create({ projectId: p.id, goal: 'Cambiar a', mode: 'economic' })
    await waitFor(() => store.getTask(t.id)?.status === 'ready')
    writeFileSync(join(repo, 'app.ts'), 'export const a = 3\n')
    sh(repo, 'commit', '-qam', 'cambio del usuario')
    writeFileSync(join(repo, 'README.md'), '# notas sin commitear\n')
    const squash = new (tm.constructor as typeof import('../src/main/tasks').TaskManager)({
      ...(tm as unknown as { d: import('../src/main/tasks').TaskManagerDeps }).d,
      settings: () => ({ mergeStrategy: 'squash', inactivityMinutes: 10 })
    })
    expect(await squash.acceptMerge(t.id)).toMatchObject({ ok: false, reason: 'conflict' })
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe('# notas sin commitear\n')
    expect(sh(repo, 'diff', '--cached', '--name-only')).toBe('')
  })

  it('no integra si los cambios sin commitear del usuario se pisan con los de la tarea', async () => {
    const repo = makeRepo()
    const { tm, store } = setup(writesFile('app.ts', 'export const a = 2\n') as never)
    const p = await tm.addProject(repo)
    const t = await tm.create({ projectId: p.id, goal: 'Cambiar a', mode: 'economic' })
    await waitFor(() => store.getTask(t.id)?.status === 'ready')
    writeFileSync(join(repo, 'app.ts'), 'local\n')
    expect(await tm.acceptMerge(t.id)).toMatchObject({ ok: false, reason: 'dirty_overlap', files: ['app.ts'] })
  })

  it('avisa si la rama actual es distinta de la base', async () => {
    const repo = makeRepo()
    const { tm, store } = setup(writesFile() as never)
    const p = await tm.addProject(repo)
    const t = await tm.create({ projectId: p.id, goal: 'X', mode: 'economic' })
    await waitFor(() => store.getTask(t.id)?.status === 'ready')
    sh(repo, 'checkout', '-q', '-b', 'otra')
    expect(await tm.acceptMerge(t.id)).toMatchObject({ ok: false, reason: 'branch_mismatch', current: 'otra', base: 'main' })
    expect((await tm.acceptMerge(t.id, { confirmBranch: true })).ok).toBe(true)
  })

  it('reconciliación: una tarea a medio descartar se termina de limpiar al arrancar', async () => {
    const repo = makeRepo()
    const { tm, store } = setup(writesFile() as never)
    const p = await tm.addProject(repo)
    const t = await tm.create({ projectId: p.id, goal: 'Interrumpida', mode: 'economic' })
    await waitFor(() => store.getTask(t.id)?.status === 'ready')
    await tm.shutdown()
    store.updateTask(t.id, { status: 'closing' })
    await tm.reconcile()
    expect(store.getTask(t.id)?.status).toBe('discarded')
    expect(existsSync(t.worktreePath)).toBe(false)
  })

  it('reconciliación: tareas activas pasan a Interrumpida', async () => {
    const repo = makeRepo()
    const { tm, store, restart } = setup((() => undefined) as never)
    const p = await tm.addProject(repo)
    const t = await tm.create({ projectId: p.id, goal: 'Larga', mode: 'economic' })
    await waitFor(() => store.getTask(t.id)?.status === 'working')
    // Con la sesión viva, reconciliar (p. ej. al reubicar un proyecto) no la toca.
    await tm.reconcile()
    expect(store.getTask(t.id)?.status).toBe('working')
    await restart().reconcile()
    expect(store.getTask(t.id)?.status).toBe('interrupted')
  })

  it('un fallo de la base después de worktree add no deja huérfanos', async () => {
    const repo = makeRepo()
    const { tm, store } = setup(writesFile() as never)
    const p = await tm.addProject(repo)
    const orig = store.insertTask.bind(store)
    store.insertTask = () => {
      throw new Error('disco de la base roto')
    }
    await expect(tm.create({ projectId: p.id, goal: 'Falla', mode: 'economic' })).rejects.toThrow()
    store.insertTask = orig
    expect(sh(repo, 'worktree', 'list').split('\n')).toHaveLength(1)
    expect(sh(repo, 'branch', '--list', 'tarea/*')).toBe('')
  })
})

describe('inicializar git', () => {
  it('deja un repo con un commit y el árbol limpio', async () => {
    const dir = tmp('akari-init-')
    writeFileSync(join(dir, 'index.js'), 'console.log(1)\n')
    await initRepo(dir)
    expect(sh(dir, 'rev-list', '--count', 'HEAD')).toBe('1')
    expect(sh(dir, 'status', '--porcelain')).toBe('')
    expect(existsSync(join(dir, '.gitignore'))).toBe(true)
  })
})
