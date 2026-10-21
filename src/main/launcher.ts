import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import type { Settings } from '../shared/settings'
import type { Task } from '../shared/types'
import { createCodexSession } from './agents/codex'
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

// Arma el lanzamiento de cada modo: binario, args y entorno (lanzamiento-de-agentes.md FR-020..FR-024).

export interface LauncherDeps {
  paths: AppPaths
  baseEnv: () => Promise<Record<string, string>>
  settings: () => Settings
  secrets: SecretStore
  hooks: HookServer
  hookScript: string
  theme: () => 'light' | 'dark'
}

export function modeInput(mode: Task['mode'], d: Pick<LauncherDeps, 'paths' | 'settings' | 'theme'>, session?: Record<string, string>): ModeEnvInput {
  const s = d.settings()
  const input: ModeEnvInput = { id: mode, session, theme: d.theme(), extraAllow: s.extraEnvAllow }
  if (mode === 'economic') {
    input.configDir = join(d.paths.profiles, 'economico')
    input.models = s.economicModels
  }
  if (mode === 'api') input.configDir = join(d.paths.profiles, 'api')
  if (input.configDir) mkdirSync(input.configDir, { recursive: true })
  return input
}

export function createLauncher(d: LauncherDeps): Launcher & { envFor(mode: Task['mode']): Promise<Record<string, string>> } {
  const versions = new Map<string, string>()

  async function envFor(mode: Task['mode'], session?: Record<string, string>) {
    const base = await d.baseEnv()
    return buildChildEnv(modeInput(mode, d, session), { openrouterKey: d.secrets.get('openrouter'), anthropicKey: d.secrets.get('anthropic') }, base)
  }

  return {
    envFor: (mode) => envFor(mode),
    async scriptEnv(extra) {
      return { ...(await envFor('quality')), ...extra }
    },
    async launch(task, prompt, resumeId, cb: AgentCallbacks, opts): Promise<AgentSession> {
      const bin = task.mode === 'second' ? 'codex' : 'claude'
      const base = await d.baseEnv()
      const binary = whichAll(bin, base.PATH)[0]
      if (!binary) throw new TaskError('binary_missing', bin)
      // Prohibido `claude -p` con la suscripción (REGLA DURA 2): solo perfiles con key de API.
      if (task.mode === 'economic' && !d.secrets.has('openrouter')) throw new TaskError('no_openrouter_key')
      if (task.mode === 'api' && !d.secrets.has('anthropic')) throw new TaskError('no_anthropic_key')

      if (!versions.has(binary)) {
        const v = await run(binary, ['--version'], { env: base, timeoutMs: 10_000 })
        versions.set(binary, v.stdout.trim().split('\n')[0] ?? '')
      }

      cb.signal({ type: 'version', version: versions.get(binary) ?? '' })
      const spec: LaunchSpec = { taskId: task.id, mode: task.mode, cwd: task.worktreePath, env: {}, binary, sessionId: task.sessionId, resumeId, prompt, sandbox: opts.sandbox }
      if (task.mode === 'quality') {
        await d.hooks.ensureAlive()
        const token = d.hooks.register(task.id)
        spec.env = await envFor('quality', { AKARI_HOOK_SOCKET: d.hooks.socketPath, AKARI_HOOK_TOKEN: token, AKARI_TASK_ID: task.id })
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
      spec.env = await envFor(task.mode, { AKARI_TASK_ID: task.id })
      return task.mode === 'second' ? createCodexSession(spec, cb) : createStreamJsonSession(spec, cb)
    }
  }
}
