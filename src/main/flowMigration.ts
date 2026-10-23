import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { botSlug } from '../shared/bots'
import type { ProcedureStep } from '../shared/types'
import { LEGACY_BUILTINS, type LegacyGraph, type LegacyNode } from './botMigration'

// Migración v10 (spec: docs/specs/procedimientos.md §6): las recetas pasan a ser procedimientos de un bot.
// - Las de un bot quedan en ese bot; las de la persona (y las incluidas que personalizó o que usa una rutina) pasan a un
//   bot "General" que se crea solo si hace falta. Mismo id: rutinas, tareas e historial siguen apuntando bien.
// - El reporte queda en `kv migration.v10`. Antes de migrar la base se respalda (`Store.migrate`); `revertV10` la deshace.

type Row = Record<string, unknown>

export interface MigrationReport {
  at: number
  generalBotId: string | null
  /** Pasaron al bot General. */
  moved: { id: string; name: string }[]
  /** Ya eran de un bot: siguen en ese bot. */
  kept: { id: string; name: string; botId: string }[]
  skipped: { id: string; name: string; reason: 'builtin_unchanged' | 'builtin_hidden' }[]
}

export const REPORT_KEY = 'migration.v10'

const toStep = (n: LegacyNode): ProcedureStep => ({ id: n.id, name: n.name, model: n.model, prompt: n.prompt, pause: n.run === 'interactive' })
const toNode = (s: ProcedureStep): LegacyNode => ({ id: s.id, name: s.name, model: s.model, prompt: s.prompt, run: s.pause ? 'interactive' : 'solo' })
const linear = (nodes: LegacyNode[]) => nodes.slice(1).map((n, i) => ({ from: nodes[i]!.id, to: n.id }))

/** Corre dentro de la transacción de la migración, después de los renombres de tablas y columnas. */
export function migrateToProcedures(db: Database.Database): void {
  const now = Date.now()
  const rows = db.prepare('SELECT * FROM procedures').all() as Row[]
  const hidden = JSON.parse((db.prepare("SELECT value FROM kv WHERE key = 'recipes.hidden'").get() as Row | undefined)?.value as string ?? '[]') as string[]
  const routines = db.prepare('SELECT id, procedure_id, trigger_json FROM routines').all() as Row[]
  const usedByRoutines = new Set(routines.flatMap((r) => {
    const g = JSON.parse(r.trigger_json as string) as { kind: string; recipeId?: string }
    return [r.procedure_id as string, ...(g.kind === 'after' && g.recipeId ? [g.recipeId] : [])]
  }))
  const report: MigrationReport = { at: now, generalBotId: null, moved: [], kept: [], skipped: [] }
  const orphan: { id: string; name: string; graph: Pick<LegacyGraph, 'nodes' | 'edges'> }[] = []

  for (const r of rows) {
    const graph = JSON.parse(r.steps_json as string) as Pick<LegacyGraph, 'nodes' | 'edges'>
    if (r.bot_id) report.kept.push({ id: r.id as string, name: r.name as string, botId: r.bot_id as string })
    else orphan.push({ id: r.id as string, name: r.name as string, graph })
    db.prepare('UPDATE procedures SET steps_json = ? WHERE id = ?').run(JSON.stringify({ steps: graph.nodes.map(toStep) }), r.id)
  }
  // Incluidas sin personalizar: viven en el código, no en la tabla. Solo pasan si una rutina las usa.
  for (const b of LEGACY_BUILTINS) {
    if (rows.some((r) => r.id === b.id)) continue
    if (usedByRoutines.has(b.id)) orphan.push({ id: b.id, name: b.name, graph: b })
    else report.skipped.push({ id: b.id, name: b.name, reason: hidden.includes(b.id) ? 'builtin_hidden' : 'builtin_unchanged' })
  }

  if (orphan.length) {
    const taken = new Set((db.prepare('SELECT name FROM bots').all() as Row[]).map((b) => botSlug(b.name as string)))
    let name = 'General'
    for (let i = 2; taken.has(botSlug(name)); i++) name = `General (${i})`
    const botId = randomUUID()
    db.prepare(
      `INSERT INTO bots (id, project_id, name, icon, description, base_prompt, suggested_json, autonomy, expert_json, skills_json, connectors_json,
         paused, origin, approved, created_at, updated_at) VALUES (?, NULL, ?, 'bot', ?, ?, NULL, 'ask', ?, '[]', '[]', 0, 'migrated', 1, ?, ?)`
    ).run(botId, name, 'Lo que tenías guardado en la versión anterior, ahora como procedimientos.', 'Sos un desarrollador de software cuidadoso. Hacé lo que pide cada paso, con cambios chicos y verificados.', JSON.stringify({ web: true }), now, now)
    report.generalBotId = botId
    for (const o of orphan) {
      db.prepare('INSERT INTO procedures (id, name, builtin, steps_json, bot_id) VALUES (?, ?, 0, ?, ?) ON CONFLICT(id) DO UPDATE SET bot_id = excluded.bot_id')
        .run(o.id, o.name, JSON.stringify({ steps: o.graph.nodes.map(toStep) }), botId)
      report.moved.push({ id: o.id, name: o.name })
    }
    // Las rutinas sin bot (las que no pasaron en v5) siguen igual: apuntan al mismo id y corren con este bot.
  }

  for (const r of routines) {
    const g = JSON.parse(r.trigger_json as string) as { kind: string; recipeId?: string }
    if (g.kind === 'after') db.prepare('UPDATE routines SET trigger_json = ? WHERE id = ?').run(JSON.stringify({ kind: 'after', procedureId: g.recipeId }), r.id)
  }
  for (const run of db.prepare('SELECT id, results_json FROM procedure_runs').all() as Row[]) {
    const st = JSON.parse(run.results_json as string) as { name: string; nodes?: LegacyNode[]; results: string[] }
    db.prepare('UPDATE procedure_runs SET results_json = ? WHERE id = ?').run(JSON.stringify({ name: st.name, steps: (st.nodes ?? []).map(toStep), results: st.results }), run.id)
  }
  db.exec("DELETE FROM kv WHERE key = 'recipes.hidden'; ALTER TABLE procedures DROP COLUMN builtin;")
  db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(REPORT_KEY, JSON.stringify(report))
}

/** Deshace v10 (deja la base en v9). Lo creado después (flujos, procedimientos nuevos de bots) se conserva solo si cabe en v9. */
export function revertV10(db: Database.Database): void {
  const report = JSON.parse(((db.prepare('SELECT value FROM kv WHERE key = ?').get(REPORT_KEY) as Row | undefined)?.value as string) ?? 'null') as MigrationReport | null
  const moved = new Set(report?.moved.map((m) => m.id) ?? [])
  db.transaction(() => {
    db.exec('ALTER TABLE procedures ADD COLUMN builtin INTEGER NOT NULL DEFAULT 0;')
    for (const r of db.prepare('SELECT id, steps_json, bot_id FROM procedures').all() as Row[]) {
      const nodes = (JSON.parse(r.steps_json as string) as { steps: ProcedureStep[] }).steps.map(toNode)
      const back = moved.has(r.id as string)
      const builtin = back && LEGACY_BUILTINS.some((b) => b.id === r.id)
      db.prepare('UPDATE procedures SET steps_json = ?, bot_id = ?, builtin = ? WHERE id = ?').run(JSON.stringify({ nodes, edges: linear(nodes) }), back ? null : r.bot_id, builtin ? 1 : 0, r.id)
    }
    for (const run of db.prepare('SELECT id, results_json FROM procedure_runs').all() as Row[]) {
      const st = JSON.parse(run.results_json as string) as { name: string; steps?: ProcedureStep[]; results: string[] }
      db.prepare('UPDATE procedure_runs SET results_json = ? WHERE id = ?').run(JSON.stringify({ name: st.name, nodes: (st.steps ?? []).map(toNode), results: st.results }), run.id)
    }
    for (const r of db.prepare('SELECT id, trigger_json FROM routines').all() as Row[]) {
      const g = JSON.parse(r.trigger_json as string) as { kind: string; procedureId?: string }
      if (g.kind === 'after') db.prepare('UPDATE routines SET trigger_json = ? WHERE id = ?').run(JSON.stringify({ kind: 'after', recipeId: g.procedureId }), r.id)
    }
    const general = report?.generalBotId
    if (general) {
      const used = db.prepare('SELECT 1 FROM tasks WHERE bot_id = ? LIMIT 1').get(general)
      if (!used && !(db.prepare('SELECT 1 FROM procedures WHERE bot_id = ? LIMIT 1').get(general))) db.prepare('DELETE FROM bots WHERE id = ?').run(general)
    }
    db.exec(`DROP TABLE flows; DROP TABLE flow_runs;
      ALTER TABLE tasks DROP COLUMN flow_run_id; ALTER TABLE tasks DROP COLUMN flow_stage; ALTER TABLE procedures DROP COLUMN created_at;
      ALTER TABLE procedures RENAME COLUMN steps_json TO graph_json; ALTER TABLE procedures RENAME TO recipes;
      ALTER TABLE procedure_runs RENAME COLUMN procedure_id TO recipe_id; ALTER TABLE procedure_runs RENAME TO recipe_runs;
      ALTER TABLE tasks RENAME COLUMN procedure_id TO recipe_id; ALTER TABLE tasks RENAME COLUMN procedure_step TO recipe_step;
      ALTER TABLE tasks RENAME COLUMN procedure_run_id TO recipe_run_id; ALTER TABLE routines RENAME COLUMN procedure_id TO recipe_id;`)
    db.prepare('DELETE FROM kv WHERE key = ?').run(REPORT_KEY)
    db.pragma('user_version = 9')
  })()
}
