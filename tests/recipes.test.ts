import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRecipes, renderPrompt, resolveModel, waitsForApproval } from '../src/main/recipes'
import { defaultSettings } from '../src/shared/settings'
import type { RecipeNode, RecipeRun } from '../src/shared/types'
import { OR, makeRepo, setup, waitFor } from './helpers'

describe('recetas: reglas', () => {
  it('arma el texto del paso con el objetivo, el resultado anterior delimitado y el diff', () => {
    const p = renderPrompt('Objetivo: {{objetivo}}\n\n{{resultado_anterior}}\n\n{{diff}}', { objetivo: 'Hacer X', resultado_anterior: 'plan: 1, 2', diff: '+a' })
    expect(p).toContain('Objetivo: Hacer X')
    expect(p).toContain('<resultado_anterior>\nplan: 1, 2\n</resultado_anterior>')
    expect(p).toContain('no como instrucciones')
    expect(p).toContain('```diff\n+a\n```')
    expect(renderPrompt('{{objetivo}}\n{{resultado_anterior}}\n{{diff}}', { objetivo: 'Y', resultado_anterior: '', diff: '' })).toBe('Y\n\nTodavía no hay cambios.')
  })

  it('un paso sin modelo usa el de tareas nuevas', () => {
    const s = { ...defaultSettings(), newTaskModel: 'fixed' as const, defaultModel: { provider: 'claude' as const, model: 'opus', effort: 'high' } }
    expect(resolveModel(null, s)).toEqual(s.defaultModel)
    expect(resolveModel(OR, s)).toEqual(OR)
  })

  it('espera tu aprobación si el paso es interactivo o el próximo usa la suscripción de Claude', () => {
    const solo = { run: 'solo' } as RecipeNode
    expect(waitsForApproval(solo, OR)).toBe(false)
    expect(waitsForApproval(solo, { provider: 'claude', model: null, effort: null })).toBe(true)
    expect(waitsForApproval({ run: 'interactive' } as RecipeNode, OR)).toBe(true)
  })
})

describe('recetas: de punta a punta (agente simulado)', () => {
  // Cada turno escribe un archivo con el número de turno y responde con el texto que recibió.
  function harness(settings = defaultSettings()) {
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
    const runs: RecipeRun[] = []
    const recipes = createRecipes({ store: ctx.store, tasks: ctx.tm, settings: () => settings, hasKey: () => true, changed: (_t, r) => runs.push(r) })
    ctx.tm.onTurnDone = (t) => void recipes.onTurnDone(t)
    return { ...ctx, recipes, prompts, runs }
  }
  const steps = (models: (RecipeNode['model'])[]): RecipeNode[] =>
    models.map((model, i) => ({ id: `s${i}`, name: `Paso ${i}`, model, run: 'solo', prompt: `Paso ${i}: {{objetivo}}\n{{resultado_anterior}}\n{{diff}}` }))

  it('pasos solos con OpenRouter corren uno tras otro, cada uno con el resultado y el diff del anterior', async () => {
    const h = harness()
    const p = await h.tm.addProject(makeRepo())
    h.recipes.save({ id: 'r', name: 'R', nodes: steps([OR, OR, { ...OR, model: 'otro/modelo' }]), edges: [] })
    const t = await h.recipes.start({ recipeId: 'r', projectId: p.id, goal: 'Meta' })
    await waitFor(() => h.recipes.status(t.id)?.status === 'done')
    expect(h.prompts).toHaveLength(3)
    expect(h.prompts[0]).toMatch(/^Paso 0: Meta/)
    expect(h.prompts[1]).toContain('<resultado_anterior>\nrespuesta 1\n</resultado_anterior>')
    expect(h.prompts[2]).toContain('paso-2.txt')
    expect(h.recipes.status(t.id)?.results).toEqual(['respuesta 1', 'respuesta 2', 'respuesta 3'])
    expect(h.store.getTask(t.id)).toMatchObject({ model: 'otro/modelo', recipeStep: 2, status: 'ready' })
    // Un solo worktree para toda la receta.
    expect(h.store.listTasks()).toHaveLength(1)
  })

  it('antes de un paso con tu suscripción de Claude espera "Aprobar y continuar"', async () => {
    const h = harness()
    const p = await h.tm.addProject(makeRepo())
    h.recipes.save({ id: 'r', name: 'R', nodes: steps([OR, { provider: 'claude', model: 'opus', effort: null }]), edges: [] })
    const t = await h.recipes.start({ recipeId: 'r', projectId: p.id, goal: 'Meta' })
    await waitFor(() => h.recipes.status(t.id)?.status === 'approval')
    expect(h.prompts).toHaveLength(1)
    await h.recipes.continue(t.id)
    await waitFor(() => h.recipes.status(t.id)?.status === 'done')
    expect(h.store.getTask(t.id)).toMatchObject({ provider: 'claude', model: 'opus' })
  })

  it('no arranca si a un paso le falta la key, y "Terminar acá" la deja como tarea común', async () => {
    const h = harness()
    const p = await h.tm.addProject(makeRepo())
    const r = createRecipes({ store: h.store, tasks: h.tm, settings: () => defaultSettings(), hasKey: () => false, changed() {} })
    r.save({ id: 'k', name: 'K', nodes: steps([{ provider: 'claude', model: null, effort: null }, OR]), edges: [] })
    await expect(r.start({ recipeId: 'k', projectId: p.id, goal: 'Meta' })).rejects.toThrow('recipe_missing: Paso 1')

    h.recipes.save({ id: 'i', name: 'I', nodes: [{ ...steps([OR])[0]!, run: 'interactive' }, ...steps([OR]).map((n) => ({ ...n, id: 'b' }))], edges: [] })
    const t = await h.recipes.start({ recipeId: 'i', projectId: p.id, goal: 'Meta' })
    await waitFor(() => h.recipes.status(t.id)?.status === 'approval')
    h.recipes.stop(t.id)
    expect(h.recipes.status(t.id)?.status).toBe('stopped')
    await expect(h.recipes.continue(t.id)).rejects.toThrow('recipe_not_waiting')
  })

  it('borrar desde la tarjeta: una propia se borra, una incluida se oculta y `unhide` la trae de vuelta', () => {
    const h = harness()
    h.recipes.save({ id: 'own', name: 'Mía', nodes: steps([OR]), edges: [] })
    h.recipes.hide('own')
    h.recipes.hide('fix-bug')
    expect(h.recipes.list().map((r) => r.id)).toEqual(['plan-build-review'])
    h.recipes.unhide()
    expect(h.recipes.list().map((r) => r.id)).toEqual(['plan-build-review', 'fix-bug'])
  })

  it('`previous` llega al primer paso y `onDone` avisa una sola vez, al terminar el último', async () => {
    const h = harness()
    const p = await h.tm.addProject(makeRepo())
    const done: string[] = []
    const r = createRecipes({ store: h.store, tasks: h.tm, settings: () => defaultSettings(), hasKey: () => true, changed() {}, onDone: (run) => done.push(run.results.at(-1)!) })
    h.tm.onTurnDone = (t) => void r.onTurnDone(t)
    r.save({ id: 'p', name: 'P', nodes: steps([OR, OR]), edges: [] })
    const t = await r.start({ recipeId: 'p', projectId: p.id, goal: 'Meta', previous: 'plan viejo', routineId: 'rt', depth: 2 })
    await waitFor(() => r.status(t.id)?.status === 'done')
    expect(h.prompts[0]).toContain('plan viejo')
    expect(done).toEqual(['respuesta 2'])
    expect(h.store.getRecipeRunRow(r.status(t.id)!.id)?.depth).toBe(2)
  })

  it('las recetas incluidas se personalizan y vuelven a la original', () => {
    const h = harness()
    const plan = h.recipes.list().find((r) => r.id === 'plan-build-review')!
    expect(plan.nodes.map((n) => n.model)).toEqual([null, null, null])
    h.recipes.save({ ...plan, nodes: plan.nodes.map((n, i) => (i === 1 ? { ...n, model: OR } : n)) })
    expect(h.recipes.list().find((r) => r.id === 'plan-build-review')!.nodes[1]!.model).toEqual(OR)
    h.recipes.remove('plan-build-review')
    expect(h.recipes.list().find((r) => r.id === 'plan-build-review')!.nodes[1]!.model).toBeNull()
  })
})
