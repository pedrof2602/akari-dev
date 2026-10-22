import * as pty from 'node-pty'
import { terminateTree } from '../procTree'
import { RingBuffer } from './ringBuffer'
import type { AgentCallbacks, AgentSession, LaunchSpec } from './types'

// Google (Antigravity): `agy` oficial en un pty, interactivo y visible, con tu cuenta de Google. El inicio de sesión,
// la confianza en la carpeta y las aprobaciones se hacen dentro de su terminal. `agy` no tiene hooks por sesión:
// el estado sale de la actividad de la terminal (lanzamiento-de-agentes.md FR-020).

/** Sin salida durante este tiempo después de un mensaje = el turno terminó (o espera una respuesta tuya). */
export const QUIET_MS = 5000
const ARG_LIMIT = 100 * 1024

export function googleArgs(spec: LaunchSpec): string[] {
  const args = [
    ...(spec.model ? ['--model', spec.model] : []),
    ...(spec.effort ? ['--effort', spec.effort] : []),
    ...(spec.policy?.args ?? []),
    ...(spec.skipPermissions ? ['--dangerously-skip-permissions'] : []),
    ...(spec.addDirs ?? []).flatMap((d) => ['--add-dir', d])
  ]
  // `--continue` retoma la última conversación de esta carpeta; cada tarea tiene su worktree, así que es la suya.
  if (spec.resumeId) args.push('--continue')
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

  const arm = () => {
    armed = true
    cb.signal({ type: 'working' })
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
    if (armed) arm()
  })
  proc.onExit(({ exitCode, signal }) => {
    if (quiet) clearTimeout(quiet)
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
      await terminateTree(proc.pid)
    }
  }
}
