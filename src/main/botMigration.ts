import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { botSlug } from '../shared/bots'
import type { ModelChoice } from '../shared/types'

// Migración v5: cada rutina de horario o intervalo pasa a ser un bot (con su receta propia y su disparador).
// No borra nada: la fila de la rutina sigue y solo gana `bot_id`; la receta original queda como estaba (su historial
// apunta a ella) y el bot recibe una copia. Lo que no se puede migrar (`after`, receta perdida) queda intacto y sin bot.

type Row = Record<string, unknown>

/** Forma de los pasos en la base hasta v9 (tabla `recipes`, columna `graph_json`). */
export interface LegacyNode {
  id: string
  name: string
  model: ModelChoice | null
  prompt: string
  run: 'interactive' | 'solo'
}
export interface LegacyGraph {
  id: string
  name: string
  builtin: boolean
  nodes: LegacyNode[]
  edges: { from: string; to: string }[]
}
type LegacyTrigger = { kind: string; recipeId?: string }

/** Las dos plantillas que traía el código hasta v9 (datos históricos: las migraciones las necesitan tal cual). */
export const LEGACY_BUILTINS: LegacyGraph[] = [
  {
    id: 'plan-build-review',
    name: 'Planificar → Construir → Revisar',
    builtin: true,
    nodes: [
      {
        id: 'plan',
        name: 'Planificar',
        model: null,
        run: 'interactive',
        prompt:
          'Objetivo: {{objetivo}}\n\nTodavía no cambies código. Leé lo necesario y armá un plan corto: qué archivos vas a tocar, en qué orden y cómo vas a comprobar que funciona. Terminá con el plan en una lista numerada.'
      },
      {
        id: 'build',
        name: 'Construir',
        model: null,
        run: 'solo',
        prompt: 'Objetivo: {{objetivo}}\n\nImplementá este plan. Al terminar, corré los tests o chequeos que tenga el proyecto.\n\n{{resultado_anterior}}'
      },
      {
        id: 'review',
        name: 'Revisar',
        model: null,
        run: 'solo',
        prompt:
          'Objetivo: {{objetivo}}\n\nRevisá estos cambios como si fueran de otra persona: errores, casos borde, tests que falten. Arreglá lo que sea claramente un error y listá el resto.\n\n{{diff}}'
      }
    ],
    edges: [
      { from: 'plan', to: 'build' },
      { from: 'build', to: 'review' }
    ]
  },
  {
    id: 'fix-bug',
    name: 'Arreglar bug',
    builtin: true,
    nodes: [
      {
        id: 'fix',
        name: 'Arreglar',
        model: null,
        run: 'interactive',
        prompt: 'Arreglá este bug: {{objetivo}}\n\nPrimero reproducilo. Después encontrá la causa y arreglala, con un test que falle sin el arreglo.'
      },
      {
        id: 'review',
        name: 'Revisar',
        model: null,
        run: 'solo',
        prompt: 'Bug: {{objetivo}}\n\nRevisá el arreglo: ¿ataca la causa?, ¿el test falla sin él?, ¿rompe algo más? Arreglá lo que sea claramente un error y listá el resto.\n\n{{diff}}'
      }
    ],
    edges: [{ from: 'fix', to: 'review' }]
  }
]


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
  const routines = (db.prepare('SELECT * FROM routines').all() as Row[]).map((r) => ({ r, trigger: JSON.parse(r.trigger_json as string) as LegacyTrigger }))
  // Una rutina "después de" cuelga del id de la receta: si esa receta pasara a una copia, la cadena dejaría de dispararse.
  const chained = new Set(routines.flatMap((x) => (x.trigger.kind === 'after' ? [x.trigger.recipeId!] : [])))
  for (const { r, trigger } of routines) {
    if (trigger.kind === 'after' || chained.has(r.recipe_id as string)) continue
    const row = saved.get(r.recipe_id as string)
    const builtin = LEGACY_BUILTINS.find((b) => b.id === r.recipe_id)
    const graph: Pick<LegacyGraph, 'nodes' | 'edges'> | undefined = row ? JSON.parse(row.graph_json as string) : builtin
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
