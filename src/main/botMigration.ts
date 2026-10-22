import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { botSlug } from '../shared/bots'
import type { Recipe, RoutineTrigger } from '../shared/types'
import { BUILTIN_RECIPES } from './recipes'

// Migración v5: cada rutina de horario o intervalo pasa a ser un bot (con su receta propia y su disparador).
// No borra nada: la fila de la rutina sigue y solo gana `bot_id`; la receta original queda como estaba (su historial
// apunta a ella) y el bot recibe una copia. Lo que no se puede migrar (`after`, receta perdida) queda intacto y sin bot.

type Row = Record<string, unknown>

export function migrateRoutinesToBots(db: Database.Database): void {
  const saved = new Map((db.prepare('SELECT * FROM recipes').all() as Row[]).map((r) => [r.id as string, r]))
  const now = Date.now()
  // El nombre es lo que se escribe después de `@`: dos rutinas con la misma receta en un proyecto no pueden dar dos bots iguales.
  const taken = new Set((db.prepare('SELECT name FROM bots').all() as Row[]).map((b) => botSlug(b.name as string)))
  const free = (n: string) => {
    let out = n
    for (let i = 2; taken.has(botSlug(out)); i++) out = `${n} (${i})`
    taken.add(botSlug(out))
    return out
  }
  const routines = (db.prepare('SELECT * FROM routines').all() as Row[]).map((r) => ({ r, trigger: JSON.parse(r.trigger_json as string) as RoutineTrigger }))
  // Una rutina "después de" cuelga del id de la receta: si esa receta pasara a una copia, la cadena dejaría de dispararse.
  const chained = new Set(routines.flatMap((x) => (x.trigger.kind === 'after' ? [x.trigger.recipeId] : [])))
  for (const { r, trigger } of routines) {
    if (trigger.kind === 'after' || chained.has(r.recipe_id as string)) continue
    const row = saved.get(r.recipe_id as string)
    const builtin = BUILTIN_RECIPES.find((b) => b.id === r.recipe_id)
    const graph: Pick<Recipe, 'nodes' | 'edges'> | undefined = row ? JSON.parse(row.graph_json as string) : builtin
    const name = (row?.name as string | undefined) ?? builtin?.name
    if (!graph || !name) continue
    const project = db.prepare('SELECT name FROM projects WHERE id = ?').get(r.project_id) as Row | undefined
    const botId = randomUUID()
    const recipeId = randomUUID()
    const first = graph.nodes[0]
    db.prepare(
      `INSERT INTO bots (id, project_id, name, icon, description, base_prompt, suggested_json, autonomy, expert_json, skills_json, connectors_json,
         paused, origin, approved, created_at, updated_at) VALUES (?, ?, ?, 'bot', ?, ?, ?, 'ask', ?, '[]', '[]', 0, 'migrated', 1, ?, ?)`
    ).run(
      botId, r.project_id, free(`${name}${project ? ` · ${project.name as string}` : ''}`), 'Migrado de una rutina.',
      `Especialista migrado de una rutina. Objetivo habitual: ${r.goal as string}`, first?.model ? JSON.stringify(first.model) : null,
      JSON.stringify({ web: true }), now, now
    )
    db.prepare('INSERT INTO recipes (id, name, builtin, graph_json, bot_id) VALUES (?, ?, 0, ?, ?)').run(recipeId, name, JSON.stringify({ nodes: graph.nodes, edges: graph.edges }), botId)
    db.prepare('UPDATE routines SET bot_id = ?, recipe_id = ? WHERE id = ?').run(botId, recipeId, r.id)
  }
}
