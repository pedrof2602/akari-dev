import * as pty from 'node-pty'
import { terminateTree } from '../procTree'
import { classifyTool } from '../risk'
import { RingBuffer } from './ringBuffer'
import { modelArgs, type AgentCallbacks, type AgentSession, type LaunchSpec } from './types'

// Modo Calidad: `claude` oficial en un pty, interactivo y visible (REGLAS DURAS 1 y 2).
// Estado por hooks oficiales pasados con --settings (estado-del-agente.md FR-004). Los permisos se aprueban en la TUI.

const PASTE_LIMIT = 100 * 1024

export function qualityArgs(spec: LaunchSpec): string[] {
  const args = ['--settings', spec.settingsFile ?? '', ...modelArgs(spec), ...(spec.policy?.args ?? []), ...(spec.mcpConfig ? ['--mcp-config', spec.mcpConfig] : []), ...(spec.pluginDir ? ['--plugin-dir', spec.pluginDir] : [])]
  if (spec.resumeId) args.push('--resume', spec.resumeId)
  else args.push('--session-id', spec.sessionId)
  // `--` antes del texto: un mensaje que empiece con "-" nunca se lee como opción.
  if (spec.prompt && Buffer.byteLength(spec.prompt) <= PASTE_LIMIT) args.push('--', spec.prompt)
  return args
}

export function createQualitySession(spec: LaunchSpec, cb: AgentCallbacks): AgentSession {
  const proc = pty.spawn(spec.binary, qualityArgs(spec), {
    name: 'xterm-256color',
    cols: 100,
    rows: 30,
    cwd: spec.cwd,
    env: spec.env
  })
  const buf = new RingBuffer()
  let last = Date.now()
  let stopping = false
  let pendingPaste = Buffer.byteLength(spec.prompt) > PASTE_LIMIT ? spec.prompt : null

  proc.onData((d) => {
    last = Date.now()
    buf.push(d)
    cb.data?.(d)
    if (pendingPaste) {
      // Prompt enorme: se pega en la TUI apenas arranca (bracketed paste) y se envía.
      const text = pendingPaste
      pendingPaste = null
      setTimeout(() => proc.write(`\x1b[200~${text}\x1b[201~\r`), 800)
    }
  })
  proc.onExit(({ exitCode, signal }) => {
    cb.signal({ type: 'exit', code: stopping ? 0 : exitCode, signal: signal ? String(signal) : null })
  })

  return {
    kind: 'terminal',
    pid: proc.pid,
    send(text) {
      proc.write(`\x1b[200~${text}\x1b[201~\r`)
    },
    respond() {
      /* En Calidad se aprueba dentro de la TUI. */
    },
    write(data) {
      proc.write(data)
    },
    resize(cols, rows) {
      if (cols > 0 && rows > 0) proc.resize(cols, rows)
    },
    buffer: () => buf.toString(),
    lastActivity: () => last,
    async stop() {
      stopping = true
      await terminateTree(proc.pid)
    },
    onHook(event, payload) {
      last = Date.now()
      switch (event) {
        case 'SessionStart':
          if (typeof payload.session_id === 'string') cb.signal({ type: 'session', agentSessionId: payload.session_id })
          break
        case 'UserPromptSubmit':
        case 'PostToolUse':
        case 'PostToolUseFailure':
          cb.signal({ type: 'working' })
          break
        case 'PermissionRequest': {
          const tool = String(payload.tool_name ?? '')
          const input = (payload.tool_input ?? {}) as Record<string, unknown>
          const r = classifyTool(tool, input, spec.cwd)
          cb.signal({
            type: 'needs_approval',
            approval: { requestId: `hook-${Date.now()}`, tool, action: r.action, risk: r.risk, explanationKey: r.key ?? undefined }
          })
          break
        }
        case 'Notification':
          if (payload.notification_type === 'permission_prompt') {
            cb.signal({
              type: 'needs_approval',
              approval: { requestId: `hook-${Date.now()}`, tool: '', action: String(payload.message ?? ''), risk: 'review' }
            })
          } else if (payload.notification_type === 'idle_prompt') cb.signal({ type: 'idle' })
          break
        case 'Stop':
          // La respuesta final, limpia (sin el dibujo de la terminal): la usan los procedimientos como resultado del paso.
          if (typeof payload.last_assistant_message === 'string' && payload.last_assistant_message.trim())
            cb.entry({ id: `stop-${Date.now()}`, kind: 'assistant', text: payload.last_assistant_message, ts: Date.now() })
          cb.signal({ type: 'turn_done' })
          break
        case 'StopFailure': {
          const err = String(payload.error ?? 'unknown')
          if (err === 'rate_limit') cb.signal({ type: 'no_quota' })
          else cb.signal({ type: 'failed', code: err, detail: String(payload.error_details ?? payload.last_assistant_message ?? '') })
          break
        }
        // SubagentStart/Stop y SessionEnd no cambian el estado: la salida del pty decide (FR-009).
      }
    }
  }
}
