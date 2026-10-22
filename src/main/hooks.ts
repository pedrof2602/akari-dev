import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { dirname, join } from 'node:path'

// Spec: estado-del-agente.md FR-001..FR-004. Canal de eventos local con token por sesión.

export interface HookMessage {
  event: string
  payload: Record<string, unknown>
}

type Handler = (taskId: string, msg: HookMessage) => void

const EVENTS = [
  'SessionStart', 'UserPromptSubmit', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest',
  'Notification', 'Stop', 'StopFailure', 'SessionEnd', 'SubagentStart', 'SubagentStop'
] as const

export class HookServer {
  private server: Server | null = null
  private tokens = new Map<string, string>()

  constructor(
    readonly socketPath: string,
    private readonly onMessage: Handler,
    private readonly onError: (e: Error) => void = () => undefined
  ) {}

  async start(): Promise<void> {
    mkdirSync(dirname(this.socketPath), { recursive: true, mode: 0o700 })
    if (existsSync(this.socketPath)) unlinkSync(this.socketPath)
    this.server = createServer((sock) => {
      let buf = ''
      sock.setEncoding('utf8')
      sock.on('data', (d: string) => {
        buf += d
        if (buf.length > 512 * 1024) sock.destroy()
      })
      sock.on('error', () => undefined)
      sock.on('end', () => {
        for (const line of buf.split('\n')) this.handleLine(line)
      })
    })
    this.server.on('error', (e) => this.onError(e))
    await new Promise<void>((res, rej) => {
      this.server!.once('error', rej)
      this.server!.listen(this.socketPath, () => res())
    })
    chmodSync(this.socketPath, 0o600)
  }

  /** Si el socket desapareció (limpieza de /run/user), lo recrea. */
  async ensureAlive(): Promise<boolean> {
    if (existsSync(this.socketPath)) return false
    await this.stop()
    await this.start()
    return true
  }

  handleLine(line: string): void {
    if (!line.trim()) return
    let msg: { token?: unknown; event?: unknown; payload?: unknown }
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    if (typeof msg.token !== 'string' || typeof msg.event !== 'string') return
    const taskId = this.tokens.get(msg.token)
    if (!taskId) return // token desconocido o de una sesión cerrada (SC-002)
    const payload = msg.payload && typeof msg.payload === 'object' ? (msg.payload as Record<string, unknown>) : {}
    this.onMessage(taskId, { event: msg.event, payload })
  }

  register(taskId: string): string {
    const token = randomBytes(32).toString('hex')
    this.tokens.set(token, taskId)
    return token
  }

  revoke(token: string): void {
    this.tokens.delete(token)
  }

  async stop(): Promise<void> {
    await new Promise<void>((res) => (this.server ? this.server.close(() => res()) : res()))
    this.server = null
    rmSync(this.socketPath, { force: true })
  }
}

/**
 * Archivo de settings de la sesión para `claude --settings` (FR-003): solo hooks, 0600, en el dir de datos.
 * `hookCommand` ya viene listo para el shell (ruta del runtime + script, entre comillas).
 */
export function writeSessionSettings(dir: string, sessionId: string, hookCommand: string): string {
  mkdirSync(dir, { recursive: true })
  const hooks: Record<string, unknown[]> = {}
  for (const ev of EVENTS) hooks[ev] = [{ hooks: [{ type: 'command', command: `${hookCommand} ${ev}`, timeout: 5 }] }]
  const file = join(dir, `${sessionId}.json`)
  // La barra de estado es la vía oficial por la que Claude Code informa el cupo de la suscripción (`rate_limits`).
  const statusLine = { type: 'command', command: `${hookCommand} StatusLine`, padding: 0 }
  writeFileSync(file, JSON.stringify({ hooks, statusLine }, null, 2), { mode: 0o600 })
  return file
}

/**
 * Hooks de agy en su archivo global (`~/.gemini/config/hooks.json`): agy no acepta un archivo por sesión.
 * El filtro por tarea lo hace el script: sin `AKARI_HOOK_SOCKET` solo responde y sale. Idempotente, y no pisa un archivo ajeno que no se pueda leer.
 */
export function writeAgyHooks(file: string, hookCommand: string): void {
  let cfg: Record<string, unknown> = {}
  const before = existsSync(file) ? readFileSync(file, 'utf8') : null
  if (before !== null) {
    try {
      cfg = JSON.parse(before) as Record<string, unknown>
    } catch {
      return
    }
  }
  const h = (ev: string) => ({ type: 'command', command: `${hookCommand} ${ev} agy`, timeout: 5 })
  const tool = (ev: string) => [{ matcher: '', hooks: [h(ev)] }]
  cfg['akari-dev'] = {
    SessionStart: [h('SessionStart')],
    PreInvocation: [h('PreInvocation')],
    PreToolUse: tool('PreToolUse'),
    PostToolUse: tool('PostToolUse'),
    Stop: [h('Stop')]
  }
  const after = JSON.stringify(cfg, null, 2)
  if (after === before) return
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, after)
}

export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`
}
