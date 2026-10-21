import type { Task } from '../shared/types'

// Qué aviso dar cuando una tarea pide atención (estado-del-agente.md FR-011, plataforma-linux.md FR-040..042).

export interface NoticeContext {
  focused: boolean
  visibleTask: string | null
  sound: boolean
  notifications: boolean
}

/** Nada si ya estás mirando esa tarea con la ventana enfocada; si no, sonido y notificación según Ajustes. */
export function noticeFor(task: Pick<Task, 'id' | 'status'>, c: NoticeContext): { sound: boolean; notification: boolean; key: string } {
  const key = task.status === 'prep_failed' ? 'failed' : task.status
  if (c.focused && c.visibleTask === task.id) return { sound: false, notification: false, key }
  return { sound: c.sound, notification: c.notifications, key }
}
