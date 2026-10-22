import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createModelCatalog, parseAgyModels, parseCodexCatalog, parseOpenRouter, tierOf } from '../src/main/models'
import { invokeSchemas } from '../src/shared/ipc'

const or = {
  data: [
    { id: 'anthropic/claude-fable-5.1', name: 'Claude Fable 5.1', pricing: { prompt: '0.00001', completion: '0.00005' }, reasoning: { supported_efforts: ['max', 'low', 'high'], default_effort: 'high' } },
    { id: 'anthropic/claude-fable-5.1:batch', name: 'batch', pricing: { prompt: '0.000005', completion: '0.000025' } },
    { id: 'openai/gpt-5.6-terra', name: 'GPT-5.6 Terra', pricing: { prompt: '0.000001', completion: '0.000006' } },
    { id: 'z-ai/glm-5.3-flash', name: 'GLM 5.3 Flash', pricing: { prompt: '0.00000015', completion: '0.0000005' } }
  ]
}

describe('catálogo de modelos', () => {
  it('OpenRouter: saltea :batch, agrupa por precio de salida y ordena los esfuerzos', () => {
    const m = parseOpenRouter(or)
    expect(m.map((x) => [x.id, x.tier])).toEqual([
      ['anthropic/claude-fable-5.1', 'premium'],
      ['openai/gpt-5.6-terra', 'mid'],
      ['z-ai/glm-5.3-flash', 'cheap']
    ])
    expect(m[0]).toMatchObject({ efforts: ['low', 'high', 'max'], defaultEffort: 'high', price: { input: 10, output: 50 } })
    expect(m[1]!.efforts).toEqual([])
    expect([tierOf(14.99), tierOf(2), tierOf(1.99)]).toEqual(['mid', 'mid', 'cheap'])
  })

  it('Codex: solo modelos visibles, por prioridad, más el predeterminado', () => {
    const m = parseCodexCatalog({
      models: [
        { slug: 'b', display_name: 'B', visibility: 'list', priority: 5, supported_reasoning_levels: [{ effort: 'high' }, { effort: 'low' }] },
        { slug: 'hidden', visibility: 'hide', priority: 1 },
        { slug: 'a', display_name: 'A', visibility: 'list', priority: 2, default_reasoning_level: 'medium' }
      ]
    })
    expect(m.map((x) => x.id)).toEqual([null, 'a', 'b'])
    expect(m[2]!.efforts).toEqual(['low', 'high'])
  })

  it('agy models: una línea "id<TAB>nombre" por modelo; sin modelos = sin sesión', () => {
    const out = 'Fetching available models...\ngemini-3.8-flash-high\tGemini 3.8 Flash (High)\nclaude-sonnet-4-6\tClaude Sonnet 4.6 (Thinking)\n'
    expect(parseAgyModels(out).map((m) => [m.provider, m.id, m.name])).toEqual([
      ['google', null, ''],
      ['google', 'gemini-3.8-flash-high', 'Gemini 3.8 Flash (High)'],
      ['google', 'claude-sonnet-4-6', 'Claude Sonnet 4.6 (Thinking)']
    ])
    expect(parseAgyModels('Fetching available models...\n')).toEqual([])
  })

  it('sin key de OpenRouter no hace ninguna petición', async () => {
    let calls = 0
    const cat = createModelCatalog({
      cacheFile: join(mkdtempSync(join(tmpdir(), 'akari-models-')), 'c.json'),
      hasOpenRouterKey: () => false,
      codexEnv: async () => ({}),
      codexBin: async () => null,
      googleEnv: async () => ({}),
      googleBin: async () => null,
      fetchImpl: (async () => {
        calls++
        return new Response('{}')
      }) as typeof fetch
    })
    const r = await cat.list()
    expect(calls).toBe(0)
    expect(r.errors).toEqual({ openrouter: 'no_key', codex: 'not_installed', google: 'not_installed' })
    expect(r.claude.map((x) => x.id)).toEqual([null, 'fable', 'opus', 'sonnet', 'haiku'])
  })

  it('sin red usa la última lista guardada', async () => {
    const cacheFile = join(mkdtempSync(join(tmpdir(), 'akari-models-')), 'c.json')
    const deps = { cacheFile, hasOpenRouterKey: () => true, codexEnv: async () => ({}), codexBin: async () => null, googleEnv: async () => ({}), googleBin: async () => null }
    await createModelCatalog({ ...deps, fetchImpl: (async () => new Response(JSON.stringify(or))) as typeof fetch }).list()
    const offline = createModelCatalog({ ...deps, fetchImpl: (async () => { throw new Error('net') }) as typeof fetch })
    const r = await offline.list(true)
    expect(r.errors.openrouter).toBe('offline')
    expect(r.openrouter).toHaveLength(3)
  })

  it('agy sin sesión sigue avisando en cada consulta y toma la lista apenas inicies sesión', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'akari-models-'))
    const bin = join(dir, 'agy')
    const write = (out: string) => writeFileSync(bin, `#!/bin/sh\nprintf '${out}'\n`, { mode: 0o755 })
    write('Fetching available models...\\n')
    const cat = createModelCatalog({ cacheFile: join(dir, 'c.json'), hasOpenRouterKey: () => false, codexEnv: async () => ({}), codexBin: async () => null, googleEnv: async () => ({}), googleBin: async () => bin })
    expect((await cat.list()).errors.google).toBe('not_logged_in')
    expect((await cat.list()).errors.google).toBe('not_logged_in')
    write('gemini-3.8-flash-high\\tGemini 3.8 Flash (High)\\n')
    const r = await cat.list()
    expect(r.errors.google).toBeUndefined()
    expect(r.google.map((m) => m.id)).toEqual([null, 'gemini-3.8-flash-high'])
  })

  it('el IPC rechaza un modelo o esfuerzo que se pueda leer como flag', () => {
    const ok = { taskId: 't', model: { provider: 'claude', model: 'opus', effort: 'high' } }
    expect(invokeSchemas['task:switchModel'].safeParse(ok).success).toBe(true)
    expect(invokeSchemas['task:switchModel'].safeParse({ ...ok, model: { ...ok.model, model: '--dangerously-skip-permissions' } }).success).toBe(false)
    expect(invokeSchemas['task:switchModel'].safeParse({ ...ok, model: { ...ok.model, effort: '-x' } }).success).toBe(false)
  })
})

describe('migración v2 de la base', () => {
  it('convierte el modo de las tareas viejas en proveedor + modelo', async () => {
    const { default: Database } = await import('better-sqlite3')
    const { MIGRATIONS, Store } = await import('../src/main/db')
    const file = join(mkdtempSync(join(tmpdir(), 'akari-db-')), 'a.db')
    const old = new Database(file)
    old.exec(MIGRATIONS[0]!)
    old.pragma('user_version = 1')
    old.exec("INSERT INTO projects VALUES ('p', '/r', 'r', 'main', NULL, 0)")
    const cols = "(id, project_id, title, goal, mode, status, branch, worktree_path, base_ref, base_commit, session_id, created_at, updated_at)"
    old.exec(`INSERT INTO tasks ${cols} VALUES ('a', 'p', 't', 'g', 'economic', 'ready', 'b', '/w', 'main', 'c', 's', 0, 0)`)
    old.exec(`INSERT INTO tasks ${cols} VALUES ('b', 'p', 't', 'g', 'quality', 'ready', 'b2', '/w2', 'main', 'c', 's2', 0, 0)`)
    old.close()
    const store = new Store(file)
    expect(store.getTask('a')).toMatchObject({ provider: 'openrouter', model: 'minimax/minimax-m3', effort: null })
    expect(store.getTask('b')).toMatchObject({ provider: 'claude', model: null })
    store.close()
  })
})
