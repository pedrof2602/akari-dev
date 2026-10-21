import es from '../shared/locales/es.json'
import en from '../shared/locales/en.json'

// Textos del proceso principal (diálogos nativos, notificaciones) desde los mismos archivos que la interfaz.
type Dict = Record<string, unknown>

export function resolveLang(setting: 'system' | 'es' | 'en', systemLocale: string): 'es' | 'en' {
  if (setting !== 'system') return setting
  return systemLocale.toLowerCase().startsWith('es') ? 'es' : 'en'
}

export function t(lang: 'es' | 'en', key: string, vars: Record<string, string | number> = {}): string {
  const dict = (lang === 'es' ? es : en) as Dict
  const get = (k: string) => k.split('.').reduce<unknown>((o, p) => (o && typeof o === 'object' ? (o as Dict)[p] : undefined), dict)
  const plural = typeof vars.count === 'number' ? get(`${key}_${vars.count === 1 ? 'one' : 'other'}`) : undefined
  const val = plural ?? get(key)
  const text = typeof val === 'string' ? val : key
  return text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars[k] ?? ''))
}
