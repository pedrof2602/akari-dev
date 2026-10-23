import type { BotSnapshot } from './bots'

// Tipos compartidos entre el proceso principal y la interfaz.

/** Quién corre la tarea. Claude, Codex y Google (Antigravity) usan tu cuenta; OpenRouter y Anthropic se facturan por uso con tu key. */
export type Provider = 'claude' | 'codex' | 'google' | 'openrouter' | 'anthropic'

/** Proveedores que corren en una terminal con tu suscripción: siempre con tu aprobación y sin rutinas desatendidas. */
export const runsInTerminal = (p: Provider) => p === 'claude' || p === 'google'

/** Modelo elegido para una tarea. model null = el predeterminado del agente; effort null = el del modelo. */
export interface ModelChoice {
  provider: Provider
  model: string | null
  effort: string | null
}

export interface ModelOption {
  provider: Provider
  /** null = predeterminado del agente. */
  id: string | null
  name: string
  efforts: string[]
  defaultEffort: string | null
  /** US$ por millón de tokens (solo OpenRouter). */
  price?: { input: number; output: number }
  tier?: 'premium' | 'mid' | 'cheap'
}

export interface ModelCatalog {
  claude: ModelOption[]
  codex: ModelOption[]
  google: ModelOption[]
  openrouter: ModelOption[]
  /** Por qué falta una lista: 'offline' muestra la última guardada. */
  errors: Partial<Record<'codex' | 'google' | 'openrouter', string>>
}

export type TaskStatus =
  | 'preparing'
  | 'prep_failed'
  | 'working'
  | 'needs_approval'
  | 'waiting'
  | 'ready'
  /** Un disparador la dejó lista pero no lanzó nada (Claude/Google nunca corren solos): la abrís vos. */
  | 'prepared'
  | 'no_quota'
  | 'interrupted'
  | 'failed'
  | 'integrating'
  | 'closing'
  | 'merged'
  | 'pr_open'
  | 'discarded'

export const FINAL_STATUSES: readonly TaskStatus[] = ['merged', 'pr_open', 'discarded']
export const ATTENTION_STATUSES: readonly TaskStatus[] = ['needs_approval', 'ready', 'prepared', 'failed', 'no_quota', 'prep_failed']

export type GuideLevel = 'guided' | 'standard' | 'expert'
export type Risk = 'safe' | 'review' | 'danger'

export interface Project {
  id: string
  path: string
  name: string
  defaultBranch: string | null
  /** 'folder' = carpeta sin git: solo bots, trabajan sobre una copia. */
  kind: 'git' | 'folder'
  createdAt: number
}

export interface TaskError {
  code: string
  detail?: string
}

export interface PendingApproval {
  requestId: string
  tool: string
  action: string
  risk: Risk
  explanationKey?: string
}

export interface Task {
  id: string
  projectId: string
  title: string
  goal: string
  provider: Provider
  model: string | null
  effort: string | null
  status: TaskStatus
  branch: string
  worktreePath: string
  baseRef: string
  baseCommit: string
  sessionId: string
  agentSessionId: string | null
  agentVersion: string | null
  procedureId: string | null
  procedureStep: number | null
  issueNumber: number | null
  issueUrl: string | null
  summary: string | null
  prUrl: string | null
  mergeCommit: string | null
  error: TaskError | null
  pendingApproval: PendingApproval | null
  approximate: boolean
  costUsd: number
  /** Bot al que se asignó la tarea, y lo que recibió al crearse. */
  botId: string | null
  botSnapshot: BotSnapshot | null
  /** 'trigger' = la arrancó un disparador (cuenta como desatendida). */
  origin: 'manual' | 'trigger'
  /** 'copy' = copia de una carpeta sin git (se aplica a la carpeta real al aceptar). */
  workdirKind: 'worktree' | 'copy'
  /** Flujo de trabajo al que pertenece; `flowStage` null = la tarea del flujo (dueña del worktree y de la revisión). */
  flowRunId: string | null
  flowStage: number | null
  createdAt: number
  updatedAt: number
}

export type ToolAction = 'read' | 'edit' | 'command' | 'search' | 'web' | 'todo' | 'other'
export type ToolState = 'running' | 'ok' | 'failed' | 'denied' | 'pending'

export interface ChatEntry {
  id: string
  kind: 'user' | 'assistant' | 'tool' | 'system' | 'error' | 'thinking'
  text: string
  tool?: { action: ToolAction; name: string; target: string; state: ToolState; output?: string }
  ts: number
}

export type FileChangeKind = 'added' | 'modified' | 'deleted' | 'renamed'

export interface FileChange {
  path: string
  oldPath?: string
  kind: FileChangeKind
  additions: number
  deletions: number
  binary: boolean
}

export interface FileDiff extends FileChange {
  patch: string
  category: 'source' | 'test' | 'docs' | 'config' | 'lock'
  collapsedByDefault: boolean
}

export interface DiffStats {
  files: number
  additions: number
  deletions: number
  added: number
  deleted: number
  topDirs: string[]
}

export interface ReviewData {
  taskId: string
  files: FileDiff[]
  summary: { bullets: string[]; source: 'model' | 'stats'; stats: DiffStats }
  /** 'copy': carpeta sin git, "Aplicar" en lugar de integrar. */
  kind: 'worktree' | 'copy'
  /** Última respuesta del bot (su informe); null si la tarea no es de un bot. */
  report: string | null
  canPr: boolean
  prBlockedReason: string | null
  currentBranch: string | null
  baseBranch: string
  commands: { merge: string; pr: string }
}

export interface ToolCheck {
  id: 'claude' | 'codex' | 'agy' | 'git' | 'gh' | 'editor'
  found: boolean
  path: string | null
  version: string | null
  loggedIn: boolean | null
  installHint: string
  others: string[]
}

/** Comandos de Spec Kit que puede usar un paso (VERIFICADO: docs/research/verified.md). */
export const SPECKIT_COMMANDS = ['specify', 'plan', 'tasks', 'implement', 'converge', 'bug-assess', 'bug-fix', 'bug-test'] as const
export type SpecKitCommand = (typeof SPECKIT_COMMANDS)[number]

/** Lo que un bot sabe hacer: una lista ordenada de pasos de ese bot. Spec: docs/specs/procedimientos.md. */
export interface Procedure {
  id: string
  botId: string
  name: string
  steps: ProcedureStep[]
  /** Procedimiento de fábrica del que salió (para que los flujos de fábrica lo encuentren). */
  key?: string
}

export interface ProcedureStep {
  id: string
  name: string
  /** null = el modo sugerido del bot o, si no tiene, el de tareas nuevas. */
  model: ModelChoice | null
  prompt: string
  /** Al terminar espera "Aprobar y continuar". */
  pause: boolean
  /** Paso de plan o requisitos: pausa en Guiado y Estándar. */
  plan?: boolean
  /** Si el proyecto tiene Spec Kit, el paso usa este comando. */
  speckit?: SpecKitCommand
}

/** Un procedimiento en curso sobre una tarea. Guarda una copia de los pasos: editarlo no cambia los que ya corren. */
export interface ProcedureRun {
  id: string
  procedureId: string
  name: string
  step: number
  status: 'running' | 'approval' | 'done' | 'stopped'
  steps: ProcedureStep[]
  results: string[]
}

/** Cuándo corre una rutina. `days`: 0 = domingo … 6 = sábado (como `Date.getDay`). */
export type RoutineTrigger =
  | { kind: 'at'; days: number[]; at: string }
  | { kind: 'every'; hours: number }
  | { kind: 'after'; procedureId: string }
  /** Sondeo con `gh`: issue con etiqueta, PR abierto o PR actualizado. */
  | { kind: 'github'; event: 'issue_label' | 'pr_opened' | 'pr_updated'; label?: string }

/** Un procedimiento programado: corre solo, en un proyecto, con la app abierta. */
export interface Routine {
  id: string
  /** Bot del que es disparador; null = rutina sin migrar. */
  botId: string | null
  procedureId: string
  projectId: string
  goal: string
  trigger: RoutineTrigger
  enabled: boolean
  lastRunAt: number | null
  /** Código del último intento que no pudo arrancar (null si salió bien). */
  lastError: string | null
}

export interface SkillInfo {
  name: string
  description: string
  /** "dueño/repo" o "local" si la instalaste a mano. */
  origin: string
  /** URL de GitHub para instalarla (catálogo). */
  source: string | null
  category?: string
  stars?: number
  installed: boolean
  enabled: boolean
  /** Instalada por la app: solo esas se pueden desactivar o desinstalar desde acá. */
  managed: boolean
  /** Creada desde la app: solo esas se pueden editar. */
  mine: boolean
}

export interface SkillCatalog {
  items: SkillInfo[]
  /** true si el catálogo no respondió y se muestra el índice local. */
  fallback: boolean
}

export interface SkillFinding {
  severity: 'warn' | 'danger'
  key: string
  file: string
  line: string
  lineNo: number
}

export interface SkillPreview {
  id: string
  name: string
  description: string
  skillMd: string
  files: { path: string; size: number; script: boolean }[]
  findings: SkillFinding[]
  origin: string
  source: string
  revision: string | null
  /** 'managed': se actualiza; 'unmanaged': ya hay una carpeta con ese nombre que la app no instaló. */
  exists: 'managed' | 'unmanaged' | null
  /** Comando de dependencias (pip/npm) que el repo pide; solo corre si el usuario lo acepta al instalar. */
  setup: string | null
  /** Falta pipx/uv o npm para ese paso: `command` es lo que correría el botón de instalarlo (null si no hay cómo). */
  setupMissing: { tool: 'pipx' | 'npm'; command: string | null } | null
  /** El repo tiene varias habilidades: elegir una carpeta y pedir otra vista previa. */
  candidates: string[] | null
}

/** Habilidad o comando que se invoca escribiendo `/nombre` al principio del mensaje. */
export interface SlashCommand {
  name: string
  description: string
  argumentHint: string | null
  scope: 'project' | 'user'
}

/** Vista previa de todas las habilidades de un repo. */
export interface SkillBundle {
  id: string
  origin: string
  source: string
  revision: string | null
  items: (Omit<SkillPreview, 'id' | 'origin' | 'source' | 'revision' | 'candidates'> & { folder: string; error: string | null })[]
  /** El repo tiene más de 50: se muestran las primeras. */
  truncated: boolean
}

export interface IssueSummary {
  number: number
  title: string
  url: string
  labels: string[]
}

/** Una ventana de cupo de una suscripción (por ejemplo, 5 horas o 7 días). */
export interface LimitWindow {
  usedPercent: number
  windowMinutes: number | null
  /** ms desde epoch. */
  resetsAt: number | null
}

export interface SubscriptionUsage {
  windows: LimitWindow[]
  plan: string | null
  /** Cuándo se leyó (ms). */
  at: number
}

export interface ApiSpend {
  monthUsd: number
  dayUsd: number | null
  keyLimitUsd: number | null
  keyRemainingUsd: number | null
  /** 'openrouter': lo informa OpenRouter; 'local': lo registró la app. */
  source: 'openrouter' | 'local'
}

/** Cupo o gasto del proveedor con el que trabajás. Suscripciones: ventanas de cupo; por API: gasto. */
export interface ProviderUsage {
  provider: Provider
  subscription?: SubscriptionUsage | null
  spend?: ApiSpend | null
  error?: string
}

export interface BudgetStatus {
  monthUsd: number
  budgetUsd: number
  /** El tope se superó este mes y aceptaste seguir. */
  overridden: boolean
}
