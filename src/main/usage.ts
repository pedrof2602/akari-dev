import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import type { LimitWindow, ProviderUsage, SubscriptionUsage } from '../shared/types'

// Cupo y gasto por proveedor, siempre por vías oficiales y con tus propias cuentas:
// - Claude: la barra de estado de Claude Code (`rate_limits`), que llega por el canal de hooks de cada sesión.
//   La app nunca lee el token ni el tráfico de Claude Code (REGLA DURA 1).
// - Codex: `account/rateLimits/read` del protocolo `codex app-server`.
// - OpenRouter: `GET /api/v1/key` con tu key.

const CODEX_TTL = 2 * 60_000
const OPENROUTER_TTL = 60_000

type Json = Record<string, unknown>

/** `rate_limits` de la barra de estado de Claude Code: ventanas de 5 h y 7 días. */
export function parseClaudeLimits(rl: unknown, now = Date.now()): SubscriptionUsage | null {
  const r = rl as Json | undefined
  const win = (w: unknown, minutes: number): LimitWindow | null => {
    const x = w as Json | undefined
    return typeof x?.used_percentage === 'number' ? { usedPercent: x.used_percentage, windowMinutes: minutes, resetsAt: typeof x.resets_at === 'number' ? x.resets_at * 1000 : null } : null
  }
  const windows = [win(r?.five_hour, 300), win(r?.seven_day, 10080)].filter((w): w is LimitWindow => !!w)
  return windows.length ? { windows, plan: null, at: now } : null
}

/** Respuesta de `account/rateLimits/read` (camelCase del protocolo v2). */
export function parseCodexLimits(result: unknown, now = Date.now()): SubscriptionUsage | null {
  const rl = (result as Json | undefined)?.rateLimits as Json | undefined
  const win = (w: unknown): LimitWindow | null => {
    const x = w as Json | undefined
    return typeof x?.usedPercent === 'number'
      ? { usedPercent: x.usedPercent, windowMinutes: (x.windowDurationMins as number) ?? null, resetsAt: typeof x.resetsAt === 'number' ? x.resetsAt * 1000 : null }
      : null
  }
  const windows = [win(rl?.primary), win(rl?.secondary)].filter((w): w is LimitWindow => !!w)
  return windows.length ? { windows, plan: typeof rl?.planType === 'string' ? rl.planType : null, at: now } : null
}

/** Una consulta corta al app-server de Codex: handshake, lectura del cupo y cierre. */
export function readCodexLimits(bin: string, env: Record<string, string>, timeoutMs = 15_000): Promise<{ usage: SubscriptionUsage | null; error?: string }> {
  return new Promise((resolve) => {
    const child = spawn(bin, ['app-server'], { env, stdio: ['pipe', 'pipe', 'ignore'] })
    const finish = (r: { usage: SubscriptionUsage | null; error?: string }) => {
      clearTimeout(timer)
      child.kill()
      resolve(r)
    }
    const timer = setTimeout(() => finish({ usage: null, error: 'timeout' }), timeoutMs)
    child.on('error', () => finish({ usage: null, error: 'spawn' }))
    const send = (o: Json) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`)
    createInterface({ input: child.stdout }).on('line', (line) => {
      let msg: Json
      try {
        msg = JSON.parse(line) as Json
      } catch {
        return
      }
      if (msg.id === 1) {
        send({ method: 'initialized' })
        send({ id: 2, method: 'account/rateLimits/read', params: {} })
      } else if (msg.id === 2) {
        const err = msg.error as Json | undefined
        if (err) finish({ usage: null, error: /auth/i.test(String(err.message)) ? 'not_logged_in' : 'error' })
        else finish({ usage: parseCodexLimits(msg.result) })
      }
    })
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'akari_dev', title: 'Akari Dev', version: '0.1.0' } } })
  })
}

export interface OpenRouterKeyInfo {
  usageMonthly: number
  usageDaily: number
  limit: number | null
  limitRemaining: number | null
}

export function parseOpenRouterKey(body: unknown): OpenRouterKeyInfo | null {
  const d = (body as Json | undefined)?.data as Json | undefined
  if (!d || typeof d.usage_monthly !== 'number') return null
  const num = (v: unknown) => (typeof v === 'number' ? v : null)
  return { usageMonthly: d.usage_monthly, usageDaily: num(d.usage_daily) ?? 0, limit: num(d.limit), limitRemaining: num(d.limit_remaining) }
}

/** Mes en UTC, igual que el `usage_monthly` de OpenRouter. */
export const monthOf = (t = Date.now()) => new Date(t).toISOString().slice(0, 7)

export interface UsageDeps {
  cacheFile: string
  openrouterKey: () => string | undefined
  codex: () => Promise<{ bin: string; env: Record<string, string> } | null>
  /** Gasto registrado por la app este mes (US$) para un proveedor por API. */
  localMonthSpend: (provider: 'openrouter' | 'anthropic') => number
  fetchImpl?: typeof fetch
  readCodex?: typeof readCodexLimits
}

export function createUsage(d: UsageDeps) {
  const fetchImpl = d.fetchImpl ?? fetch
  const readCodex = d.readCodex ?? readCodexLimits
  // El último cupo de Claude se guarda: entre sesiones se muestra con su hora ("hace 10 min").
  let claude: SubscriptionUsage | null = null
  try {
    if (existsSync(d.cacheFile)) claude = (JSON.parse(readFileSync(d.cacheFile, 'utf8')) as { claude?: SubscriptionUsage }).claude ?? null
  } catch {
    claude = null
  }
  let codex: { at: number; value: ProviderUsage } | null = null
  let openrouter: { at: number; value: ProviderUsage } | null = null
  let lastWrite = 0

  async function openrouterUsage(refresh: boolean): Promise<ProviderUsage> {
    if (openrouter && !refresh && Date.now() - openrouter.at < OPENROUTER_TTL) return openrouter.value
    const key = d.openrouterKey()
    let value: ProviderUsage
    if (!key) value = { provider: 'openrouter', spend: null, error: 'no_key' }
    else {
      try {
        const res = await fetchImpl('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) })
        const info = res.ok ? parseOpenRouterKey(await res.json()) : null
        value = info ? { provider: 'openrouter', spend: { monthUsd: info.usageMonthly, dayUsd: info.usageDaily, keyLimitUsd: info.limit, keyRemainingUsd: info.limitRemaining, source: 'openrouter' } } : { provider: 'openrouter', spend: localSpend(), error: res.status === 401 ? 'auth_key' : 'offline' }
      } catch {
        value = { provider: 'openrouter', spend: localSpend(), error: 'offline' }
      }
    }
    openrouter = { at: Date.now(), value }
    return value
  }

  const localSpend = (provider: 'openrouter' | 'anthropic' = 'openrouter') => ({ monthUsd: d.localMonthSpend(provider), dayUsd: null, keyLimitUsd: null, keyRemainingUsd: null, source: 'local' as const })

  async function codexUsage(refresh: boolean): Promise<ProviderUsage> {
    if (codex && !refresh && Date.now() - codex.at < CODEX_TTL) return codex.value
    const c = await d.codex()
    const r = c ? await readCodex(c.bin, c.env) : { usage: null, error: 'not_installed' }
    const value: ProviderUsage = { provider: 'codex', subscription: r.usage, ...(r.error ? { error: r.error } : {}) }
    codex = { at: Date.now(), value }
    return value
  }

  return {
    /** Lo que manda la barra de estado de una sesión de Claude. Se escribe a disco como mucho cada 30 s. */
    recordClaude(rateLimits: unknown): void {
      const u = parseClaudeLimits(rateLimits)
      if (!u) return
      claude = u
      if (Date.now() - lastWrite > 30_000) {
        lastWrite = Date.now()
        try {
          writeFileSync(d.cacheFile, JSON.stringify({ claude }))
        } catch {
          /* sin caché: se muestra el valor en memoria */
        }
      }
    },

    /** El uso del proveedor con el que estás trabajando. */
    async get(provider: ProviderUsage['provider'], refresh = false): Promise<ProviderUsage> {
      if (provider === 'claude') return { provider, subscription: claude, ...(claude ? {} : { error: 'no_session' }) }
      if (provider === 'codex') return codexUsage(refresh)
      // agy no informa su cupo por ningún canal oficial: solo se muestra el plan que declara su terminal.
      if (provider === 'google') return { provider, subscription: null, error: 'no_quota_info' }
      if (provider === 'openrouter') return openrouterUsage(refresh)
      return { provider, spend: localSpend('anthropic') }
    },

    /** Gasto del mes por API para el tope: OpenRouter (lo que dice OpenRouter, o lo registrado) + Anthropic API. */
    async monthSpend(): Promise<number> {
      const o = await openrouterUsage(false)
      return (o.spend?.monthUsd ?? 0) + d.localMonthSpend('anthropic')
    }
  }
}

export type Usage = ReturnType<typeof createUsage>
