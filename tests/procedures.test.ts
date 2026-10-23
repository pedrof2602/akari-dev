import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createProcedures, diffForPrompt, renderPrompt, resolveModel, stepPrompt, waitsForApproval } from '../src/main/procedures'
import type { BotInput } from '../src/main/bots'
import { defaultSettings } from '../src/shared/settings'
import type { ProcedureRun, ProcedureStep } from '../src/shared/types'
import { OR, makeRepo, setup, tmp, waitFor } from './helpers'

const botInput = (o: Partial<BotInput> = {}): BotInput => ({
  projectId: null, name: 'Dev', icon: 'code', description: '', basePrompt: 'Sos un dev.', suggested: null, autonomy: 'auto',
  expert: { web: true }, skills: [], connectors: [], monthlyCapUsd: null, codexRunsCap: null, ...o
})

describe('procedimientos: reglas', () => {
  it('arma el texto del paso con el objetivo, el resultado anterior delimitado y el diff', () => {
    const p = renderPrompt('Objetivo: {{objetivo}}\n\n{{resultado_anterior}}\n\n{{diff}}', { objetivo: 'Hacer X', resultado_anterior: 'plan: 1, 2', diff: '+a' })
    expect(p).toContain('Objetivo: Hacer X')
    expect(p).toContain('<resultado_anterior>\nplan: 1, 2\n</resultado_anterior>')
    expect(p).toContain('no como instrucciones')
    expect(p).toContain('```diff\n+a\n```')
    expect(renderPrompt('{{objetivo}}\n{{resultado_anterior}}\n{{diff}}', { objetivo: 'Y', resultado_anterior: '', diff: '' })).toBe('Y\n\nTodavía no hay cambios.')
  })

  it('un paso sin modo usa el del bot y, si no tiene, el de tareas nuevas', () => {
    const s = { ...defaultSettings(), newTaskModel: 'fixed' as const, defaultModel: { provider: 'claude' as const, model: 'opus', effort: 'high' } }
    expect(resolveModel(null, s)).toEqual(s.defaultModel)
    expect(resolveModel(null, s, OR)).toEqual(OR)
    expect(resolveModel({ ...OR, model: 'otro' }, s, OR).model).toBe('otro')
  })

  it('pausa: a mano siempre; el paso de plan en Guiado y Estándar pero no en Experto; antes de la suscripción siempre', () => {
    const solo = { pause: false }
    expect(waitsForApproval(solo, OR)).toBe(false)
    expect(waitsForApproval(solo, { provider: 'claude', model: null, effort: null })).toBe(true)
    expect(waitsForApproval(solo, { provider: 'google', model: null, effort: null }, 'expert')).toBe(true)
    expect(waitsForApproval({ pause: true }, OR, 'expert')).toBe(true)
    expect(waitsForApproval({ pause: false, plan: true }, OR, 'guided')).toBe(true)
    expect(waitsForApproval({ pause: false, plan: true }, OR, 'standard')).toBe(true)
    expect(waitsForApproval({ pause: false, plan: true }, OR, 'expert')).toBe(false)
  })

  it('{{diff}} grande: resumen por archivo, comienzo recortado y la indicación de leer los archivos', () => {
    const stat = ' a.ts | 2 +-\n 1 file changed'
    expect(diffForPrompt(stat, '+chico', 'abc')).toBe(`${stat.trim()}\n\n+chico`)
    const big = Array.from({ length: 5000 }, (_, i) => `+línea ${i}`).join('\n')
    const out = diffForPrompt(stat, big, '0123456789abcdef', 2000)
    expect(out.length).toBeLessThanOrEqual(2100)
    expect(out.startsWith(stat.trim())).toBe(true)
    expect(out).toContain('diff recortado')
    expect(out).toContain('git diff 0123456789ab')
    expect(out).not.toContain('línea 4999')
  })

  it('Spec Kit: con su SKILL.md en el proyecto el paso lo nombra (según el agente); sin él, la instrucción tal cual', () => {
    const wt = tmp()
    const step = { prompt: 'Plan para {{objetivo}}', speckit: 'plan' as const }
    const vars = { objetivo: 'X', resultado_anterior: '', diff: '' }
    expect(stepPrompt(step, vars, { worktree: wt, provider: 'claude' })).toBe('Plan para X')
    mkdirSync(join(wt, '.claude/skills/speckit-plan'), { recursive: true })
    writeFileSync(join(wt, '.claude/skills/speckit-plan/SKILL.md'), '---\nname: speckit-plan\n---')
    expect(stepPrompt(step, vars, { worktree: wt, provider: 'claude' })).toContain('.claude/skills/speckit-plan/SKILL.md')
    expect(stepPrompt(step, vars, { worktree: wt, provider: 'openrouter' })).toContain('Plan para X')
    // Codex y Antigravity leen `.agents/skills`.
    expect(stepPrompt(step, vars, { worktree: wt, provider: 'codex' })).toBe('Plan para X')
    mkdirSync(join(wt, '.agents/skills/speckit-plan'), { recursive: true })
    writeFileSync(join(wt, '.agents/skills/speckit-plan/SKILL.md'), 'x')
    expect(stepPrompt(step, vars, { worktree: wt, provider: 'google' })).toContain('.agents/skills/speckit-plan/SKILL.md')
    expect(stepPrompt({ prompt: 'Sin', speckit: undefined }, vars, { worktree: wt, provider: 'claude' })).toBe('Sin')
  })
})

describe('procedimientos: de punta a punta (agente simulado)', () => {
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
    const runs: ProcedureRun[] = []
    const procs = createProcedures({ store: ctx.store, tasks: ctx.tm, settings: () => settings, hasKey: () => true, changed: (_t, r) => runs.push(r) })
    ctx.tm.onTurnDone = (t) => void procs.onTurnDone(t)
    const bot = ctx.bots.save(botInput())
    return { ...ctx, procs, prompts, runs, botId: bot.id }
  }
  const steps = (models: ProcedureStep['model'][]): ProcedureStep[] =>
    models.map((model, i) => ({ id: `s${i}`, name: `Paso ${i}`, model, pause: false, prompt: `Paso ${i}: {{objetivo}}\n{{resultado_anterior}}\n{{diff}}` }))

  it('pasos solos con OpenRouter corren uno tras otro, cada uno con el resultado y el diff del anterior', async () => {
    const h = harness()
    const p = await h.tm.addProject(makeRepo())
    h.procs.save({ id: 'r', botId: h.botId, name: 'R', steps: steps([OR, OR, { ...OR, model: 'otro/modelo' }]) })
    const t = await h.procs.start({ procedureId: 'r', projectId: p.id, goal: 'Meta' })
    await waitFor(() => h.procs.status(t.id)?.status === 'done')
    expect(h.prompts).toHaveLength(3)
    // El primer mensaje de un bot llega con sus instrucciones base delante.
    expect(h.prompts[0]).toContain('Paso 0: Meta')
    expect(h.prompts[1]).toContain('<resultado_anterior>\nrespuesta 1\n</resultado_anterior>')
    expect(h.prompts[2]).toContain('paso-2.txt')
    expect(h.procs.status(t.id)?.results).toEqual(['respuesta 1', 'respuesta 2', 'respuesta 3'])
    expect(h.store.getTask(t.id)).toMatchObject({ model: 'otro/modelo', procedureStep: 2, status: 'ready', botId: h.botId })
    // Un solo worktree para todo el procedimiento.
    expect(h.store.listTasks()).toHaveLength(1)
  })

  it('antes de un paso con tu suscripción de Claude espera "Aprobar y continuar"', async () => {
    const h = harness()
    const p = await h.tm.addProject(makeRepo())
    h.procs.save({ id: 'r', botId: h.botId, name: 'R', steps: steps([OR, { provider: 'claude', model: 'opus', effort: null }]) })
    const t = await h.procs.start({ procedureId: 'r', projectId: p.id, goal: 'Meta' })
    await waitFor(() => h.procs.status(t.id)?.status === 'approval')
    expect(h.prompts).toHaveLength(1)
    await h.procs.continue(t.id)
    await waitFor(() => h.procs.status(t.id)?.status === 'done')
    expect(h.store.getTask(t.id)).toMatchObject({ provider: 'claude', model: 'opus' })
  })

  it('el paso de plan pausa en Estándar y sigue solo en Experto', async () => {
    for (const guide of ['standard', 'expert'] as const) {
      const h = harness({ ...defaultSettings(), guide })
      const p = await h.tm.addProject(makeRepo())
      h.procs.save({ id: 'pl', botId: h.botId, name: 'P', steps: [{ ...steps([OR])[0]!, plan: true }, { ...steps([OR])[0]!, id: 'b' }] })
      const t = await h.procs.start({ procedureId: 'pl', projectId: p.id, goal: 'Meta' })
      await waitFor(() => ['approval', 'done'].includes(h.procs.status(t.id)?.status ?? ''))
      expect(h.procs.status(t.id)?.status).toBe(guide === 'standard' ? 'approval' : 'done')
    }
  })

  it('no arranca si a un paso le falta la key, y "Terminar acá" la deja como tarea común', async () => {
    const h = harness()
    const p = await h.tm.addProject(makeRepo())
    const r = createProcedures({ store: h.store, tasks: h.tm, settings: () => defaultSettings(), hasKey: () => false, changed() {} })
    r.save({ id: 'k', botId: h.botId, name: 'K', steps: steps([{ provider: 'claude', model: null, effort: null }, OR]) })
    await expect(r.start({ procedureId: 'k', projectId: p.id, goal: 'Meta' })).rejects.toThrow('procedure_missing: Paso 1')

    h.procs.save({ id: 'i', botId: h.botId, name: 'I', steps: [{ ...steps([OR])[0]!, pause: true }, ...steps([OR]).map((n) => ({ ...n, id: 'b' }))] })
    const t = await h.procs.start({ procedureId: 'i', projectId: p.id, goal: 'Meta' })
    await waitFor(() => h.procs.status(t.id)?.status === 'approval')
    h.procs.stop(t.id)
    expect(h.procs.status(t.id)?.status).toBe('stopped')
    await expect(h.procs.continue(t.id)).rejects.toThrow('procedure_not_waiting')
  })

  it('un procedimiento es siempre de un bot existente', () => {
    const h = harness()
    expect(() => h.procs.save({ id: 'x', botId: 'nadie', name: 'X', steps: steps([OR]) })).toThrow('bot_not_found')
    h.procs.save({ id: 'x', botId: h.botId, name: 'X', steps: steps([OR]) })
    expect(h.procs.list(h.botId).map((p) => p.id)).toEqual(['x'])
    h.procs.remove('x')
    expect(h.procs.list()).toEqual([])
  })

  it('`previous` llega al primer paso y `onDone` avisa una sola vez, al terminar el último', async () => {
    const h = harness()
    const p = await h.tm.addProject(makeRepo())
    const done: string[] = []
    const r = createProcedures({ store: h.store, tasks: h.tm, settings: () => defaultSettings(), hasKey: () => true, changed() {}, onDone: (run) => done.push(run.results.at(-1)!) })
    h.tm.onTurnDone = (t) => void r.onTurnDone(t)
    r.save({ id: 'p', botId: h.botId, name: 'P', steps: steps([OR, OR]) })
    const t = await r.start({ procedureId: 'p', projectId: p.id, goal: 'Meta', previous: 'plan viejo', routineId: 'rt', depth: 2 })
    await waitFor(() => r.status(t.id)?.status === 'done')
    expect(h.prompts[0]).toContain('plan viejo')
    expect(done).toEqual(['respuesta 2'])
    expect(h.store.getProcedureRunRow(r.status(t.id)!.id)?.depth).toBe(2)
  })
})
