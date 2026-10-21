import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createUsage, parseClaudeLimits, parseOpenRouterKey, readCodexLimits } from '../src/main/usage'
import { OR, makeRepo, setup, waitFor } from './helpers'
import { TaskError } from '../src/main/tasks'

const cache = () => join(mkdtempSync(join(tmpdir(), 'akari-usage-')), 'u.json')

describe('cupo y gasto', () => {
  it('lee el cupo de la barra de estado de Claude (5 h y 7 días)', () => {
    expect(parseClaudeLimits({ five_hour: { used_percentage: 23.5, resets_at: 1738425600 }, seven_day: { used_percentage: 41.2, resets_at: 1738857600 } }, 1)).toEqual({
      windows: [
        { usedPercent: 23.5, windowMinutes: 300, resetsAt: 1738425600000 },
        { usedPercent: 41.2, windowMinutes: 10080, resetsAt: 1738857600000 }
      ],
      plan: null,
      at: 1
    })
    // Sin suscripción (o antes de la primera respuesta) no hay rate_limits.
    expect(parseClaudeLimits(undefined)).toBeNull()
  })

  it('lee el cupo de Codex por su app-server (protocolo JSON-RPC)', async () => {
    const r = await readCodexLimits(resolve('tests/e2e/fakebin/codex'), { PATH: process.env.PATH ?? '' })
    expect(r.usage?.windows).toEqual([
      { usedPercent: 42, windowMinutes: 300, resetsAt: 1900000000000 },
      { usedPercent: 7, windowMinutes: 10080, resetsAt: 1900500000000 }
    ])
    expect(r.usage?.plan).toBe('plus')
  })

  it('OpenRouter: gasto del mes desde /api/v1/key; sin red, lo registrado por la app', async () => {
    expect(parseOpenRouterKey({ data: { usage_monthly: 3.2, usage_daily: 0.4, limit: 10, limit_remaining: 6.8 } })).toEqual({ usageMonthly: 3.2, usageDaily: 0.4, limit: 10, limitRemaining: 6.8 })
    const calls: string[] = []
    const ok = createUsage({
      cacheFile: cache(),
      openrouterKey: () => 'sk-or-x',
      codex: async () => null,
      localMonthSpend: (p) => (p === 'anthropic' ? 1 : 0.5),
      fetchImpl: (async (url: string, init: RequestInit) => {
        calls.push(`${url} ${(init.headers as Record<string, string>).Authorization}`)
        return new Response(JSON.stringify({ data: { usage_monthly: 3.2, usage_daily: 0.4, limit: null, limit_remaining: null } }))
      }) as typeof fetch
    })
    expect((await ok.get('openrouter')).spend).toMatchObject({ monthUsd: 3.2, source: 'openrouter' })
    // El tope suma OpenRouter (lo que dice OpenRouter) y la API de Anthropic.
    expect(await ok.monthSpend()).toBeCloseTo(4.2)
    expect(calls).toEqual(['https://openrouter.ai/api/v1/key Bearer sk-or-x'])
    const offline = createUsage({ cacheFile: cache(), openrouterKey: () => 'k', codex: async () => null, localMonthSpend: () => 0.5, fetchImpl: (async () => { throw new Error('red') }) as typeof fetch })
    expect(await offline.get('openrouter')).toMatchObject({ error: 'offline', spend: { monthUsd: 0.5, source: 'local' } })
  })

  it('el último cupo de Claude sobrevive a un reinicio', () => {
    const file = cache()
    const deps = { cacheFile: file, openrouterKey: () => undefined, codex: async () => null, localMonthSpend: () => 0 }
    createUsage(deps).recordClaude({ five_hour: { used_percentage: 50, resets_at: 1 } })
    return createUsage(deps).get('claude').then((u) => expect(u.subscription?.windows[0]?.usedPercent).toBe(50))
  })

  it('con el tope superado, una tarea por API no arranca', async () => {
    const repo = makeRepo()
    const ctx = setup((() => undefined) as never)
    ;(ctx.tm as unknown as { d: { budget: unknown } }).d.budget = {
      check: async () => {
        throw new TaskError('budget_exceeded', 'US$ 21.00 / US$ 20')
      }
    }
    const p = await ctx.tm.addProject(repo)
    const t = await ctx.tm.create({ projectId: p.id, goal: 'Gastar', model: OR })
    await waitFor(() => ctx.store.getTask(t.id)?.status === 'failed')
    expect(ctx.store.getTask(t.id)?.error).toEqual({ code: 'budget_exceeded', detail: 'US$ 21.00 / US$ 20' })
    expect(ctx.launcher.launched).toHaveLength(0)
  })
})
