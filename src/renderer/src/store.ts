import { useSyncExternalStore } from 'react'
import { defaultSettings, type Settings } from '../../shared/settings'
import type { Project, RecipeRun, Task } from '../../shared/types'

// Estado global de la interfaz: un store externo chico, sin dependencias.

export type View = 'active' | 'review' | 'history' | 'recipes' | 'bots' | 'skills' | 'settings'

export interface ToastAction {
  label: string
  run: () => void
}

export interface Toast {
  id: number
  kind: 'info' | 'error' | 'success'
  text: string
  detail?: string
  actions?: ToastAction[]
}

export interface AppState {
  ready: boolean
  settings: Settings
  projects: Project[]
  tasks: Record<string, Task>
  projectId: string | null
  view: View
  settingsTab: 'general' | 'accounts' | 'models' | 'recipes' | 'budget' | 'advanced'
  /** Receta elegida desde la pantalla Recetas para la próxima tarea. */
  composerRecipe: string | null
  /** Estado de la receta de cada tarea (lo mantiene RecipeProgress). */
  recipeRuns: Record<string, RecipeRun['status']>
  selectedTaskId: string | null
  detailMode: 'conversation' | 'review'
  secrets: { openrouter: boolean; anthropic: boolean; canPersist: boolean }
  stale: Record<string, boolean>
  toasts: Toast[]
  paletteOpen: boolean
  strayWorktrees: string[]
  shellEnvOk: boolean | null
  settingsRecovered: boolean
  composerFocus: number
  dataDir: string
  version: string
}

let state: AppState = {
  ready: false,
  settings: defaultSettings(),
  projects: [],
  tasks: {},
  projectId: null,
  view: 'active',
  settingsTab: 'general',
  selectedTaskId: null,
  composerRecipe: null,
  recipeRuns: {},
  detailMode: 'conversation',
  secrets: { openrouter: false, anthropic: false, canPersist: true },
  stale: {},
  toasts: [],
  paletteOpen: false,
  strayWorktrees: [],
  shellEnvOk: null,
  settingsRecovered: false,
  composerFocus: 0,
  dataDir: '',
  version: ''
}

const listeners = new Set<() => void>()

export function getState(): AppState {
  return state
}

export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)): void {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }
  for (const l of listeners) l()
}

export function useStore<T>(select: (s: AppState) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => select(state)
  )
}

export function upsertTask(t: Task): void {
  setState((s) => ({ tasks: { ...s.tasks, [t.id]: t } }))
}

let toastId = 0
export function toast(t: Omit<Toast, 'id'>, ms = 6000): void {
  const id = ++toastId
  setState((s) => ({ toasts: [...s.toasts.slice(-3), { ...t, id }] }))
  if (ms > 0 && !t.actions?.length) setTimeout(() => dismissToast(id), ms)
}

export function dismissToast(id: number): void {
  setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) }))
}

export function openTask(taskId: string, mode: AppState['detailMode'] = 'conversation'): void {
  const t = state.tasks[taskId]
  setState({ selectedTaskId: taskId, detailMode: mode, ...(t ? { projectId: t.projectId } : {}), ...(state.view === 'settings' || state.view === 'recipes' || state.view === 'bots' || state.view === 'skills' ? { view: 'active' } : {}) })
}
