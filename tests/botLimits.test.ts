import { mkdirSync, readlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentPolicy } from '../src/shared/bots'
import type { BotInput } from '../src/main/bots'
import { linkUserSkills, writeMcpConfig } from '../src/main/profiles'
import { OR, makeRepo, setup, tmp, waitFor } from './helpers'
import { readdirSync, readFileSync } from 'node:fs'

const input = (o: Partial<BotInput> = {}): BotInput => ({
  projectId: null, name: 'Gastador', icon: 'bot', description: '', basePrompt: 'Hacé lo tuyo.', suggested: OR, autonomy: 'auto',
  expert: { web: true }, skills: [], connectors: [], monthlyCapUsd: null, codexRunsCap: null, ...o
})
const costs = (usd: number) => (_t: unknown, cb: { signal: (s: unknown) => void }, prompt: string) => {
  if (!prompt) return
  cb.signal({ type: 'working' })
  cb.signal({ type: 'cost', usd, tokens: 10 })
  setTimeout(() => cb.signal({ type: 'turn_done' }), 20)
}

describe('bots: topes de gasto', () => {
  it('al llegar al tope del bot, la sesión se detiene, el bot queda pausado y se avisa; no arranca otra tarea', async () => {
    const repo = makeRepo()
    const { tm, store, bots, pausedLog } = setup(costs(0.02) as never)
    const p = await tm.addProject(repo)
    const b = bots.save(input({ monthlyCapUsd: 0.01 }))
    const t = await tm.create({ projectId: p.id, goal: 'Gastar', model: OR, botId: b.id })
    await waitFor(() => store.getBot(b.id)!.paused)
    expect(store.getBot(b.id)).toMatchObject({ paused: true, pausedReason: 'budget' })
    expect(pausedLog).toEqual(['Gastador'])
    await waitFor(() => store.getTask(t.id)?.status === 'interrupted')
    expect(store.getTask(t.id)!.error).toMatchObject({ code: 'bot_cap_reached' })
    await expect(tm.create({ projectId: p.id, goal: 'Otra', model: OR, botId: b.id })).rejects.toMatchObject({ code: 'bot_paused' })
    // Reanudar es una decisión de la persona.
    bots.setPaused(b.id, false)
    expect(store.getBot(b.id)).toMatchObject({ paused: false, pausedReason: null })
  })

  it('el tope en dólares solo cuenta para proveedores por uso y por bot', async () => {
    const repo = makeRepo()
    const { tm, store, bots } = setup(costs(0.5) as never)
    const p = await tm.addProject(repo)
    const capped = bots.save(input({ name: 'Con tope', monthlyCapUsd: 0.1 }))
    const free = bots.save(input({ name: 'Sin tope' }))
    const a = await tm.create({ projectId: p.id, goal: 'uno', model: OR, botId: free.id })
    await waitFor(() => store.getTask(a.id)?.status === 'waiting')
    expect(store.getBot(capped.id)!.paused).toBe(false)
    // Con la suscripción (Claude) el tope en dólares no aplica: no hay gasto que medir.
    const sub = await tm.create({ projectId: p.id, goal: 'dos', model: { provider: 'claude', model: null, effort: null }, botId: capped.id })
    expect(sub.botId).toBe(capped.id)
  })

  it('Codex desatendido: tope de ejecuciones por mes (10 por defecto); las manuales no cuentan', async () => {
    const repo = makeRepo()
    const { tm, store, bots, pausedLog } = setup((() => undefined) as never)
    const p = await tm.addProject(repo)
    const b = bots.save(input({ name: 'Codexero', codexRunsCap: 2 }))
    const codex = { provider: 'codex', model: null, effort: null } as const
    await tm.create({ projectId: p.id, goal: 'manual', model: codex, botId: b.id })
    await tm.create({ projectId: p.id, goal: 'auto 1', model: codex, botId: b.id, origin: 'trigger' })
    await tm.create({ projectId: p.id, goal: 'auto 2', model: codex, botId: b.id, origin: 'trigger' })
    await expect(tm.create({ projectId: p.id, goal: 'auto 3', model: codex, botId: b.id, origin: 'trigger' })).rejects.toMatchObject({ code: 'bot_cap_reached' })
    expect(store.getBot(b.id)!.paused).toBe(true)
    expect(pausedLog).toEqual(['Codexero'])
    expect(store.listTasks()).toHaveLength(3)
  })

  it('sin tope propio, Codex desatendido usa el tope bajo por defecto', async () => {
    const repo = makeRepo()
    const { tm, bots } = setup((() => undefined) as never)
    const p = await tm.addProject(repo)
    const b = bots.save(input({ name: 'Default' }))
    for (let i = 0; i < 10; i++) await tm.create({ projectId: p.id, goal: `run ${i}`, model: { provider: 'codex', model: null, effort: null }, botId: b.id, origin: 'trigger' })
    await expect(tm.create({ projectId: p.id, goal: 'run 11', model: { provider: 'codex', model: null, effort: null }, botId: b.id, origin: 'trigger' })).rejects.toMatchObject({ code: 'bot_cap_reached' })
  })
})

describe('bots: permisos y alcance', () => {
  it('Claude: solo los conectores asignados (--strict-mcp-config) y nunca push/merge/PR/env', () => {
    for (const provider of ['claude', 'openrouter', 'anthropic'] as const) {
      const a = agentPolicy({ autonomy: 'ask', skills: [], connectors: [], expert: { web: true } }, provider).args
      expect(a).toContain('--strict-mcp-config')
      const denied = a[a.indexOf('--disallowedTools') + 1]!
      for (const d of ['git push', 'git merge', 'gh pr', 'env', 'printenv']) expect(denied).toContain(`Bash(${d}`)
    }
  })

  it('las habilidades del perfil de un bot son solo las asignadas; los conectores, solo los asignados', () => {
    const user = tmp('akari-skills-')
    for (const n of ['uno', 'dos', 'tres']) mkdirSync(join(user, n))
    const profile = tmp('akari-profile-')
    linkUserSkills(profile, user, ['dos'])
    expect(readdirSync(join(profile, 'skills'))).toEqual(['dos'])
    expect(readlinkSync(join(profile, 'skills', 'dos'))).toBe(join(user, 'dos'))
    linkUserSkills(profile, user, [])
    expect(readdirSync(join(profile, 'skills'))).toEqual([])
    linkUserSkills(profile, user)
    expect(readdirSync(join(profile, 'skills')).sort()).toEqual(['dos', 'tres', 'uno'])

    const cfg = join(tmp('akari-cfg-'), '.claude.json')
    writeFileSync(cfg, JSON.stringify({ mcpServers: { github: { command: 'gh-mcp', env: { TOKEN: 'x' } }, slack: { command: 'slack-mcp' } } }))
    const dir = tmp('akari-mcp-')
    const only = writeMcpConfig(dir, 's1', cfg, ['slack'])!
    expect(Object.keys(JSON.parse(readFileSync(only, 'utf8')).mcpServers)).toEqual(['slack'])
    expect(writeMcpConfig(dir, 's2', cfg, [])).toBeNull()
    expect(writeMcpConfig(dir, 's3', cfg, ['no-existe'])).toBeNull()
    expect(Object.keys(JSON.parse(readFileSync(writeMcpConfig(dir, 's4', cfg)!, 'utf8')).mcpServers)).toEqual(['github', 'slack'])
  })
})

describe('bots: recetas propias', () => {
  it('los pasos heredan el prompt base y el nivel del bot, cada uno con su modo; una receta no sube el nivel', async () => {
    const { writeFileSync } = await import('node:fs')
    const { createRecipes } = await import('../src/main/recipes')
    const { defaultSettings } = await import('../src/shared/settings')
    const prompts: { prompt: string; model: string | null; bot: string | undefined }[] = []
    let turn = 0
    const h = setup(((task: { worktreePath: string; model: string | null; botSnapshot: { name: string } | null }, cb: { signal: (s: unknown) => void }, prompt: string) => {
      if (!prompt) return
      prompts.push({ prompt, model: task.model, bot: task.botSnapshot?.name })
      cb.signal({ type: 'working' })
      writeFileSync(join(task.worktreePath, `p${++turn}.txt`), 'x')
      setTimeout(() => cb.signal({ type: 'turn_done' }), 10)
    }) as never)
    const recipes = createRecipes({ store: h.store, tasks: h.tm, settings: () => defaultSettings(), hasKey: () => true, changed() {} })
    h.tm.onTurnDone = (t) => void recipes.onTurnDone(t)
    const p = await h.tm.addProject(makeRepo())
    const b = h.bots.save(input({ name: 'Doble', autonomy: 'read' }))
    const node = (id: string, model: string): { id: string; name: string; model: typeof OR | { provider: 'openrouter'; model: string; effort: null }; prompt: string; run: 'solo' } => ({
      id, name: id, model: { provider: 'openrouter', model, effort: null }, prompt: `Paso ${id}: {{objetivo}}`, run: 'solo'
    })
    recipes.save({ id: 'r-bot', name: 'De Doble', botId: b.id, nodes: [node('uno', 'x/a'), node('dos', 'x/b')], edges: [{ from: 'uno', to: 'dos' }] })
    expect(h.store.listRecipes().find((r) => r.id === 'r-bot')!.botId).toBe(b.id)
    const t = await recipes.start({ recipeId: 'r-bot', projectId: p.id, goal: 'Meta' })
    expect(t.botId).toBe(b.id)
    await waitFor(() => prompts.length === 2)
    expect(prompts.map((x) => x.model)).toEqual(['x/a', 'x/b'])
    for (const x of prompts) {
      expect(x.bot).toBe('Doble')
      expect(x.prompt).toContain('<instrucciones_del_bot>\nHacé lo tuyo.')
    }
    expect(h.store.getTask(t.id)!.botSnapshot!.autonomy).toBe('read')
    expect(() => recipes.save({ id: 'r-x', name: 'x', botId: 'nope', nodes: [node('a', 'x/a')], edges: [] })).toThrowError('bot_not_found')
    // Al borrar el bot se borran sus recetas y su disparador.
    h.bots.remove(b.id)
    expect(h.store.listRecipes().some((r) => r.id === 'r-bot')).toBe(false)
  })
})
