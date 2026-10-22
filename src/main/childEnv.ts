import type { Provider } from '../shared/types'

// Spec: lanzamiento-de-agentes.md FR-010..FR-019. Función pura: sin IO, sin logs, sin tocar process.env.

export type Env = Readonly<Record<string, string>>

export interface ModeEnvInput {
  id: Provider
  /** CLAUDE_CONFIG_DIR propio (OpenRouter y Anthropic API). */
  configDir?: string
  /** CODEX_HOME solo si el perfil lo define. */
  codexHome?: string
  /** Modelo de OpenRouter: también para las tareas de fondo y los subagentes, así nada cae en otro modelo. */
  model?: string
  /** Variables de la sesión: canal del hook e id de tarea (no son secretos de usuario). */
  session?: Record<string, string>
  theme?: 'light' | 'dark'
  /** Nombres extra permitidos desde Ajustes avanzados. */
  extraAllow?: readonly string[]
}

export interface ModeSecrets {
  openrouterKey?: string
  anthropicKey?: string
}

const ALLOW = new Set([
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'TERM', 'TMPDIR', 'DISPLAY', 'WAYLAND_DISPLAY',
  'DBUS_SESSION_BUS_ADDRESS', 'SSH_AUTH_SOCK', 'GPG_AGENT_INFO', 'EDITOR', 'VISUAL', 'NVM_DIR', 'VOLTA_HOME',
  'PNPM_HOME', 'BUN_INSTALL', 'GOPATH', 'CARGO_HOME', 'RUSTUP_HOME', 'JAVA_HOME', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  'NODE_EXTRA_CA_CERTS', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy'
])
const ALLOW_PREFIX = ['LC_', 'XDG_']

const QUALITY_DROP = new Set([
  'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CONFIG_DIR'
])

const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD/i

function utf8Lang(base: Env): string {
  const isUtf8 = (v?: string) => !!v && /utf-?8/i.test(v)
  if (isUtf8(base.LC_ALL)) return base.LC_ALL!
  if (isUtf8(base.LANG)) return base.LANG!
  return 'en_US.UTF-8'
}

export function buildChildEnv(mode: ModeEnvInput, secrets: ModeSecrets, base: Env): Record<string, string> {
  const allowExtra = new Set(mode.extraAllow ?? [])
  const out: Record<string, string> = {}

  // 1) Base filtrada por lista blanca.
  for (const [k, v] of Object.entries(base)) {
    if (ALLOW.has(k) || allowExtra.has(k) || ALLOW_PREFIX.some((p) => k.startsWith(p))) out[k] = v
  }

  // 2) Fijos para terminales.
  out.TERM = 'xterm-256color'
  out.COLORTERM = 'truecolor'
  out.LANG = utf8Lang(base)
  out.COLORFGBG = mode.theme === 'dark' ? '15;0' : '0;15'

  // 3) Del modo y de la sesión.
  Object.assign(out, mode.session ?? {})
  switch (mode.id) {
    case 'openrouter':
      out.ANTHROPIC_BASE_URL = 'https://openrouter.ai/api'
      out.ANTHROPIC_AUTH_TOKEN = secrets.openrouterKey ?? ''
      out.ANTHROPIC_API_KEY = ''
      if (mode.configDir) out.CLAUDE_CONFIG_DIR = mode.configDir
      if (mode.model) {
        for (const k of ['ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL'])
          out[k] = mode.model
      }
      break
    case 'anthropic':
      out.ANTHROPIC_API_KEY = secrets.anthropicKey ?? ''
      if (mode.configDir) out.CLAUDE_CONFIG_DIR = mode.configDir
      break
    case 'codex':
      if (mode.codexHome) out.CODEX_HOME = mode.codexHome
      break
    case 'claude':
    case 'google':
      break
  }

  // 4) Eliminaciones obligatorias al final: ningún paso anterior puede reintroducirlas.
  for (const k of Object.keys(out)) {
    if (mode.id === 'claude' && (k.startsWith('ANTHROPIC_') || k.startsWith('OPENAI_') || QUALITY_DROP.has(k))) delete out[k]
    if (mode.id === 'openrouter' && k.startsWith('OPENAI_')) delete out[k]
    if (mode.id === 'codex' && (k.startsWith('OPENAI_') || k.startsWith('ANTHROPIC_'))) delete out[k]
    // Una key de Gemini o credenciales de Google heredadas harían que agy no use tu suscripción.
    if (mode.id === 'google' && /^(ANTHROPIC_|OPENAI_|GEMINI_|GOOGLE_)/.test(k)) delete out[k]
    if (mode.id === 'anthropic' && (k === 'ANTHROPIC_AUTH_TOKEN' || k === 'ANTHROPIC_BASE_URL' || k.startsWith('OPENAI_'))) delete out[k]
  }
  return out
}

/** Vista segura del entorno para diagnósticos (FR-019): claves visibles, valores secretos ocultos. */
export function describeEnv(env: Env, secretValues: readonly string[] = []): string {
  return Object.keys(env)
    .sort()
    .map((k) => {
      const v = env[k] ?? ''
      const hidden = SECRET_NAME.test(k) || secretValues.some((s) => s && v.includes(s))
      return `${k}=${hidden ? (v ? '••••' : '') : v}`
    })
    .join('\n')
}
