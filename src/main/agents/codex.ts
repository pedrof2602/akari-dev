import { spawn, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import type { ChatEntry } from '../../shared/types'
import { terminateTree } from '../procTree'
import type { AgentCallbacks, AgentSession, LaunchSpec } from './types'
import { imagesNote } from '../attachments'

// Modo Segunda opinión: `codex exec --json` con el login de ChatGPT (sin OPENAI_API_KEY).
// Cada mensaje es un turno nuevo; los siguientes usan `exec resume <thread>` (lanzamiento-de-agentes.md FR-022).

export function codexArgs(spec: LaunchSpec, threadId: string | null, prompt: string, images: string[] = []): string[] {
  const args = ['exec', '--json', '-C', spec.cwd, '-s', spec.sandbox ?? 'read-only']
  if (spec.model) args.push('-m', spec.model)
  if (spec.effort) args.push('-c', `model_reasoning_effort="${spec.effort}"`)
  if (threadId) args.push('resume', threadId)
  // -i acepta varios archivos: `--` cierra las opciones para que el texto no se lea como otra imagen ni como flag.
  for (const img of images) args.push('-i', img)
  args.push('--', prompt)
  return args
}

type Json = Record<string, unknown>

export class CodexParser {
  constructor(private readonly cb: AgentCallbacks) {}

  handle(ev: Json): void {
    const now = Date.now()
    switch (ev.type) {
      case 'thread.started':
        if (typeof ev.thread_id === 'string') this.cb.signal({ type: 'session', agentSessionId: ev.thread_id })
        break
      case 'turn.started':
        this.cb.signal({ type: 'working' })
        break
      case 'item.started':
      case 'item.updated':
      case 'item.completed': {
        const item = (ev.item ?? {}) as Json
        const e = this.toEntry(item, ev.type === 'item.completed', now)
        if (e) this.cb.entry(e)
        this.cb.signal({ type: 'working' })
        break
      }
      case 'turn.completed': {
        const u = (ev.usage ?? {}) as Json
        const tokens = Number(u.input_tokens ?? 0) + Number(u.output_tokens ?? 0)
        if (tokens) this.cb.signal({ type: 'cost', usd: 0, tokens })
        this.cb.signal({ type: 'turn_done' })
        break
      }
      case 'turn.failed':
      case 'error': {
        const message = String(((ev.error ?? {}) as Json).message ?? ev.message ?? '')
        this.cb.entry({ id: randomUUID(), kind: 'error', text: message, ts: now })
        const code = /usage limit|rate limit|quota/i.test(message) ? 'no_quota' : /login|auth|401/i.test(message) ? 'not_logged_in' : 'agent_error'
        if (code === 'no_quota') this.cb.signal({ type: 'no_quota' })
        else this.cb.signal({ type: 'failed', code, detail: message })
        break
      }
    }
  }

  private toEntry(item: Json, done: boolean, ts: number): ChatEntry | null {
    const id = String(item.id ?? randomUUID())
    switch (item.type) {
      case 'agent_message':
        return { id, kind: 'assistant', text: String(item.text ?? ''), ts }
      case 'reasoning':
        return String(item.text ?? '').trim() ? { id, kind: 'thinking', text: String(item.text), ts } : null
      case 'command_execution': {
        const status = String(item.status ?? '')
        const state = status === 'failed' ? 'failed' : status === 'completed' || done ? 'ok' : 'running'
        return {
          id, kind: 'tool', text: '', ts,
          tool: { action: 'command', name: 'shell', target: String(item.command ?? ''), state, output: String(item.aggregated_output ?? '').slice(-4000) }
        }
      }
      case 'file_change': {
        const changes = Array.isArray(item.changes) ? (item.changes as Json[]) : []
        return {
          id, kind: 'tool', text: '', ts,
          tool: {
            action: 'edit', name: 'patch', target: changes.map((c) => String(c.path ?? '')).join(', '),
            state: item.status === 'failed' ? 'failed' : done ? 'ok' : 'running'
          }
        }
      }
      case 'mcp_tool_call':
        return {
          id, kind: 'tool', text: '', ts,
          tool: { action: 'other', name: `${String(item.server ?? '')}.${String(item.tool ?? '')}`, target: String(item.tool ?? ''), state: item.status === 'failed' ? 'failed' : done ? 'ok' : 'running' }
        }
      case 'web_search':
        return { id, kind: 'tool', text: '', ts, tool: { action: 'web', name: 'web_search', target: String(item.query ?? ''), state: done ? 'ok' : 'running' } }
      case 'todo_list': {
        const items = Array.isArray(item.items) ? (item.items as Json[]) : []
        return {
          id, kind: 'tool', text: '', ts,
          tool: { action: 'todo', name: 'todo', target: items.map((t) => `${t.completed ? '✓' : '○'} ${String(t.text ?? '')}`).join('\n'), state: 'ok' }
        }
      }
      case 'error':
        return { id, kind: 'error', text: String(item.message ?? ''), ts }
      default:
        return null
    }
  }
}

export function createCodexSession(spec: LaunchSpec, cb: AgentCallbacks): AgentSession {
  let threadId = spec.resumeId
  let child: ChildProcess | null = null
  let last = Date.now()
  let stopping = false
  const parser = new CodexParser({
    ...cb,
    signal(s) {
      if (s.type === 'session') threadId = s.agentSessionId
      cb.signal(s)
    }
  })

  const turn = (prompt: string, images: string[] = []) => {
    // En el chat se ven las imágenes adjuntas aunque a Codex le lleguen con -i.
    cb.entry({ id: randomUUID(), kind: 'user', text: prompt + imagesNote(images, 'es'), ts: Date.now() })
    cb.signal({ type: 'working' })
    const p = spawn(spec.binary, codexArgs(spec, threadId, prompt, images), { cwd: spec.cwd, env: spec.env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    child = p
    const errTail: string[] = []
    createInterface({ input: p.stdout! }).on('line', (line) => {
      last = Date.now()
      try {
        parser.handle(JSON.parse(line) as Json)
      } catch {
        /* línea no JSON */
      }
    })
    p.stderr!.setEncoding('utf8')
    p.stderr!.on('data', (d: string) => {
      errTail.push(d)
      if (errTail.length > 30) errTail.shift()
    })
    p.on('error', (e) => cb.signal({ type: 'failed', code: 'spawn', detail: e.message }))
    p.on('exit', (code, signal) => {
      if (child === p) child = null
      if (stopping) return cb.signal({ type: 'exit', code: 0, signal: null })
      if (code !== 0) {
        const tail = errTail.join('').slice(-3000)
        if (tail.trim()) cb.entry({ id: randomUUID(), kind: 'error', text: tail, ts: Date.now() })
        cb.signal({ type: 'failed', code: /not logged in|login/i.test(tail) ? 'not_logged_in' : 'agent_error', detail: tail })
      }
      void signal
    })
  }

  if (spec.prompt) turn(spec.prompt, spec.images)

  return {
    kind: 'chat',
    get pid() {
      return child?.pid ?? null
    },
    send: turn,
    respond() {
      /* `codex exec` no pide aprobaciones en vivo: el sandbox decide. */
    },
    write() {},
    resize() {},
    buffer: () => '',
    lastActivity: () => last,
    async stop() {
      stopping = true
      if (child?.pid) await terminateTree(child.pid)
      else cb.signal({ type: 'exit', code: 0, signal: null })
    }
  }
}
