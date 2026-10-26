import { homedir } from 'node:os'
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
import { HookServer, shellQuote, writeAgyHooks, writeSessionSettings } from './hooks'
import type { AppPaths } from './paths'
import type { SecretStore } from './secrets'
import { TaskError, type Launcher } from './tasks'
import { whichAll } from './tools'
import { claudeUserConfigFile, claudeUserDir, linkUserSkills, writeMcpConfig, writeSkillsPlugin } from './profiles'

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
// Cada bot tiene su perfil: así sus habilidades no pisan las de otra tarea que corre a la vez.
const profileDir = (paths: AppPaths, provider: 'openrouter' | 'anthropic', botId?: string) => join(paths.profiles, `${provider === 'openrouter' ? 'economico' : 'api'}${botId ? `-bot-${botId}` : ''}`)

export function modeInput(
  provider: Provider,
  d: Pick<LauncherDeps, 'paths' | 'settings' | 'theme'>,
  session?: Record<string, string>,
  model?: string | null,
  botId?: string
): ModeEnvInput {
  const s = d.settings()
  const input: ModeEnvInput = { id: provider, session, theme: d.theme(), extraAllow: s.extraEnvAllow }
  if (provider === 'openrouter' || provider === 'anthropic') input.configDir = profileDir(d.paths, provider, botId)
  if (provider === 'openrouter') input.model = model ?? undefined
  if (input.configDir) mkdirSync(input.configDir, { recursive: true })
  return input
}

export function createLauncher(d: LauncherDeps): Launcher & { envFor(provider: Provider): Promise<Record<string, string>> } {
  const versions = new Map<string, string>()

  async function envFor(provider: Provider, session?: Record<string, string>, model?: string | null, botId?: string) {
    const base = await d.baseEnv()
    return buildChildEnv(modeInput(provider, d, session, model, botId), { openrouterKey: d.secrets.get('openrouter'), anthropicKey: d.secrets.get('anthropic') }, base)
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
      // Un bot manda sobre lo que pida un procedimiento: su nivel de autonomía es el techo (también el sandbox de Codex).
      const policy = task.botSnapshot ? agentPolicy(task.botSnapshot, task.provider, d.paths.memory) : undefined
      const spec: LaunchSpec = { taskId: task.id, provider: task.provider, model: task.model, effort: task.effort, addDirs: task.provider === 'codex' ? [] : [shots], images: opts.images, cwd: task.worktreePath, env: {}, binary, sessionId: task.sessionId, resumeId, prompt, sandbox: policy?.sandbox ?? opts.sandbox, policy }
      // El nivel de autonomía de un bot es su techo: el ajuste global no lo levanta.
      if (task.provider === 'google' && !policy && d.settings().googleSkipPermissions) spec.skipPermissions = true
      // Las habilidades del bot (solo las suyas) van como plugin: su sesión de Claude no carga settings ni `<perfil>/skills`.
      const skills = task.botSnapshot?.skills ?? []
      if (skills.length && task.provider !== 'codex' && task.provider !== 'google') spec.pluginDir = writeSkillsPlugin(join(d.paths.profiles, `skills-bot-${task.botSnapshot!.botId}`), join(claudeUserDir(base), 'skills'), skills)
      if (task.provider === 'claude') {
        await d.hooks.ensureAlive()
        const token = d.hooks.register(task.id)
        spec.env = await envFor('claude', { AKARI_HOOK_SOCKET: d.hooks.socketPath, AKARI_HOOK_TOKEN: token, AKARI_TASK_ID: task.id })
        // Conectores del bot: solo esos servidores MCP, en un archivo que vive lo que dura la sesión.
        const mcp = task.botSnapshot?.connectors.length ? writeMcpConfig(d.paths.sessions, task.sessionId, claudeUserConfigFile(base), task.botSnapshot.connectors) : null
        if (mcp) spec.mcpConfig = mcp
        const cmd = `ELECTRON_RUN_AS_NODE=1 ${shellQuote(process.execPath)} ${shellQuote(d.hookScript)}`
        spec.settingsFile = writeSessionSettings(d.paths.sessions, task.sessionId, cmd)
        const session = createQualitySession(spec, {
          ...cb,
          signal(s) {
            if (s.type === 'exit') {
              d.hooks.revoke(token)
              if (mcp) rmSync(mcp, { force: true })
            }
            cb.signal(s)
          }
        })
        return session
      }
      const snap = task.botSnapshot
      spec.env = await envFor(task.provider, { AKARI_TASK_ID: task.id }, task.model, snap?.botId)
      if (task.provider === 'codex') return createCodexSession(spec, cb)
      if (task.provider === 'google') {
        await d.hooks.ensureAlive()
        const token = d.hooks.register(task.id)
        spec.env = { ...spec.env, AKARI_HOOK_SOCKET: d.hooks.socketPath, AKARI_HOOK_TOKEN: token }
        writeAgyHooks(join(homedir(), '.gemini', 'config', 'hooks.json'), `ELECTRON_RUN_AS_NODE=1 ${shellQuote(process.execPath)} ${shellQuote(d.hookScript)}`)
        return createGoogleSession(spec, {
          ...cb,
          signal(s) {
            if (s.type === 'exit') d.hooks.revoke(token)
            cb.signal(s)
          }
        })
      }
      // Perfil por API: ve tus habilidades (enlaces) y, si lo activaste, tus MCP; nunca tu sesión de la suscripción.
      // Un bot ve solo las habilidades y los conectores que se le asignaron.
      linkUserSkills(profileDir(d.paths, task.provider, snap?.botId), join(claudeUserDir(base), 'skills'), snap?.skills)
      const mcp = snap
        ? writeMcpConfig(d.paths.sessions, task.sessionId, claudeUserConfigFile(base), snap.connectors)
        : d.settings().shareMcpWithApi
          ? writeMcpConfig(d.paths.sessions, task.sessionId, claudeUserConfigFile(base))
          : null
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
