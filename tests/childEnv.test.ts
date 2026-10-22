import { describe, expect, it } from 'vitest'
import { buildChildEnv, describeEnv } from '../src/main/childEnv'

const base = Object.freeze({
  PATH: '/usr/bin',
  HOME: '/home/u',
  LANG: 'es_AR.UTF-8',
  ANTHROPIC_API_KEY: 'sk-ant-heredada',
  ANTHROPIC_BASE_URL: 'https://otra',
  OPENAI_API_KEY: 'sk-openai-heredada',
  CLAUDE_CONFIG_DIR: '/otra/cuenta',
  CLAUDE_CODE_OAUTH_TOKEN: 'oauth',
  ELECTRON_RUN_AS_NODE: '1',
  NODE_OPTIONS: '--inspect',
  XDG_RUNTIME_DIR: '/run/user/1000',
  RANDOM_VAR: 'x'
})
const OR_KEY = 'sk-or-v1-secreta-de-prueba'

describe('buildChildEnv', () => {
  it('Claude con suscripción: sin ninguna ANTHROPIC_* ni OPENAI_* ni config dir heredado', () => {
    const env = buildChildEnv({ id: 'claude', session: { AKARI_HOOK_TOKEN: 't' } }, { openrouterKey: OR_KEY }, base)
    expect(Object.keys(env).filter((k) => k.startsWith('ANTHROPIC_') || k.startsWith('OPENAI_'))).toEqual([])
    expect(env.CLAUDE_CONFIG_DIR).toBeUndefined()
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined()
    expect(Object.values(env)).not.toContain(OR_KEY)
    expect(env.AKARI_HOOK_TOKEN).toBe('t')
  })

  it('Claude con suscripción: las eliminaciones ganan aunque la lista blanca o la sesión las traigan', () => {
    const env = buildChildEnv({ id: 'claude', extraAllow: ['ANTHROPIC_API_KEY'], session: { OPENAI_API_KEY: 'x' } }, {}, base)
    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(env.OPENAI_API_KEY).toBeUndefined()
  })

  it('OpenRouter: base URL, token, ANTHROPIC_API_KEY vacía y el modelo elegido en todos los slots', () => {
    const env = buildChildEnv(
      { id: 'openrouter', configDir: '/data/profiles/economico', model: 'm/s' },
      { openrouterKey: OR_KEY },
      base
    )
    expect(env.ANTHROPIC_BASE_URL).toBe('https://openrouter.ai/api')
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe(OR_KEY)
    expect(env.ANTHROPIC_API_KEY).toBe('')
    expect('ANTHROPIC_API_KEY' in env).toBe(true)
    expect(env.CLAUDE_CONFIG_DIR).toBe('/data/profiles/economico')
    for (const k of ['ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL'])
      expect(env[k]).toBe('m/s')
    expect(Object.keys(env).some((k) => k.startsWith('OPENAI_'))).toBe(false)
  })

  it('Codex: sin OPENAI_API_KEY ni ANTHROPIC_*', () => {
    const env = buildChildEnv({ id: 'codex' }, { openrouterKey: OR_KEY }, base)
    expect(env.OPENAI_API_KEY).toBeUndefined()
    expect(Object.keys(env).some((k) => k.startsWith('ANTHROPIC_'))).toBe(false)
  })

  it('Anthropic API: key propia, sin token ni base URL', () => {
    const env = buildChildEnv({ id: 'anthropic', configDir: '/d/api' }, { anthropicKey: 'sk-ant-propia' }, base)
    expect(env.ANTHROPIC_API_KEY).toBe('sk-ant-propia')
    expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined()
    expect(env.ANTHROPIC_BASE_URL).toBeUndefined()
  })

  it('lista blanca: descarta variables de Electron y desconocidas; fija TERM y UTF-8', () => {
    const env = buildChildEnv({ id: 'claude' }, {}, base)
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(env.NODE_OPTIONS).toBeUndefined()
    expect(env.RANDOM_VAR).toBeUndefined()
    expect(env.XDG_RUNTIME_DIR).toBe('/run/user/1000')
    expect(env.TERM).toBe('xterm-256color')
    expect(env.LANG).toBe('es_AR.UTF-8')
    expect(buildChildEnv({ id: 'claude' }, {}, { LANG: 'C' }).LANG).toBe('en_US.UTF-8')
  })

  it('process.env nunca se muta', () => {
    const before = JSON.stringify(process.env)
    buildChildEnv({ id: 'openrouter' }, { openrouterKey: OR_KEY }, process.env as Record<string, string>)
    buildChildEnv({ id: 'claude' }, {}, process.env as Record<string, string>)
    expect(JSON.stringify(process.env)).toBe(before)
  })

  it('ningún secreto en la vista para logs', () => {
    const env = buildChildEnv({ id: 'openrouter' }, { openrouterKey: OR_KEY }, base)
    const text = describeEnv(env, [OR_KEY])
    expect(text).not.toContain(OR_KEY)
    expect(text).toContain('ANTHROPIC_AUTH_TOKEN=••••')
  })
})

describe('buildChildEnv: Google (agy)', () => {
  it('sin keys ni credenciales de Google/Gemini/Anthropic/OpenAI aunque se permitan desde Ajustes', () => {
    const b = { ...base, GEMINI_API_KEY: 'g', GOOGLE_API_KEY: 'g', GOOGLE_APPLICATION_CREDENTIALS: '/c.json' }
    const env = buildChildEnv({ id: 'google', session: { AKARI_TASK_ID: 't' }, extraAllow: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'] }, { openrouterKey: OR_KEY }, b)
    expect(Object.keys(env).filter((k) => /^(ANTHROPIC_|OPENAI_|GEMINI_|GOOGLE_)/.test(k))).toEqual([])
    expect(env.HOME).toBe('/home/u')
    expect(env.AKARI_TASK_ID).toBe('t')
    expect(Object.values(env)).not.toContain(OR_KEY)
  })
})
