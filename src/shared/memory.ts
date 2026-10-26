// Memoria dinámica de los bots (spec: docs/specs/memoria.md). Tres memorias en archivos que solo escribe Akari:
// la del proyecto (la leen todos sus bots), la de cada bot en ese proyecto y el perfil de la persona.

export type MemoryTarget = 'project' | 'bot' | 'user'

/** Topes en caracteres (como Hermes Agent: memorias chicas que entran siempre en el prompt). */
export const MEMORY_CAPS: Record<MemoryTarget, number> = { project: 2200, bot: 2200, user: 1375 }

export type MemoryOp =
  | { kind: 'add'; target: MemoryTarget; text: string }
  | { kind: 'replace'; target: MemoryTarget; oldText: string; newText: string }
  | { kind: 'remove'; target: MemoryTarget; oldText: string }

/** Por qué una operación no se aplicó (rechazada) o espera a la persona (pendiente). */
export type MemoryReason = 'invalid_target' | 'not_found' | 'ambiguous' | 'duplicate' | 'full' | 'write_failed' | 'unreadable' | 'flagged' | 'third_party' | 'unapproved' | 'external' | 'user'

export interface MemoryChange {
  id: number
  botId: string | null
  taskId: string | null
  projectId: string | null
  target: MemoryTarget | null
  /** null si el destino no era válido. */
  op: MemoryOp | null
  /** Texto del archivo antes y después de aplicarse (para deshacer). */
  beforeText: string | null
  afterText: string | null
  status: 'applied' | 'pending' | 'accepted' | 'dismissed' | 'undone' | 'stale' | 'rejected'
  reason: MemoryReason | null
  createdAt: number
}

/** Lo que se ve en Ajustes > Memoria para un proyecto. */
export interface MemoryView {
  project: string
  user: string
  /** El archivo existe pero no se pudo leer: no se deja guardar encima (spec D11). */
  projectUnreadable?: boolean
  userUnreadable?: boolean
  bots: { botId: string; name: string; text: string; unreadable?: boolean }[]
}
