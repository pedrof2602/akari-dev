import type { AgentPolicy } from '../../shared/bots'
import type { ChatEntry, PendingApproval, Provider } from '../../shared/types'

export type AgentSignal =
  | { type: 'session'; agentSessionId: string }
  | { type: 'version'; version: string }
  | { type: 'working' }
  | { type: 'needs_approval'; approval: PendingApproval }
  | { type: 'approval_cleared' }
  | { type: 'turn_done' }
  | { type: 'idle' }
  | { type: 'no_quota' }
  | { type: 'failed'; code: string; detail?: string }
  | { type: 'cost'; usd: number; tokens: number | null }
  | { type: 'exit'; code: number | null; signal: string | null }

export interface AgentCallbacks {
  signal(s: AgentSignal): void
  entry(e: ChatEntry): void
  /** Salida cruda del pty (solo sesiones de terminal). */
  data?(chunk: string): void
}

export type PermissionDecision = 'allow' | 'allow_always' | 'deny'

export interface AgentSession {
  readonly kind: 'terminal' | 'chat'
  readonly pid: number | null
  /** `images`: rutas de imágenes adjuntas (Codex las manda con -i; Claude las recibe en el texto). */
  send(text: string, images?: string[]): void
  respond(requestId: string, decision: PermissionDecision): void
  write(data: string): void
  resize(cols: number, rows: number): void
  /** Salida reciente para reconstruir la vista. */
  buffer(): string
  stop(): Promise<void>
  /** Último momento con actividad (salida o evento). */
  lastActivity(): number
  /** Eventos de hooks de Claude (solo la terminal con la suscripción). */
  onHook?(event: string, payload: Record<string, unknown>): void
}

export interface LaunchSpec {
  taskId: string
  provider: Provider
  model: string | null
  effort: string | null
  cwd: string
  env: Record<string, string>
  binary: string
  sessionId: string
  /** Id de sesión del agente para reanudar (Codex: thread id). */
  resumeId: string | null
  prompt: string
  settingsFile?: string
  /** `--mcp-config` para perfiles por API, si el usuario compartió sus MCP. */
  mcpConfig?: string
  /** Carpetas extra que Claude puede leer sin pedir permiso (las imágenes adjuntas de la tarea). */
  addDirs?: string[]
  /** Imágenes del primer mensaje (Codex). */
  images?: string[]
  sandbox?: 'read-only' | 'workspace-write'
  /** Plugin con las habilidades de un bot (`--plugin-dir`). */
  pluginDir?: string
  /** Google (agy): aprobar todo sin preguntar (`--dangerously-skip-permissions`). */
  skipPermissions?: boolean
  /** Permisos de un bot (su nivel de autonomía traducido a este agente). */
  policy?: AgentPolicy
}

export type AgentFactory = (spec: LaunchSpec, cb: AgentCallbacks) => AgentSession

/** Flags de modelo y esfuerzo de Claude Code (ambos validados en el IPC: no empiezan con "-"). */
export function modelArgs(spec: Pick<LaunchSpec, 'model' | 'effort' | 'addDirs'>): string[] {
  return [
    ...(spec.model ? ['--model', spec.model] : []),
    ...(spec.effort ? ['--effort', spec.effort] : []),
    ...(spec.addDirs?.length ? ['--add-dir', ...spec.addDirs] : [])
  ]
}
