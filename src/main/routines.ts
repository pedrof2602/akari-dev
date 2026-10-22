import { randomUUID } from 'node:crypto'
import type { RecipeRun, Routine, Task } from '../shared/types'
import type { Store } from './db'
import type { Recipes } from './recipes'
import { TaskError } from './tasks'

// Rutinas: una receta programada en un proyecto. Corren con la app abierta: lo que cae con la app cerrada no se recupera.

/** Eslabones máximos de una cadena "después de" (corta los ciclos A → B → A). */
export const MAX_DEPTH = 5
export const TICK_MS = 60_000

/** ¿Cae el disparador entre `since` (excluido) y `now` (incluido)? `started`: cuándo se abrió la app. */
export function due(r: Pick<Routine, 'trigger' | 'lastRunAt'>, since: number, now: number, started: number): boolean {
  const g = r.trigger
  if (g.kind === 'every') return now >= Math.max(r.lastRunAt ?? 0, started) + g.hours * 3_600_000
  if (g.kind !== 'at') return false
  const [h, m] = g.at.split(':').map(Number) as [number, number]
  // Hoy y ayer: un intervalo que cruza la medianoche puede contener la hora de ayer.
  return [0, 1].some((back) => {
    const d = new Date(now)
    d.setDate(d.getDate() - back)
    d.setHours(h, m, 0, 0)
    return g.days.includes(d.getDay()) && d.getTime() > since && d.getTime() <= now
  })
}

export interface RoutinesDeps {
  store: Store
  recipes: Recipes
  now?: () => number
  /** Se intentó correr una rutina: `error` es el código si no pudo arrancar, null si arrancó. */
  ran?: (r: Routine, error: string | null) => void
}

export function createRoutines(d: RoutinesDeps) {
  const now = d.now ?? Date.now
  const started = now()
  let last = started
  // La tarea (y con ella `routineActive`) recién existe al terminar `start`: esto cubre dos disparos a la vez.
  const starting = new Set<string>()

  async function fire(r: Routine, previous: string | undefined, depth: number): Promise<void> {
    if (starting.has(r.id) || d.store.routineActive(r.id)) return
    starting.add(r.id)
    const at = now()
    try {
      await d.recipes.start({ recipeId: r.recipeId, projectId: r.projectId, goal: r.goal, previous, routineId: r.id, depth })
      d.store.markRoutineRun(r.id, at, null)
      d.ran?.(r, null)
    } catch (e) {
      const code = e instanceof TaskError ? e.code : 'unexpected'
      d.store.markRoutineRun(r.id, at, code)
      d.ran?.(r, code)
    } finally {
      starting.delete(r.id)
    }
  }

  return {
    list: () => d.store.listRoutines(),

    save(input: Omit<Routine, 'id' | 'lastRunAt' | 'lastError' | 'botId'> & { id?: string; botId?: string | null }): Routine {
      // Apagada no corre: siempre se tiene que poder apagar, aunque el primer paso haya pasado a Claude.
      if (input.enabled && d.recipes.startsWithClaude(input.recipeId)) throw new TaskError('routine_claude')
      if (!d.store.getProject(input.projectId)) throw new TaskError('project_not_found')
      const id = input.id ?? randomUUID()
      // Editar el disparador no desvincula la rutina de su bot.
      d.store.saveRoutine({ ...input, id, botId: input.botId ?? d.store.listRoutines().find((x) => x.id === id)?.botId ?? null })
      return d.store.listRoutines().find((x) => x.id === id)!
    },

    remove: (id: string) => d.store.deleteRoutine(id),

    /** Se borró una receta: sus rutinas quedarían invisibles en la interfaz y fallando en cada disparo. Las incluidas solo vuelven a la original. */
    forgetRecipe(recipeId: string): void {
      if (d.recipes.list().some((x) => x.id === recipeId)) return
      for (const r of d.store.listRoutines()) if (r.recipeId === recipeId) d.store.deleteRoutine(r.id)
    },

    /** Cada 60 s: arranca las rutinas de horario o intervalo cuyo momento cayó desde el chequeo anterior. */
    async tick(): Promise<void> {
      const t = now()
      // Si la compu durmió, no se recupera lo que cayó mientras tanto.
      const since = t - last > 2 * TICK_MS ? t : last
      last = t
      for (const r of d.store.listRoutines()) {
        if (r.enabled && due(r, since, t, started)) await fire(r, undefined, 0)
      }
    },

    /** Una receta terminó: arranca las rutinas "después de" ella en el mismo proyecto. */
    async onRecipeDone(run: RecipeRun, task: Task): Promise<void> {
      const depth = (d.store.getRecipeRunRow(run.id)?.depth ?? 0) + 1
      if (depth > MAX_DEPTH) return
      for (const r of d.store.listRoutines()) {
        if (r.enabled && r.projectId === task.projectId && r.trigger.kind === 'after' && r.trigger.recipeId === run.recipeId) {
          await fire(r, run.results.at(-1), depth)
        }
      }
    }
  }
}

export type Routines = ReturnType<typeof createRoutines>
