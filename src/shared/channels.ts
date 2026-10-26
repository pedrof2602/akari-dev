// Nombres de eventos del principal. Separado de ipc.ts para que el preload no cargue zod.
export const EVENT_CHANNELS = [
  'task:changed',
  'task:entry',
  'task:changes',
  'task:stale',
  'term:data',
  'term:exit',
  'nav:openTask',
  'app:sound',
  'app:envReady',
  'procedure:changed',
  'flow:changed',
  'routines:changed',
  'bots:changed',
  'bots:paused',
  'routines:missed',
  'learnings:changed',
  'memory:changed',
  'usage:changed',
  'app:budget',
  'window:state'
] as const

/** Forma de un canal invocable. Que exista y qué acepta lo decide el principal (zod). */
export const INVOKE_NAME = /^[a-z]+(:[a-zA-Z]+)?$/
