import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRecipes } from '../src/main/recipes'
import { MAX_DEPTH, createRoutines, due } from '../src/main/routines'
import { nextAt } from '../src/shared/routines'
import { defaultSettings } from '../src/shared/settings'
import type { RecipeNode, Routine } from '../src/shared/types'
import { OR, makeRepo, setup, waitFor } from './helpers'

// Hora local: la rutina "a las 09:00" es la hora de la compu de quien la usa.
const at = (h: number, m = 0, s = 0, day = 21) => new Date(2026, 9, day, h, m, s).getTime()
const WED = new Date(at(9)).getDay()

const r = (trigger: Routine['trigger'], lastRunAt: number | null = null) => ({ trigger, lastRunAt })

describe('rutinas: cuándo toca', () => {
  it('días y hora: cae solo en un día marcado y una vez', () => {
    const g = r({ kind: 'at', days: [WED], at: '09:00' })
    expect(due(g, at(8, 59), at(9, 0, 30), 0)).toBe(true)
    expect(due(g, at(9, 0, 30), at(9, 1, 30), 0)).toBe(false)
    expect(due(g, at(8, 58), at(8, 59, 30), 0)).toBe(false)
    expect(due(r({ kind: 'at', days: [(WED + 1) % 7], at: '09:00' }), at(8, 59), at(9, 0, 30), 0)).toBe(false)
  })

  it('un intervalo que cruza la medianoche incluye la hora de ayer', () => {
    const g = r({ kind: 'at', days: [WED], at: '23:59' })
    expect(due(g, at(23, 58, 30), at(0, 0, 30, 22), 0)).toBe(true)
  })

  it('cada N horas: cuenta desde la última corrida, o desde que abriste la app', () => {
    const g = r({ kind: 'every', hours: 2 }, at(6))
    expect(due(g, at(7), at(7, 59), at(6))).toBe(false)
    expect(due(g, at(7, 59), at(8, 0, 1), at(6))).toBe(true)
    // La app se abrió a las 7: la corrida atrasada de las 6 no se recupera, se cuenta desde las 7.
    expect(due(g, at(7, 1), at(8, 30), at(7))).toBe(false)
    expect(due(g, at(8, 59), at(9, 0, 1), at(7))).toBe(true)
    expect(due(r({ kind: 'every', hours: 1 }), at(8), at(8, 59), at(8))).toBe(false)
  })

  it('"después de" no depende del reloj', () => {
    expect(due(r({ kind: 'after', recipeId: 'x' }), 0, at(9), 0)).toBe(false)
  })

  it('la próxima vez salta al día marcado', () => {
    expect(nextAt([WED], '09:00', at(9, 0, 1))).toBe(at(9, 0, 0, 28))
    expect(nextAt([WED], '09:00', at(8))).toBe(at(9))
    expect(nextAt([], '09:00', at(8))).toBeNull()
  })
})

describe('rutinas: de punta a punta (agente simulado)', () => {
  function harness() {
    let turn = 0
    const prompts: string[] = []
    const ctx = setup(((task: { worktreePath: string }, cb: { signal: (s: unknown) => void; entry: (e: unknown) => void }, prompt: string) => {
      if (!prompt) return
      prompts.push(prompt)
      turn++
      cb.signal({ type: 'working' })
      writeFileSync(join(task.worktreePath, `paso-${turn}.txt`), `${turn}\n`)
      cb.entry({ id: `a${turn}`, kind: 'assistant', text: `respuesta ${turn}`, ts: Date.now() })
      setTimeout(() => cb.signal({ type: 'turn_done' }), 10)
    }) as never)
    let clock = at(8)
    const settings = defaultSettings()
    const failures: string[] = []
    // `routines` se crea después: la receta le avisa cuando termina.
    const recipes = createRecipes({
      store: ctx.store,
      tasks: ctx.tm,
      settings: () => settings,
      hasKey: () => true,
      changed() {},
      onDone: (run, task) => void routines.onRecipeDone(run, task)
    })
    const routines = createRoutines({ store: ctx.store, recipes, now: () => clock, ran: (_r, code) => void (code && failures.push(code)) })
    ctx.tm.onTurnDone = (t) => void recipes.onTurnDone(t)
    const step = (model: RecipeNode['model'], run: RecipeNode['run'] = 'solo', id = 's'): RecipeNode => ({ id, name: id, model, run, prompt: 'Paso {{objetivo}}\n{{resultado_anterior}}' })
    return { ...ctx, recipes, routines, prompts, failures, step, setClock: (t: number) => (clock = t) }
  }

  it('rutinas "después de": la receta B arranca con el resultado de A, y una cadena en ciclo se corta', async () => {
    const h = harness()
    const p = await h.tm.addProject(makeRepo())
    h.recipes.save({ id: 'A', name: 'A', nodes: [h.step(OR)], edges: [] })
    h.recipes.save({ id: 'B', name: 'B', nodes: [h.step(OR)], edges: [] })
    const b = h.routines.save({ recipeId: 'B', projectId: p.id, goal: 'Meta de B', trigger: { kind: 'after', recipeId: 'A' }, enabled: true })
    await h.recipes.start({ recipeId: 'A', projectId: p.id, goal: 'Meta de A' })
    await waitFor(() => h.store.listTasks().length === 2 && h.store.listTasks().every((t) => h.recipes.status(t.id)?.status === 'done'))
    expect(h.prompts[1]).toContain('Paso Meta de B')
    expect(h.prompts[1]).toContain('respuesta 1')

    // A después de A: cada corrida dispara la siguiente hasta el tope (la rutina de B ya no cuenta).
    h.routines.remove(b.id)
    h.routines.save({ recipeId: 'A', projectId: p.id, goal: 'Otra vez', trigger: { kind: 'after', recipeId: 'A' }, enabled: true })
    const before = h.store.listTasks().length
    await h.recipes.start({ recipeId: 'A', projectId: p.id, goal: 'Meta de A' })
    await waitFor(() => h.store.listTasks().length >= before + 1 + MAX_DEPTH, 15_000)
    await new Promise((res) => setTimeout(res, 400))
    expect(h.store.listTasks().length).toBe(before + 1 + MAX_DEPTH)
  }, 30_000)

  it('rechaza guardar o arrancar si el primer paso usa la suscripción de Claude', async () => {
    const h = harness()
    const p = await h.tm.addProject(makeRepo())
    // Sin modelo propio, el paso usa el de tareas nuevas (Claude por defecto).
    h.recipes.save({ id: 'C', name: 'C', nodes: [h.step(null)], edges: [] })
    expect(() => h.routines.save({ recipeId: 'C', projectId: p.id, goal: 'x', trigger: { kind: 'every', hours: 1 }, enabled: true })).toThrow('routine_claude')
    await expect(h.recipes.start({ recipeId: 'C', projectId: p.id, goal: 'x', routineId: 'r' })).rejects.toThrow('routine_claude')
    expect(h.store.listTasks()).toHaveLength(0)
  })

  it('una rutina se puede apagar aunque su primer paso haya pasado a Claude', async () => {
    const h = harness()
    const p = await h.tm.addProject(makeRepo())
    h.recipes.save({ id: 'E', name: 'E', nodes: [h.step(OR)], edges: [] })
    const e = h.routines.save({ recipeId: 'E', projectId: p.id, goal: 'x', trigger: { kind: 'every', hours: 1 }, enabled: true })
    h.recipes.save({ id: 'E', name: 'E', nodes: [h.step(null)], edges: [] })
    expect(h.routines.save({ ...e, enabled: false }).enabled).toBe(false)
    expect(() => h.routines.save({ ...e, enabled: true })).toThrow('routine_claude')
  })

  it('borrar una receta propia borra sus rutinas; resetear una incluida no', async () => {
    const h = harness()
    const p = await h.tm.addProject(makeRepo())
    const builtin = h.recipes.list().find((x) => x.builtin && !h.recipes.startsWithClaude(x.id))
    h.recipes.save({ id: 'F', name: 'F', nodes: [h.step(OR)], edges: [] })
    h.routines.save({ recipeId: 'F', projectId: p.id, goal: 'x', trigger: { kind: 'every', hours: 1 }, enabled: true })
    if (builtin) h.routines.save({ recipeId: builtin.id, projectId: p.id, goal: 'x', trigger: { kind: 'every', hours: 1 }, enabled: true })
    for (const id of ['F', builtin?.id].filter(Boolean) as string[]) {
      h.recipes.remove(id)
      h.routines.forgetRecipe(id)
    }
    expect(h.routines.list().map((x) => x.recipeId)).toEqual(builtin ? [builtin.id] : [])
  })

  it('dos disparos a la vez arrancan una sola corrida', async () => {
    const h = harness()
    const p = await h.tm.addProject(makeRepo())
    h.recipes.save({ id: 'G', name: 'G', nodes: [h.step(OR, 'interactive')], edges: [] })
    h.routines.save({ recipeId: 'G', projectId: p.id, goal: 'x', trigger: { kind: 'every', hours: 1 }, enabled: true })
    h.setClock(at(9, 0, 5))
    await Promise.all([h.routines.tick(), h.routines.tick()])
    expect(h.store.listTasks()).toHaveLength(1)
  })

  it('no arranca otra corrida mientras la anterior sigue activa, y avisa si no pudo arrancar', async () => {
    const h = harness()
    const p = await h.tm.addProject(makeRepo())
    h.recipes.save({ id: 'I', name: 'I', nodes: [h.step(OR, 'interactive', 'a'), h.step(OR, 'solo', 'b')], edges: [] })
    h.routines.save({ recipeId: 'I', projectId: p.id, goal: 'Meta', trigger: { kind: 'every', hours: 1 }, enabled: true })

    h.setClock(at(8, 59))
    await h.routines.tick()
    expect(h.store.listTasks()).toHaveLength(0) // todavía no pasó 1 h desde que se abrió la app
    h.setClock(at(9, 0, 5))
    await h.routines.tick()
    expect(h.store.listTasks()).toHaveLength(1)
    const t = h.store.listTasks()[0]!
    await waitFor(() => h.recipes.status(t.id)?.status === 'approval')

    h.setClock(at(10, 1))
    await h.routines.tick()
    h.setClock(at(10, 2))
    await h.routines.tick()
    expect(h.store.listTasks()).toHaveLength(1) // sigue esperando tu aprobación

    h.recipes.stop(t.id)
    h.setClock(at(11, 5))
    await h.routines.tick()
    h.setClock(at(11, 6))
    await h.routines.tick()
    expect(h.store.listTasks()).toHaveLength(2)
    expect(h.routines.list()[0]).toMatchObject({ lastError: null })
    expect(h.failures).toEqual([])
  })

  it('días y hora: arranca una vez; lo que cae mientras la compu dormía no se recupera', async () => {
    const h = harness()
    const p = await h.tm.addProject(makeRepo())
    h.recipes.save({ id: 'D', name: 'D', nodes: [h.step(OR)], edges: [] })
    h.routines.save({ recipeId: 'D', projectId: p.id, goal: 'Meta', trigger: { kind: 'at', days: [WED], at: '09:00' }, enabled: true })
    h.setClock(at(8, 59, 40))
    await h.routines.tick()
    h.setClock(at(9, 0, 40))
    await h.routines.tick()
    expect(h.store.listTasks()).toHaveLength(1)
    h.setClock(at(9, 1, 40))
    await h.routines.tick()
    expect(h.store.listTasks()).toHaveLength(1)
    // Mañana a las 09:00 la compu dormía: al despertar (11:00) no se corre lo perdido.
    h.setClock(at(8, 0, 0, 22))
    await h.routines.tick()
    h.setClock(at(11, 0, 0, 22))
    await h.routines.tick()
    expect(h.store.listTasks()).toHaveLength(1)
  })
})
