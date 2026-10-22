import { join } from 'node:path'
import { mkdirSync, rmSync } from 'node:fs'
import { agentPolicy } from '../shared/bots'
import type { Settings } from '../shared/settings'
import type { Provider } from '../shared/types'
import { createCodexSession } from './agents/codex'
import { createGoogleSession } from './agents/google'
import { createQualitySession } from './agents/quality'
import { createStreamJsonSession } from './agents/streamJson'
import type { AgentCallbacks, AgentSession, LaunchSpec } from './agents/types'
import { buildChildEnv, type ModeEnvInput } from './childEnv'
import { run } from './exec'
import { HookServer, shellQuote, writeSessionSettings } from './hooks'
import type { AppPaths } from './paths'
import type { SecretStore } from './secrets'
import { TaskError, type Launcher } from './tasks'
import { whichAll } from './tools'
import { claudeUserConfigFile, claudeUserDir, linkUserSkills, writeMcpConfig } from './profiles'

// Arma el lanzamiento de cada proveedor: binario, args y entorno (lanzamiento-de-agentes.md FR-020..FR-024).

export interface LauncherDeps {
  paths: AppPaths
  baseEnv: () => Promise<Record<string, string>>
  settings: () => Settings
  secrets: SecretStore
  hooks: HookServer
  hookScript: string
  theme: () => 'light' | 'dark'
  /** Carpeta de imágenes adjuntas de una tarea. */
  attachmentsDir: (taskId: string) => string
}

// Carpeta "economico": nombre de antes de los proveedores, se mantiene para no perder la config ya creada.
const profileDir = (paths: AppPaths, provider: 'openrouter' | 'anthropic') => join(paths.profiles, provider === 'openrouter' ? 'economico' : 'api')

export function modeInput(
  provider: Provider,
  d: Pick<LauncherDeps, 'paths' | 'settings' | 'theme'>,
  session?: Record<string, string>,
  model?: string | null
): ModeEnvInput {
  const s = d.settings()
  const input: ModeEnvInput = { id: provider, session, theme: d.theme(), extraAllow: s.extraEnvAllow }
  if (provider === 'openrouter' || provider === 'anthropic') input.configDir = profileDir(d.paths, provider)
  if (provider === 'openrouter') input.model = model ?? undefined
  if (input.configDir) mkdirSync(input.configDir, { recursive: true })
  return input
}

export function createLauncher(d: LauncherDeps): Launcher & { envFor(provider: Provider): Promise<Record<string, string>> } {
  const versions = new Map<string, string>()

  async function envFor(provider: Provider, session?: Record<string, string>, model?: string | null) {
    const base = await d.baseEnv()
    return buildChildEnv(modeInput(provider, d, session, model), { openrouterKey: d.secrets.get('openrouter'), anthropicKey: d.secrets.get('anthropic') }, base)
  }

  return {
    envFor: (provider) => envFor(provider),
    async scriptEnv(extra) {
      return { ...(await envFor('claude')), ...extra }
    },
    async launch(task, prompt, resumeId, cb: AgentCallbacks, opts): Promise<AgentSession> {
      const bin = task.provider === 'codex' ? 'codex' : task.provider === 'google' ? 'agy' : 'claude'
      const base = await d.baseEnv()
      const binary = whichAll(bin, base.PATH)[0]
      if (!binary) throw new TaskError('binary_missing', bin)
      // Prohibido `claude -p` con la suscripción (REGLA DURA 2): solo perfiles con key de API.
      if (task.provider === 'openrouter' && !d.secrets.has('openrouter')) throw new TaskError('no_openrouter_key')
      if (task.provider === 'openrouter' && !task.model) throw new TaskError('no_model')
      if (task.provider === 'anthropic' && !d.secrets.has('anthropic')) throw new TaskError('no_anthropic_key')

      if (!versions.has(binary)) {
        const v = await run(binary, ['--version'], { env: base, timeoutMs: 10_000 })
        versions.set(binary, v.stdout.trim().split('\n')[0] ?? '')
      }

      cb.signal({ type: 'version', version: versions.get(binary) ?? '' })
      const shots = d.attachmentsDir(task.id)
      mkdirSync(shots, { recursive: true })
      // Un bot manda sobre lo que pida una receta: su nivel de autonomía es el techo (también el sandbox de Codex).
      const policy = task.botSnapshot ? agentPolicy(task.botSnapshot, task.provider) : undefined
      const spec: LaunchSpec = { taskId: task.id, provider: task.provider, model: task.model, effort: task.effort, addDirs: task.provider === 'codex' ? [] : [shots], images: opts.images, cwd: task.worktreePath, env: {}, binary, sessionId: task.sessionId, resumeId, prompt, sandbox: policy?.sandbox ?? opts.sandbox, policy }
      if (task.provider === 'claude') {
        await d.hooks.ensureAlive()
        const token = d.hooks.register(task.id)
        spec.env = await envFor('claude', { AKARI_HOOK_SOCKET: d.hooks.socketPath, AKARI_HOOK_TOKEN: token, AKARI_TASK_ID: task.id })
        const cmd = `ELECTRON_RUN_AS_NODE=1 ${shellQuote(process.execPath)} ${shellQuote(d.hookScript)}`
        spec.settingsFile = writeSessionSettings(d.paths.sessions, task.sessionId, cmd)
        const session = createQualitySession(spec, {
          ...cb,
          signal(s) {
            if (s.type === 'exit') d.hooks.revoke(token)
            cb.signal(s)
          }
        })
        return session
      }
      spec.env = await envFor(task.provider, { AKARI_TASK_ID: task.id }, task.model)
      if (task.provider === 'codex') return createCodexSession(spec, cb)
      if (task.provider === 'google') return createGoogleSession(spec, cb)
      // Perfil por API: ve tus habilidades (enlaces) y, si lo activaste, tus MCP; nunca tu sesión de la suscripción.
      linkUserSkills(profileDir(d.paths, task.provider), join(claudeUserDir(base), 'skills'))
      const mcp = d.settings().shareMcpWithApi ? writeMcpConfig(d.paths.sessions, task.sessionId, claudeUserConfigFile(base)) : null
      if (!mcp) return createStreamJsonSession(spec, cb)
      spec.mcpConfig = mcp
      return createStreamJsonSession(spec, {
        ...cb,
        signal(s) {
          // El archivo puede tener keys de tus servidores MCP: vive solo mientras dura la sesión.
          if (s.type === 'exit') rmSync(mcp, { force: true })
          cb.signal(s)
        }
      })
    }
  }
}
