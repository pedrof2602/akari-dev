import type { GuideLevel } from './types'

// Flujos de trabajo: una cadena de etapas, cada una un bot + uno de sus procedimientos. Spec: docs/specs/flujos.md.

export const VERDICTS = ['listo', 'necesita_arreglos', 'bloqueado'] as const
export type Verdict = (typeof VERDICTS)[number]

export const STAGE_INPUTS = ['objetivo', 'resultado_anterior', 'diff'] as const
export type StageInput = (typeof STAGE_INPUTS)[number]

export interface FlowStage {
  id: string
  botId: string
  procedureId: string
  /** Qué recibe: lo que el procedimiento no nombra se le agrega al final como contexto. */
  inputs: StageInput[]
  /** Pausa puesta a mano después de esta etapa (vale en todos los niveles de guía). */
  pauseAfter: boolean
  /** Etapa anterior a la que vuelve con «necesita_arreglos»; null = no vuelve. */
  backTo: string | null
  /** Corre en solo lectura aunque su bot pueda escribir. */
  readOnly: boolean
}

export interface Flow {
  id: string
  name: string
  stages: FlowStage[]
  /** Tope de vueltas atrás por arista. */
  maxLoops: number
  /** Tope de gasto de todo el flujo (US$); null = sin tope propio. */
  capUsd: number | null
  /** Flujo de fábrica del que salió. */
  key?: string
  createdAt: number
  updatedAt: number
}

export const DEFAULT_MAX_LOOPS = 2

/** Lo que entrega una etapa. `files` sale de git; el resto, de la respuesta del bot (no confiable: solo se muestra). */
export interface StageResult {
  verdict: Verdict | null
  summary: string
  notes: string
  files: string[]
  /** Respuesta sin los bloques de resultado, aprendizaje ni memoria: es el {{resultado_anterior}} de la próxima etapa. */
  text: string
}

export type FlowStatus = 'pending' | 'running' | 'paused' | 'failed' | 'done' | 'cancelled'

export type PauseReason =
  /** Pausa de aprobación entre etapas (nivel de guía o manual). */
  | 'approval'
  /** La próxima etapa usa la suscripción de Claude o Google: la lanzás vos. */
  | 'needs_you'
  | 'bad_verdict'
  | 'loop_limit'
  | 'needs_fixes'
  | 'budget'
  /** Fallas (status 'failed'). */
  | 'error'
  | 'no_quota'
  | 'timeout'
  | 'blocked'

export interface StageAttempt {
  stage: number
  taskId: string
  startCommit: string
  /** Lo que recibió como {{resultado_anterior}} (para reintentarla igual). */
  input: string
  result: StageResult | null
  costUsd: number
  startedAt: number
  endedAt: number | null
}

/** Una etapa tal como se copió al lanzar (con los nombres, para mostrarla aunque después se borre el bot). */
export interface StageSnapshot extends FlowStage {
  botName: string
  botIcon: string
  procedureName: string
  /** El último paso de su procedimiento es de plan: en Guiado y Estándar pausa al terminar la etapa. */
  endsWithPlan: boolean
}

export interface FlowRun {
  id: string
  flowId: string
  name: string
  projectId: string
  goal: string
  /** Tarea del flujo: dueña de la rama, el worktree y la revisión. */
  taskId: string
  status: FlowStatus
  stage: number
  pause: { reason: PauseReason; detail?: string } | null
  stages: StageSnapshot[]
  attempts: StageAttempt[]
  loops: Record<string, number>
  /** Lo que recibe la próxima etapa como {{resultado_anterior}} (se puede editar en una pausa). */
  carry: string
  /** Se le pidió a la etapa que repita su bloque de resultado: la próxima respuesta lo trae. */
  awaitingVerdict: boolean
  guide: GuideLevel
  maxLoops: number
  capUsd: number | null
  createdAt: number
  updatedAt: number
}

/** Vista previa de un archivo de flujo de terceros: se muestra TODO antes de instalar. */
export interface FlowImportPreview {
  previewId: string
  source: string
  name: string
  maxLoops: number
  capUsd: number | null
  stages: { bot: number; procedure: string; inputs: StageInput[]; pauseAfter: boolean; backTo: number | null; readOnly: boolean }[]
  bots: import('./bots').ImportPreview[]
}
