import { existsSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { agentPolicy, botSlug, findMention, wrapBotPrompt, type Bot } from '../src/shared/bots'
import { createBots, type BotInput } from '../src/main/bots'
import { MIGRATIONS, Store } from '../src/main/db'
import { LEGACY_BUILTINS } from '../src/main/botMigration'
import { OR, makeRepo, setup, sh, tmp, waitFor } from './helpers'

const input = (o: Partial<BotInput> = {}): BotInput => ({
  projectId: null, name: 'Tester', icon: 'test-tube', description: 'Escribe tests', basePrompt: 'Escribí tests para lo que cambió.',
  suggested: OR, autonomy: 'auto', expert: { web: true }, skills: [], connectors: [], monthlyCapUsd: null, codexRunsCap: null, ...o
})
const bot = (name: string): Bot => ({ ...input({ name }), id: name, routine: null, pending: null, paused: false, pausedReason: null, origin: 'user', approved: true, createdAt: 0, updatedAt: 0 })
const policy = (autonomy: 'read' | 'ask' | 'auto', provider: Parameters<typeof agentPolicy>[1], extra: Partial<Parameters<typeof agentPolicy>[0]> = {}) =>
  agentPolicy({ autonomy, skills: [], connectors: [], expert: { web: true }, ...extra }, provider)

describe('bots: autonomía → permisos de cada agente', () => {
  it('Claude: solo lectura = plan, pregunta = sin flag, autónomo = acceptEdits; siempre niega push, merge y PR', () => {
    for (const p of ['claude', 'openrouter', 'anthropic'] as const) {
      expect(policy('read', p).args).toContain('plan')
      expect(policy('ask', p).args).not.toContain('--permission-mode')
      expect(policy('auto', p).args.join(' ')).toContain('--permission-mode acceptEdits')
      const denied = policy('auto', p).args[policy('auto', p).args.indexOf('--disallowedTools') + 1]!
      expect(denied).toContain('Bash(git push *)')
      expect(denied).toContain('Bash(git merge *)')
      expect(denied).toContain('Bash(gh pr *)')
    }
  })

  it('Experto: sin web niega WebFetch y WebSearch', () => {
    expect(policy('ask', 'openrouter', { expert: { web: false } }).args.join(' ')).toContain('WebFetch,WebSearch')
    expect(policy('ask', 'openrouter').args.join(' ')).not.toContain('WebFetch')
  })

  it('Claude con suscripción: sin habilidades las apaga; con habilidades recibe solo las suyas (plugin), sin degradación', () => {
    expect(policy('ask', 'claude').args).toContain('--disable-slash-commands')
    const d = policy('ask', 'claude', { skills: ['x'] })
    expect(d.args).not.toContain('--disable-slash-commands')
    expect(d.degraded).toEqual([])
    expect(policy('ask', 'openrouter', { skills: ['x'] }).degraded).toEqual([])
  })

  it('Claude: con la carpeta de memoria, le niega leerla, editarla y nombrarla en Bash (ruta absoluta); codex y agy no cambian', () => {
    const dir = '/datos/akari/memoria'
    for (const p of ['claude', 'openrouter', 'anthropic'] as const) {
      const args = agentPolicy({ autonomy: 'auto', skills: [], connectors: [], expert: { web: true } }, p, dir).args
      const denied = args[args.indexOf('--disallowedTools') + 1]!.split(',')
      expect(denied).toEqual(expect.arrayContaining(['Read(//datos/akari/memoria/**)', 'Edit(//datos/akari/memoria/**)', 'Bash(*/datos/akari/memoria*)']))
      // No la palabra suelta: un `grep memoria src/` en el repo tiene que seguir andando.
      expect(denied).not.toContain('Bash(*memoria*)')
    }
    expect(policy('auto', 'openrouter').args.join(' ')).not.toContain('memoria')
    for (const p of ['codex', 'google'] as const) expect(agentPolicy({ autonomy: 'auto', skills: [], connectors: [], expert: { web: true } }, p, dir)).toEqual(policy('auto', p))
  })

  it('Codex: pregunta baja a solo lectura (degradado); autónomo = workspace-write y lo de afuera se bloquea', () => {
    expect(policy('read', 'codex')).toMatchObject({ sandbox: 'read-only', degraded: ['connectors_global'] })
    expect(policy('ask', 'codex')).toMatchObject({ sandbox: 'read-only', degraded: ['codex_ask', 'connectors_global'] })
    expect(policy('auto', 'codex')).toMatchObject({ sandbox: 'workspace-write', degraded: ['codex_blocks', 'connectors_global'] })
    expect(policy('read', 'codex', { skills: ['x'], connectors: ['m'] }).degraded).toEqual(['skills_unsupported', 'connectors_unsupported', 'connectors_global'])
  })

  it('Google (agy): plan / sin flag / accept-edits; habilidades y conectores no se pueden imponer', () => {
    expect(policy('read', 'google').args).toEqual(['--mode', 'plan'])
    expect(policy('ask', 'google').args).toEqual([])
    expect(policy('auto', 'google').args).toEqual(['--mode', 'accept-edits'])
    expect(policy('ask', 'google', { skills: ['x'] }).degraded).toEqual(['skills_unsupported', 'connectors_global'])
  })
})

describe('bots: @ y nombres', () => {
  const bots = [bot('Tester'), bot('Revisor de PRs'), bot('Infra')]
  it('el slug no distingue tildes ni mayúsculas', () => {
    expect(botSlug('Revisión Ñandú')).toBe('revision-nandu')
  })
  it('una mención asigna el bot y se quita del texto', () => {
    const m = findMention('@tester revisá el login', bots)
    expect(m).toMatchObject({ kind: 'one', text: 'revisá el login' })
    expect(findMention('revisá esto @revisor-de-prs por favor', bots)).toMatchObject({ kind: 'one', text: 'revisá esto por favor' })
  })
  it('una mención que no es de ningún bot queda como texto; dos bots distintos es un error', () => {
    expect(findMention('mandá un mail a @pedro', bots)).toEqual({ kind: 'none' })
    expect(findMention('@tester y @infra', bots)).toEqual({ kind: 'many' })
    expect(findMention('@tester @TESTER ya', bots)).toMatchObject({ kind: 'one' })
    expect(findMention('pedrof@tester.com', bots)).toEqual({ kind: 'none' })
  })
  it('`@-` o `@_` no nombran a ningún bot, ni a uno cuyo nombre no deja slug', () => {
    expect(findMention('borrá @- y @_', [...bots, bot('!!!')])).toEqual({ kind: 'none' })
  })
  it('si el texto es solo la mención, se conserva', () => {
    expect(findMention('@tester', bots)).toMatchObject({ kind: 'one', text: '@tester' })
  })
})

describe('bots: prompt', () => {
  it('lleva las instrucciones delimitadas, la regla de no push y la memoria como contexto', () => {
    const p = wrapBotPrompt({ name: 'Tester', basePrompt: 'Escribí tests.', memory: 'usa vitest' }, 'arreglá X')
    expect(p).toContain('<instrucciones_del_bot>\nEscribí tests.\n</instrucciones_del_bot>')
    expect(p).toContain('no hagas merge, push ni pull request')
    expect(p).toContain('<memoria_del_bot>\nusa vitest')
    expect(p.endsWith('arreglá X')).toBe(true)
    expect(wrapBotPrompt({ name: 'T', basePrompt: 'x', memory: null }, 'y')).not.toContain('memoria_del_bot')
  })
})

describe('bots: migración de las rutinas actuales (v4 → v5)', () => {
  function v4(): { file: string; db: Database.Database } {
    const file = join(tmp('akari-mig-'), 'db.sqlite')
    const db = new Database(file)
    for (const m of MIGRATIONS.slice(0, 4)) db.exec(m)
    db.pragma('user_version = 4')
    db.prepare("INSERT INTO projects (id, path, name, created_at) VALUES ('p1', '/x', 'Demo', 1)").run()
    return { file, db }
  }
  const routine = (db: Database.Database, id: string, recipe: string, trigger: unknown) =>
    db.prepare("INSERT INTO routines (id, recipe_id, project_id, goal, trigger_json, enabled, last_run_at) VALUES (?, ?, 'p1', 'Mirar los logs', ?, 1, 123)").run(id, recipe, JSON.stringify(trigger))

  it('cada rutina de horario o intervalo pasa a ser un bot con receta propia y su disparador; nada se pierde', () => {
    const { file, db } = v4()
    db.prepare("INSERT INTO recipes (id, name, builtin, graph_json) VALUES ('mia', 'Mi receta', 0, ?)").run(JSON.stringify({ nodes: [{ id: 'a', name: 'A', model: OR, prompt: 'x', run: 'solo' }], edges: [] }))
    routine(db, 'r1', 'mia', { kind: 'every', hours: 6 })
    routine(db, 'r2', 'fix-bug', { kind: 'at', days: [1], at: '09:00' })
    db.prepare("INSERT INTO recipe_runs (id, recipe_id, project_id, goal, step, status, results_json, created_at, routine_id) VALUES ('run1', 'mia', 'p1', 'g', 0, 'done', '{}', 1, 'r1')").run()
    db.close()

    const store = new Store(file)
    expect(existsSync(`${file}.v4.bak`)).toBe(true)
    const bots = store.listBots()
    // v10: la receta de la persona que quedó sin bot pasa al bot General.
    expect(bots.map((b) => b.name).sort()).toEqual(['Arreglar bug · Demo', 'General', 'Mi receta · Demo'])
    const mine = bots.find((b) => b.name.startsWith('Mi receta'))!
    expect(mine).toMatchObject({ projectId: 'p1', autonomy: 'ask', suggested: OR, paused: false, origin: 'migrated' })
    expect(mine.basePrompt).toContain('Mirar los logs')
    // La rutina conserva su disparador y su historial; apunta al procedimiento propio del bot.
    expect(mine.routine).toMatchObject({ id: 'r1', trigger: { kind: 'every', hours: 6 }, enabled: true, lastRunAt: 123 })
    const copy = store.listProcedures().find((r) => r.botId === mine.id)!
    expect(copy.steps).toHaveLength(1)
    expect(mine.routine!.procedureId).toBe(copy.id)
    const general = bots.find((b) => b.name === 'General')!
    expect(store.getProcedure('mia')?.botId).toBe(general.id)
    expect(store.getProcedureRunRow('run1')?.procedureId).toBe('mia')
    // Una receta incluida (sin personalizar) también se copia.
    const fix = bots.find((b) => b.name.startsWith('Arreglar'))!
    expect(store.listProcedures().find((r) => r.botId === fix.id)!.steps).toHaveLength(LEGACY_BUILTINS.find((r) => r.id === 'fix-bug')!.nodes.length)
    store.close()
  })

  it('lo que no se puede migrar queda intacto y sin bot: "después de", receta perdida y recetas encadenadas', () => {
    const { file, db } = v4()
    routine(db, 'chain', 'plan-build-review', { kind: 'at', days: [1], at: '09:00' })
    routine(db, 'after', 'fix-bug', { kind: 'after', recipeId: 'plan-build-review' })
    routine(db, 'lost', 'borrada', { kind: 'every', hours: 2 })
    db.close()
    const store = new Store(file)
    // v5 no las toca; v10 pasa las incluidas que usan al bot General (mismo id) y las rutinas siguen sin bot.
    expect(store.listBots().map((b) => b.name)).toEqual(['General'])
    expect(store.listRoutines().map((r) => [r.id, r.botId, r.procedureId])).toEqual([
      ['chain', null, 'plan-build-review'], ['after', null, 'fix-bug'], ['lost', null, 'borrada']
    ])
    store.close()
  })

  it('dos rutinas con la misma receta en un proyecto dan bots con nombres distintos (el @ no queda ambiguo)', () => {
    const { file, db } = v4()
    routine(db, 'r1', 'fix-bug', { kind: 'every', hours: 6 })
    routine(db, 'r2', 'fix-bug', { kind: 'at', days: [1], at: '09:00' })
    db.close()
    const store = new Store(file)
    expect(store.listBots().map((b) => b.name)).toEqual(['Arreglar bug · Demo', 'Arreglar bug · Demo (2)'])
    store.close()
  })

  it('una base nueva arranca en la última versión sin bots', () => {
    const { store } = setup((() => undefined) as never)
    expect(store.listBots()).toEqual([])
    expect(store.db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length)
  })
})

describe('bots: de punta a punta (agente simulado)', () => {
  it('una tarea asignada a un bot recibe su prompt base y su política, y termina en Revisión sin integrarse sola', async () => {
    const repo = makeRepo()
    const seen: { prompt: string; policy: unknown }[] = []
    const { tm, store, launcher } = setup(((task: { worktreePath: string; botSnapshot: unknown }, cb: { signal: (s: unknown) => void }, prompt: string) => {
      if (!prompt) return
      seen.push({ prompt, policy: task.botSnapshot })
      cb.signal({ type: 'working' })
      void import('node:fs').then((fs) => fs.writeFileSync(join(task.worktreePath, 'test.ts'), 'x'))
      setTimeout(() => cb.signal({ type: 'turn_done' }), 30)
    }) as never)
    const p = await tm.addProject(repo)
    const bots = createBots({ store })
    const b = bots.save(input({ projectId: p.id }))
    const { botId, goal } = bots.resolve('@tester probá el login', p.id)
    expect(botId).toBe(b.id)
    const t = await tm.create({ projectId: p.id, goal, model: OR, botId })
    expect(t.botId).toBe(b.id)
    expect(t.botSnapshot).toMatchObject({ name: 'Tester', autonomy: 'auto', basePrompt: 'Escribí tests para lo que cambió.', memory: null })
    await waitFor(() => store.getTask(t.id)?.status === 'ready')
    expect(seen[0]!.prompt).toContain('<instrucciones_del_bot>')
    expect(seen[0]!.prompt.endsWith('probá el login')).toBe(true)
    // Nadie integró nada: la rama sigue sin mergear y el repo del usuario no cambió.
    expect(sh(repo, 'branch', '--show-current')).toBe('main')
    expect(sh(repo, 'log', '--oneline')).not.toContain('Integrar')
    expect((await tm.review(t.id)).files.map((f) => f.path)).toEqual(['test.ts'])
    // Editar el bot después no cambia lo que la tarea recibió.
    bots.save({ ...input({ projectId: p.id }), id: b.id, basePrompt: 'Otra cosa' })
    expect(store.getTask(t.id)!.botSnapshot!.basePrompt).toBe('Escribí tests para lo que cambió.')
    expect(launcher.launched).toHaveLength(1)
  })

  it('un bot pausado, de otro proyecto o inexistente no crea la tarea ni deja una copia', async () => {
    const repo = makeRepo()
    const { tm, store } = setup((() => undefined) as never)
    const p = await tm.addProject(repo)
    const bots = createBots({ store })
    const b = bots.save(input())
    store.saveBot({ ...b, paused: true, pausedReason: 'user' })
    await expect(tm.create({ projectId: p.id, goal: 'x', model: OR, botId: b.id })).rejects.toMatchObject({ code: 'bot_paused' })
    await expect(tm.create({ projectId: p.id, goal: 'x', model: OR, botId: 'nope' })).rejects.toMatchObject({ code: 'bot_not_found' })
    expect(store.listTasks()).toHaveLength(0)
    expect(sh(repo, 'worktree', 'list').split('\n')).toHaveLength(1)
  })

  it('nombres repetidos entre bots visibles en el mismo proyecto se rechazan', () => {
    const { store } = setup((() => undefined) as never)
    const bots = createBots({ store })
    bots.save(input())
    expect(() => bots.save(input({ name: 'tester' }))).toThrowError('bot_name_taken')
  })
})

