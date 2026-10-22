import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { ModelCatalog, ModelOption } from '../shared/types'
import { run } from './exec'

// Catálogo del selector de modelo. Claude: alias fijos de Claude Code (`claude --model`, `--effort`).
// Codex: `codex debug models` (catálogo real de la cuenta). Google: `agy models` (uno por línea: id, tab, nombre). OpenRouter: /api/v1/models ordenado por programación.

const EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']
export const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/models?sort=coding-high-to-low&supported_parameters=tools'
const CACHE_MS = 6 * 60 * 60 * 1000

const byEffort = (a: string, b: string) => EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b)

/** Los alias apuntan siempre al último modelo de cada familia; id null deja el que tengas configurado en Claude Code. */
export function claudeModels(provider: 'claude' | 'anthropic'): ModelOption[] {
  const m = (id: string | null, name: string, efforts = CLAUDE_EFFORTS): ModelOption => ({ provider, id, name, efforts, defaultEffort: null })
  // shortcut: Haiku sin esfuerzo porque no está confirmado que lo soporte; agregarlo si `claude --effort` lo acepta.
  return [m(null, ''), m('fable', 'Fable'), m('opus', 'Opus'), m('sonnet', 'Sonnet'), m('haiku', 'Haiku', [])]
}

type Json = Record<string, unknown>

export function parseCodexCatalog(json: unknown): ModelOption[] {
  const list = ((json as Json)?.models as Json[] | undefined) ?? []
  const models = list
    .filter((m) => m.visibility === 'list' && typeof m.slug === 'string')
    .sort((a, b) => ((a.priority as number) ?? 99) - ((b.priority as number) ?? 99))
    .map(
      (m): ModelOption => ({
        provider: 'codex',
        id: m.slug as string,
        name: (m.display_name as string) || (m.slug as string),
        efforts: ((m.supported_reasoning_levels as Json[] | undefined) ?? []).map((e) => e.effort as string).filter(Boolean).sort(byEffort),
        defaultEffort: (m.default_reasoning_level as string) ?? null
      })
    )
  return [{ provider: 'codex', id: null, name: '', efforts: [], defaultEffort: null }, ...models]
}

/** `agy models`: una línea "id<TAB>nombre" por modelo (el esfuerzo ya viene en el id). Vacío = sin sesión. */
export function parseAgyModels(stdout: string): ModelOption[] {
  const models = stdout
    .split('\n')
    .map((l) => l.split('\t'))
    .filter((p) => p.length === 2 && p[0]!.trim() && p[1]!.trim())
    .map(([id, name]): ModelOption => ({ provider: 'google', id: id!.trim(), name: name!.trim(), efforts: [], defaultEffort: null }))
  return models.length ? [{ provider: 'google', id: null, name: '', efforts: [], defaultEffort: null }, ...models] : []
}

/** Por precio de salida (US$ por millón): es lo que más pesa en tareas de código largas. */
export function tierOf(outputPerM: number): 'premium' | 'mid' | 'cheap' {
  if (outputPerM >= 15) return 'premium'
  if (outputPerM >= 2) return 'mid'
  return 'cheap'
}

export function parseOpenRouter(json: unknown): ModelOption[] {
  const list = ((json as Json)?.data as Json[] | undefined) ?? []
  return list
    .filter((m) => typeof m.id === 'string' && !(m.id as string).includes(':batch'))
    .map((m): ModelOption => {
      const p = (m.pricing as Json) ?? {}
      const price = { input: Number(p.prompt ?? 0) * 1e6, output: Number(p.completion ?? 0) * 1e6 }
      const r = (m.reasoning as Json | undefined) ?? {}
      return {
        provider: 'openrouter',
        id: m.id as string,
        name: (m.name as string) || (m.id as string),
        efforts: ((r.supported_efforts as string[] | undefined) ?? []).filter((e) => EFFORT_ORDER.includes(e)).sort(byEffort),
        defaultEffort: (r.default_effort as string) ?? null,
        price,
        tier: tierOf(price.output)
      }
    })
    .filter((m) => Number.isFinite(m.price!.output) && m.price!.output >= 0)
}

export interface CatalogDeps {
  cacheFile: string
  hasOpenRouterKey: () => boolean
  codexEnv: () => Promise<Record<string, string>>
  codexBin: () => Promise<string | null>
  googleEnv: () => Promise<Record<string, string>>
  googleBin: () => Promise<string | null>
  fetchImpl?: typeof fetch
}

export function createModelCatalog(d: CatalogDeps) {
  let codex: ModelOption[] | null = null
  let google: ModelOption[] | null = null
  const fetchImpl = d.fetchImpl ?? fetch

  function readCache(): { at: number; models: ModelOption[] } | null {
    try {
      return existsSync(d.cacheFile) ? (JSON.parse(readFileSync(d.cacheFile, 'utf8')) as { at: number; models: ModelOption[] }) : null
    } catch {
      return null
    }
  }

  async function openrouter(refresh: boolean): Promise<{ models: ModelOption[]; error?: string }> {
    // Sin key no se consulta OpenRouter: quien no lo usa no le manda ni una petición.
    if (!d.hasOpenRouterKey()) return { models: [], error: 'no_key' }
    const cache = readCache()
    if (cache && !refresh && Date.now() - cache.at < CACHE_MS) return { models: cache.models }
    try {
      const res = await fetchImpl(OPENROUTER_URL, { signal: AbortSignal.timeout(15_000) })
      if (!res.ok) throw new Error(String(res.status))
      const models = parseOpenRouter(await res.json())
      if (!models.length) throw new Error('empty')
      writeFileSync(d.cacheFile, JSON.stringify({ at: Date.now(), models }))
      return { models }
    } catch {
      return { models: cache?.models ?? [], error: 'offline' }
    }
  }

  async function codexList(refresh: boolean): Promise<{ models: ModelOption[]; error?: string }> {
    if (codex && !refresh) return { models: codex }
    const bin = await d.codexBin()
    if (!bin) return { models: [], error: 'not_installed' }
    const env = await d.codexEnv()
    const login = await run(bin, ['login', 'status'], { env, timeoutMs: 15_000 })
    if (login.code !== 0) return { models: [], error: 'not_logged_in' }
    const r = await run(bin, ['debug', 'models'], { env, timeoutMs: 20_000 })
    try {
      codex = parseCodexCatalog(JSON.parse(r.stdout))
    } catch {
      return { models: [], error: 'offline' }
    }
    return { models: codex }
  }

  async function googleList(refresh: boolean): Promise<{ models: ModelOption[]; error?: string }> {
    if (google && !refresh) return { models: google }
    const bin = await d.googleBin()
    if (!bin) return { models: [], error: 'not_installed' }
    const r = await run(bin, ['models'], { env: await d.googleEnv(), timeoutMs: 20_000 })
    const models = parseAgyModels(r.stdout)
    // Sin modelos no hay forma de distinguir "sin sesión" de "sin red": se avisa lo primero y el botón de conectar abre la terminal de agy.
    // Una lista vacía no se guarda: así la próxima consulta vuelve a preguntar (y sigue avisando) en lugar de devolver [] sin error.
    if (!models.length) return { models: [], error: 'not_logged_in' }
    google = models
    return { models }
  }

  return {
    async list(refresh = false): Promise<ModelCatalog> {
      const [c, g, o] = await Promise.all([codexList(refresh), googleList(refresh), openrouter(refresh)])
      const errors: ModelCatalog['errors'] = {}
      if (c.error) errors.codex = c.error
      if (g.error) errors.google = g.error
      if (o.error) errors.openrouter = o.error
      return { claude: claudeModels('claude'), codex: c.models, google: g.models, openrouter: o.models, errors }
    }
  }
}
