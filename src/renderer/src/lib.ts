import i18n from './i18n'
import { ApiError, call } from './api'
import { getState, setState, toast } from './store'
import type { Settings } from '../../shared/settings'

/** Mensaje accionable para un error (PRINCIPIOS: errores que dicen qué pasó y qué hacer). */
export function errorText(e: unknown): { text: string; detail?: string; code: string } {
  const code = e instanceof ApiError ? e.code : 'unexpected'
  const detail = e instanceof ApiError ? e.detail : (e as Error)?.message
  const key = `errors.${code}`
  return { code, text: i18n.exists(key) ? i18n.t(key, { detail: detail ?? '' }) : i18n.t('errors.unexpected'), detail }
}

/** Ejecuta una acción y muestra el error como aviso con "Reintentar". */
export async function attempt<T>(fn: () => Promise<T>, opts: { retry?: boolean } = {}): Promise<T | undefined> {
  try {
    return await fn()
  } catch (e) {
    const err = errorText(e)
    toast({
      kind: 'error',
      text: err.text,
      detail: getState().settings.guide === 'expert' ? err.detail : undefined,
      actions: opts.retry === false ? undefined : [{ label: i18n.t('common.retry'), run: () => void attempt(fn, opts) }]
    })
    return undefined
  }
}

export async function updateSettings(patch: Partial<Settings>): Promise<void> {
  // Optimista: la interfaz cambia en el acto y el principal valida y persiste.
  setState((s) => ({ settings: { ...s.settings, ...patch } }))
  const saved = await attempt(() => call<Settings>('settings:update', patch))
  if (saved) setState({ settings: saved })
}

export function newId(): string {
  return crypto.randomUUID()
}
