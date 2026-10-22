import * as pty from 'node-pty'
import { terminateTree } from '../procTree'
import { classifyTool } from '../risk'
import { RingBuffer, stripAnsi } from './ringBuffer'
import type { AgentCallbacks, AgentSession, LaunchSpec } from './types'

// Google (Antigravity): `agy` oficial en un pty, interactivo y visible, con tu cuenta de Google. El inicio de sesión,
// la confianza en la carpeta y las aprobaciones se hacen dentro de su terminal. `agy` no tiene hooks por sesión:
// el estado sale de la actividad de la terminal (lanzamiento-de-agentes.md FR-020).

/** Sin hooks: sin salida durante este tiempo después de un mensaje = el turno terminó (o espera una respuesta tuya). */
export const QUIET_MS = 5000
/** Lo que agy dibuja al pedir aprobación (changelog de agy); se busca solo en la salida posterior a un PreToolUse. */
const APPROVAL_PROMPT = /Run this command\?|Allow (access to this URL|calling this tool)\?|Always allow/i
const QUOTA_ERROR = /quota|rate.?limit|exhausted|429/i
const ARG_LIMIT = 100 * 1024

export function googleArgs(spec: LaunchSpec): string[] {
  const args = [
    ...(spec.model ? ['--model', spec.model] : []),
    ...(spec.effort ? ['--effort', spec.effort] : []),
    ...(spec.policy?.args ?? []),
    ...(spec.skipPermissions ? ['--dangerously-skip-permissions'] : []),
    ...(spec.addDirs ?? []).flatMap((d) => ['--add-dir', d])
  ]
  // Con el id de conversación que informó un hook se retoma esa; si no, `--continue` retoma la última de esta carpeta
  // (cada tarea tiene su worktree, así que es la suya). Sin id propio, `resumeId` llega igual a `sessionId`.
  if (spec.resumeId) args.push(...(spec.resumeId === spec.sessionId ? ['--continue'] : ['--conversation', spec.resumeId]))
  // Forma `--opción=valor`: un mensaje que empiece con "-" nunca se lee como otra opción.
  // shortcut: un prompt de más de 100 KB no entra como argumento; se pega apenas arranca si hace falta, hoy se omite.
  if (spec.prompt && Buffer.byteLength(spec.prompt) <= ARG_LIMIT) args.push(`--prompt-interactive=${spec.prompt}`)
  return args
}

export function createGoogleSession(spec: LaunchSpec, cb: AgentCallbacks, quietMs = QUIET_MS): AgentSession {
  const proc = pty.spawn(spec.binary, googleArgs(spec), { name: 'xterm-256color', cols: 100, rows: 30, cwd: spec.cwd, env: spec.env })
  const buf = new RingBuffer()
  let last = Date.now()
  let stopping = false
  // Armada = hay un mensaje en curso; la salida de arranque (logo, confianza en la carpeta) no cuenta como trabajo.
  let armed = !!spec.prompt
  let quiet: NodeJS.Timeout | null = null
  // Con hooks, el fin del turno lo marca `Stop`: el silencio de la terminal ya no decide nada.
  let hooked = false
  let conversationId: string | null = null
  // Herramienta a la espera de su PostToolUse y lo que agy dibujó desde entonces: ahí aparece el pedido de aprobación.
  let pending: { tool: string; args: Record<string, unknown>; seen: string; asked: boolean } | null = null
  let watch: NodeJS.Timeout | null = null

  const unwatch = () => {
    pending = null
    if (watch) clearInterval(watch)
    watch = null
  }
  const checkApproval = () => {
    if (!pending || pending.asked || !APPROVAL_PROMPT.test(stripAnsi(pending.seen))) return
    pending.asked = true
    // agy nombra `run_command` a lo que Claude llama Bash; el resto de nombres pasa tal cual.
    const a = pending.args
    const bash = pending.tool === 'run_command'
    const r = classifyTool(bash ? 'Bash' : pending.tool, { ...a, command: a.CommandLine, file_path: a.TargetFile ?? a.AbsolutePath, url: a.Url }, spec.cwd)
    cb.signal({ type: 'needs_approval', approval: { requestId: `hook-${Date.now()}`, tool: pending.tool, action: r.action, risk: r.risk, explanationKey: r.key ?? undefined } })
  }

  const arm = () => {
    armed = true
    cb.signal({ type: 'working' })
    if (hooked) return
    if (quiet) clearTimeout(quiet)
    quiet = setTimeout(() => {
      armed = false
      cb.signal({ type: 'turn_done' })
    }, quietMs)
  }
  if (armed) arm()

  proc.onData((d) => {
    last = Date.now()
    buf.push(d)
    cb.data?.(d)
    if (pending) pending.seen = (pending.seen + d).slice(-8000)
    if (armed && !hooked) arm()
  })
  proc.onExit(({ exitCode, signal }) => {
    if (quiet) clearTimeout(quiet)
    unwatch()
    cb.signal({ type: 'exit', code: stopping ? 0 : exitCode, signal: signal ? String(signal) : null })
  })

  return {
    kind: 'terminal',
    pid: proc.pid,
    send(text) {
      proc.write(`\x1b[200~${text}\x1b[201~\r`)
      arm()
    },
    respond() {
      /* Se aprueba dentro de la terminal de agy. */
    },
    write(data) {
      proc.write(data)
      // Enter en la terminal = mensaje nuevo (o respuesta a una aprobación): vuelve a "Trabajando".
      if (/[\r\n]/.test(data)) arm()
    },
    resize(cols, rows) {
      if (cols > 0 && rows > 0) proc.resize(cols, rows)
    },
    buffer: () => buf.toString(),
    lastActivity: () => last,
    async stop() {
      stopping = true
      if (quiet) clearTimeout(quiet)
      unwatch()
      await terminateTree(proc.pid)
    },
    onHook(event, payload) {
      last = Date.now()
      hooked = true
      if (quiet) clearTimeout(quiet)
      if (typeof payload.conversationId === 'string' && payload.conversationId !== conversationId) {
        conversationId = payload.conversationId
        cb.signal({ type: 'session', agentSessionId: conversationId })
      }
      switch (event) {
        case 'PreInvocation':
        case 'PostToolUse':
          unwatch()
          armed = true
          cb.signal({ type: 'working' })
          break
        case 'PreToolUse': {
          const call = (payload.toolCall ?? {}) as { name?: unknown; args?: unknown }
          pending = { tool: String(call.name ?? ''), args: (call.args ?? {}) as Record<string, unknown>, seen: '', asked: false }
          if (!watch) watch = setInterval(checkApproval, 500)
          armed = true
          cb.signal({ type: 'working' })
          break
        }
        case 'Stop': {
          unwatch()
          // Otra cosa sigue corriendo (p. ej. un comando en segundo plano): el turno no terminó.
          if (payload.fullyIdle === false) break
          armed = false
          const err = typeof payload.error === 'string' ? payload.error : ''
          if (!err) cb.signal({ type: 'turn_done' })
          else if (QUOTA_ERROR.test(err)) cb.signal({ type: 'no_quota' })
          else cb.signal({ type: 'failed', code: 'agent_error', detail: err })
          break
        }
        // SessionStart solo informa la conversación.
      }
    }
  }
}
