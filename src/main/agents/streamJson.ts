import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import type { ChatEntry, ToolAction } from '../../shared/types'
import { terminateTree } from '../procTree'
import { classifyTool } from '../risk'
import type { AgentCallbacks, AgentSession, LaunchSpec, PermissionDecision } from './types'

// Modos Económico y API: `claude -p` con stream-json SOLO con perfiles facturados por API (REGLA DURA 2).
// Protocolo de control por stdin/stdout para responder permisos desde la app (estado-del-agente.md FR-006).

export function streamJsonArgs(spec: LaunchSpec): string[] {
  const args = [
    '-p',
    '--verbose',
    '--output-format', 'stream-json',
    '--input-format', 'stream-json',
    '--include-partial-messages',
    '--permission-prompts', 'host'
  ]
  if (spec.resumeId) args.push('--resume', spec.resumeId)
  else args.push('--session-id', spec.sessionId)
  return args
}

export function toolAction(name: string): ToolAction {
  if (['Read', 'NotebookRead', 'LS'].includes(name)) return 'read'
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(name)) return 'edit'
  if (name === 'Bash') return 'command'
  if (['Grep', 'Glob'].includes(name)) return 'search'
  if (['WebFetch', 'WebSearch'].includes(name)) return 'web'
  if (name === 'TodoWrite') return 'todo'
  return 'other'
}

export function toolTarget(name: string, input: Record<string, unknown>): string {
  return String(input.file_path ?? input.notebook_path ?? input.command ?? input.pattern ?? input.url ?? input.query ?? input.description ?? name)
}

type Json = Record<string, unknown>

/** Traduce mensajes de stream-json a entradas de chat y señales. Separado del proceso para poder testearlo. */
export class StreamJsonParser {
  private tools = new Map<string, ChatEntry>()
  private live = new Map<string, ChatEntry>()
  private currentMsg = ''
  pending = new Map<string, { tool: string; input: Json }>()

  constructor(
    private readonly cwd: string,
    private readonly cb: AgentCallbacks,
    private readonly autoAllow: (tool: string, action: string) => boolean,
    private readonly reply: (requestId: string, decision: PermissionDecision) => void
  ) {}

  handle(msg: Json): void {
    const now = Date.now()
    switch (msg.type) {
      case 'system':
        if (msg.subtype === 'init' && typeof msg.session_id === 'string') this.cb.signal({ type: 'session', agentSessionId: msg.session_id })
        break
      case 'stream_event': {
        const ev = (msg.event ?? {}) as Json
        if (ev.type === 'message_start') this.currentMsg = String(((ev.message ?? {}) as Json).id ?? randomUUID())
        if (ev.type === 'content_block_delta') {
          const delta = (ev.delta ?? {}) as Json
          if (delta.type === 'text_delta') {
            const id = `${this.currentMsg}-${String(ev.index ?? 0)}`
            const e = this.live.get(id) ?? { id, kind: 'assistant', text: '', ts: now }
            e.text += String(delta.text ?? '')
            this.live.set(id, e)
            this.cb.entry({ ...e })
          }
        }
        this.cb.signal({ type: 'working' })
        break
      }
      case 'assistant': {
        const m = (msg.message ?? {}) as Json
        const content = Array.isArray(m.content) ? (m.content as Json[]) : []
        content.forEach((block, i) => {
          const id = `${String(m.id ?? randomUUID())}-${i}`
          if (block.type === 'text' && String(block.text ?? '').trim()) {
            this.live.delete(id)
            this.cb.entry({ id, kind: 'assistant', text: String(block.text), ts: now })
          } else if (block.type === 'thinking' && String(block.thinking ?? '').trim()) {
            this.cb.entry({ id, kind: 'thinking', text: String(block.thinking), ts: now })
          } else if (block.type === 'tool_use') {
            const name = String(block.name ?? '')
            const input = (block.input ?? {}) as Json
            const e: ChatEntry = {
              id: String(block.id ?? id),
              kind: 'tool',
              text: '',
              tool: { action: toolAction(name), name, target: toolTarget(name, input), state: 'running' },
              ts: now
            }
            this.tools.set(e.id, e)
            this.cb.entry(e)
          }
        })
        this.cb.signal({ type: 'working' })
        break
      }
      case 'user': {
        const m = (msg.message ?? {}) as Json
        const content = Array.isArray(m.content) ? (m.content as Json[]) : []
        for (const block of content) {
          if (block.type !== 'tool_result') continue
          const e = this.tools.get(String(block.tool_use_id))
          if (!e?.tool) continue
          const out = Array.isArray(block.content)
            ? (block.content as Json[]).map((c) => String(c.text ?? '')).join('\n')
            : String(block.content ?? '')
          e.tool = { ...e.tool, state: block.is_error ? (/denied|rechaz/i.test(out) ? 'denied' : 'failed') : 'ok', output: out.slice(0, 4000) }
          this.cb.entry({ ...e })
        }
        break
      }
      case 'control_request': {
        const req = (msg.request ?? {}) as Json
        const requestId = String(msg.request_id ?? '')
        if (req.subtype !== 'can_use_tool') {
          // Pedidos que la app no maneja: se responde con error para no colgar al agente.
          this.reply(requestId, 'deny')
          break
        }
        const tool = String(req.tool_name ?? '')
        const input = (req.input ?? {}) as Json
        const r = classifyTool(tool, input, this.cwd)
        this.pending.set(requestId, { tool, input })
        if (this.autoAllow(tool, r.action)) {
          this.reply(requestId, 'allow')
          break
        }
        const toolEntry = typeof req.tool_use_id === 'string' ? this.tools.get(req.tool_use_id) : undefined
        if (toolEntry?.tool) {
          toolEntry.tool = { ...toolEntry.tool, state: 'pending' }
          this.cb.entry({ ...toolEntry })
        }
        this.cb.signal({
          type: 'needs_approval',
          approval: { requestId, tool, action: r.action, risk: r.risk, explanationKey: r.key ?? undefined }
        })
        break
      }
      case 'control_cancel_request':
        this.pending.delete(String(msg.request_id ?? ''))
        this.cb.signal({ type: 'approval_cleared' })
        break
      case 'result': {
        if (typeof msg.total_cost_usd === 'number') {
          const u = (msg.usage ?? {}) as Json
          const tokens = Number(u.input_tokens ?? 0) + Number(u.output_tokens ?? 0)
          this.cb.signal({ type: 'cost', usd: msg.total_cost_usd, tokens: tokens || null })
        }
        if (msg.is_error || (typeof msg.subtype === 'string' && msg.subtype.startsWith('error'))) {
          const text = String(msg.result ?? msg.subtype ?? '')
          const code = /401|unauthori|invalid.*key|authentication/i.test(text) ? 'auth_key' : /402|credit|insufficient/i.test(text) ? 'no_credits' : 'agent_error'
          this.cb.entry({ id: randomUUID(), kind: 'error', text, ts: now })
          this.cb.signal({ type: 'failed', code, detail: text.slice(0, 2000) })
        } else this.cb.signal({ type: 'turn_done' })
        break
      }
    }
  }
}

export function createStreamJsonSession(spec: LaunchSpec, callbacks: AgentCallbacks): AgentSession {
  const child = spawn(spec.binary, streamJsonArgs(spec), { cwd: spec.cwd, env: spec.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true })
  let last = Date.now()
  let stopping = false
  const always = new Set<string>()
  const stderrTail: string[] = []

  const send = (obj: unknown) => {
    if (child.stdin.writable) child.stdin.write(JSON.stringify(obj) + '\n')
  }
  const reply = (requestId: string, decision: PermissionDecision) => {
    const p = parser.pending.get(requestId)
    parser.pending.delete(requestId)
    const response =
      decision === 'deny'
        ? { behavior: 'deny', message: 'La persona rechazó esta acción desde Akari Dev.' }
        : { behavior: 'allow', updatedInput: p?.input ?? {} }
    send({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } })
  }
  const parser = new StreamJsonParser(spec.cwd, callbacks, (tool, action) => always.has(`${tool}\0${action}`) || always.has(tool), reply)

  createInterface({ input: child.stdout }).on('line', (line) => {
    last = Date.now()
    if (!line.trim()) return
    try {
      parser.handle(JSON.parse(line) as Json)
    } catch {
      /* línea que no es JSON: se ignora */
    }
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (d: string) => {
    stderrTail.push(d)
    if (stderrTail.length > 30) stderrTail.shift()
  })
  child.on('error', (e) => callbacks.signal({ type: 'failed', code: 'spawn', detail: e.message }))
  child.on('exit', (code, signal) => {
    if (!stopping && code !== 0) callbacks.entry({ id: randomUUID(), kind: 'error', text: stderrTail.join('').slice(-3000), ts: Date.now() })
    callbacks.signal({ type: 'exit', code: stopping ? 0 : code, signal })
  })

  send({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'initialize' } })
  const sendUser = (text: string) => {
    callbacks.entry({ id: randomUUID(), kind: 'user', text, ts: Date.now() })
    send({ type: 'user', message: { role: 'user', content: text } })
    callbacks.signal({ type: 'working' })
  }
  if (spec.prompt) sendUser(spec.prompt)

  return {
    kind: 'chat',
    pid: child.pid ?? null,
    send: sendUser,
    respond(requestId, decision) {
      const p = parser.pending.get(requestId)
      if (decision === 'allow_always' && p) {
        const r = classifyTool(p.tool, p.input, spec.cwd)
        always.add(p.tool === 'Bash' ? `${p.tool}\0${r.action}` : p.tool)
      }
      reply(requestId, decision === 'deny' ? 'deny' : 'allow')
      callbacks.signal({ type: 'approval_cleared' })
    },
    write() {},
    resize() {},
    buffer: () => '',
    lastActivity: () => last,
    async stop() {
      stopping = true
      child.stdin.end()
      if (child.pid) await terminateTree(child.pid)
    }
  }
}
