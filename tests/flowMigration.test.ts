import { existsSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { MIGRATIONS, Store, revertFlowsFile } from '../src/main/db'
import { REPORT_KEY, type MigrationReport } from '../src/main/flowMigration'
import { OR, tmp } from './helpers'

// Migración v10: recetas → procedimientos de un bot. Datos de ejemplo con la forma que tenían hasta v9.
function v9(): string {
  const file = join(tmp('akari-v9-'), 'db.sqlite')
  const db = new Database(file)
  for (const m of MIGRATIONS.slice(0, 9)) db.exec(m)
  db.pragma('user_version = 9')
  const graph = (run: 'solo' | 'interactive') => JSON.stringify({ nodes: [{ id: 'a', name: 'Plan', model: OR, prompt: 'Objetivo: {{objetivo}}', run }, { id: 'b', name: 'Hacer', model: null, prompt: '{{resultado_anterior}}', run: 'solo' }], edges: [{ from: 'a', to: 'b' }] })
  db.prepare("INSERT INTO projects (id, path, name, created_at) VALUES ('p1', '/x', 'Demo', 1)").run()
  db.prepare("INSERT INTO bots (id, name, icon, description, base_prompt, autonomy, expert_json, skills_json, connectors_json, origin, created_at, updated_at) VALUES ('b1', 'Tester', 'bot', '', 'x', 'auto', '{\"web\":true}', '[]', '[]', 'user', 1, 1)").run()
  db.prepare("INSERT INTO bots (id, name, icon, description, base_prompt, autonomy, expert_json, skills_json, connectors_json, origin, created_at, updated_at) VALUES ('b2', 'General', 'bot', '', 'x', 'auto', '{\"web\":true}', '[]', '[]', 'user', 1, 1)").run()
  db.prepare("INSERT INTO recipes (id, name, builtin, graph_json, bot_id) VALUES ('mia', 'Mi receta', 0, ?, NULL)").run(graph('interactive'))
  db.prepare("INSERT INTO recipes (id, name, builtin, graph_json, bot_id) VALUES ('plan-build-review', 'Planificar → Construir → Revisar', 1, ?, NULL)").run(graph('solo'))
  db.prepare("INSERT INTO recipes (id, name, builtin, graph_json, bot_id) VALUES ('del-bot', 'Del bot', 0, ?, 'b1')").run(graph('solo'))
  db.prepare("INSERT INTO kv (key, value) VALUES ('recipes.hidden', '[\"fix-bug\"]')").run()
  db.prepare("INSERT INTO routines (id, recipe_id, project_id, goal, trigger_json, enabled) VALUES ('enc', 'mia', 'p1', 'g', ?, 1)").run(JSON.stringify({ kind: 'after', recipeId: 'del-bot' }))
  db.prepare("INSERT INTO recipe_runs (id, recipe_id, project_id, goal, step, status, results_json, created_at) VALUES ('run1', 'mia', 'p1', 'g', 1, 'done', ?, 1)").run(JSON.stringify({ name: 'Mi receta', nodes: JSON.parse(graph('interactive')).nodes, results: ['r1', 'r2'] }))
  db.prepare("INSERT INTO tasks (id, project_id, title, goal, provider, status, branch, worktree_path, base_ref, base_commit, session_id, recipe_id, recipe_step, recipe_run_id, created_at, updated_at) VALUES ('t1', 'p1', 't', 'g', 'openrouter', 'merged', 'b', '/w', 'main', 'abc', 's', 'mia', 1, 'run1', 1, 1)").run()
  db.close()
  return file
}

describe('migración v10: recetas → procedimientos', () => {
  it('las de la persona pasan a un bot "General" nuevo (sin pisar el nombre), las del bot quedan, con respaldo y reporte', () => {
    const file = v9()
    const store = new Store(file)
    expect(existsSync(`${file}.v9.bak`)).toBe(true)
    expect(store.db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length)
    const report = JSON.parse(store.getKv(REPORT_KEY)!) as MigrationReport
    const general = store.getBot(report.generalBotId!)!
    expect(general).toMatchObject({ name: 'General (2)', autonomy: 'ask', origin: 'migrated', connectors: [] })
    expect(report.moved.map((m) => m.id).sort()).toEqual(['mia', 'plan-build-review'])
    expect(report.kept).toEqual([{ id: 'del-bot', name: 'Del bot', botId: 'b1' }])
    expect(report.skipped).toEqual([{ id: 'fix-bug', name: 'Arreglar bug', reason: 'builtin_hidden' }])
    // Mismo id; `interactive` pasa a pausa.
    expect(store.getProcedure('mia')).toMatchObject({ botId: general.id, name: 'Mi receta' })
    expect(store.getProcedure('mia')!.steps.map((s) => s.pause)).toEqual([true, false])
    expect(store.getProcedure('del-bot')!.botId).toBe('b1')
    // Rutinas, tareas y corridas siguen apuntando bien.
    expect(store.listRoutines()[0]).toMatchObject({ procedureId: 'mia', botId: null, trigger: { kind: 'after', procedureId: 'del-bot' } })
    expect(store.getTask('t1')).toMatchObject({ procedureId: 'mia', procedureStep: 1, flowRunId: null })
    expect(store.getProcedureRunRow('run1')).toMatchObject({ procedureId: 'mia', results: ['r1', 'r2'] })
    expect(store.getProcedureRunRow('run1')!.steps[0]!.pause).toBe(true)
    expect(store.getKv('recipes.hidden')).toBeNull()
    store.close()
  })

  it('sin recetas propias no crea ningún bot; las incluidas sin tocar quedan en el reporte', () => {
    const file = join(tmp('akari-v9-'), 'db.sqlite')
    const db = new Database(file)
    for (const m of MIGRATIONS.slice(0, 9)) db.exec(m)
    db.pragma('user_version = 9')
    db.close()
    const store = new Store(file)
    expect(store.listBots()).toEqual([])
    const report = JSON.parse(store.getKv(REPORT_KEY)!) as MigrationReport
    expect(report.generalBotId).toBeNull()
    expect(report.skipped.map((s) => s.reason)).toEqual(['builtin_unchanged', 'builtin_unchanged'])
    store.close()
  })

  it('es reversible: vuelve a v9 con los datos como estaban y se puede volver a migrar', () => {
    const file = v9()
    new Store(file).close()
    expect(revertFlowsFile(file)).toBe(true)
    expect(existsSync(`${file}.v${MIGRATIONS.length}.bak`)).toBe(true)
    const db = new Database(file)
    expect(db.pragma('user_version', { simple: true })).toBe(9)
    // La v11 (registro de cambios de memoria) se deshace primero.
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'memory_changes'").get()).toBeUndefined()
    const rows = db.prepare('SELECT id, builtin, bot_id, graph_json FROM recipes ORDER BY id').all() as { id: string; builtin: number; bot_id: string | null; graph_json: string }[]
    expect(rows.map((r) => [r.id, r.builtin, r.bot_id])).toEqual([['del-bot', 0, 'b1'], ['mia', 0, null], ['plan-build-review', 1, null]])
    expect(JSON.parse(rows[1]!.graph_json).nodes.map((n: { run: string }) => n.run)).toEqual(['interactive', 'solo'])
    expect((db.prepare('SELECT trigger_json FROM routines').get() as { trigger_json: string }).trigger_json).toContain('"recipeId":"del-bot"')
    expect((db.prepare('SELECT recipe_id FROM tasks').get() as { recipe_id: string }).recipe_id).toBe('mia')
    // El bot General lo creó la migración y no tiene tareas: se va.
    expect((db.prepare('SELECT name FROM bots ORDER BY name').all() as { name: string }[]).map((b) => b.name)).toEqual(['General', 'Tester'])
    db.close()
    expect(revertFlowsFile(file)).toBe(false)
    const again = new Store(file)
    expect(again.getProcedure('mia')?.steps).toHaveLength(2)
    again.close()
  })
})
