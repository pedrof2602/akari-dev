import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { call, on } from '../api'
import { setState, useStore } from '../store'
import type { LimitWindow, Provider, ProviderUsage } from '../../../shared/types'

// Cupo o gasto del proveedor con el que estás trabajando: Claude y ChatGPT muestran sus ventanas de cupo,
// OpenRouter y la API de Anthropic el gasto del mes contra tu tope.

const REFRESH: Record<Provider, number> = { claude: 0, codex: 2 * 60_000, google: 0, openrouter: 60_000, anthropic: 60_000 }

const FOOTER_PROVIDERS: Provider[] = ['codex', 'claude', 'openrouter']

export function useProviderUsage(provider: Provider): ProviderUsage | null {
  const [u, setU] = useState<ProviderUsage | null>(null)
  useEffect(() => {
    let live = true
    const load = () => void call<ProviderUsage>('usage:get', { provider }).then((r) => live && setU(r)).catch(() => undefined)
    load()
    const timer = REFRESH[provider] ? setInterval(load, REFRESH[provider]) : null
    const off = on<{ provider: Provider }>('usage:changed', (e) => e.provider === provider && load())
    return () => {
      live = false
      if (timer) clearInterval(timer)
      off()
    }
  }, [provider])
  return u
}

export function windowName(t: TFunction, w: LimitWindow): string {
  if (w.windowMinutes == null) return t('usage.window')
  if (w.windowMinutes >= 10080) return t('usage.week')
  if (w.windowMinutes >= 1440) return t('usage.days', { count: Math.round(w.windowMinutes / 1440) })
  return t('usage.hours', { count: Math.round(w.windowMinutes / 60) })
}

export function resetText(t: TFunction, at: number | null, lang: string): string {
  if (!at) return ''
  const d = new Date(at)
  const sameDay = d.toDateString() === new Date().toDateString()
  const time = d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
  return sameDay ? t('usage.resetsAt', { time }) : t('usage.resetsOn', { day: d.toLocaleDateString(lang, { weekday: 'short', day: 'numeric' }), time })
}

const tone = (pct: number) => (pct >= 90 ? 'danger' : pct >= 70 ? 'warn' : 'ok')

/** Indicador compacto. Un clic lleva a Ajustes > Presupuesto y uso. */
/** `quiet`: sin datos no muestra nada (en la caja de tarea la pista sobra). */
export function UsageBadge({ provider, quiet }: { provider: Provider; quiet?: boolean }) {
  const { t, i18n } = useTranslation()
  const u = useProviderUsage(provider)
  const budget = useStore((s) => s.settings.monthlyBudgetUsd)
  if (!u) return null
  const open = () => setState({ view: 'settings', settingsTab: 'budget' })

  if (u.subscription) {
    const stale = Date.now() - u.subscription.at > 15 * 60_000
    const title = [
      ...u.subscription.windows.map((w) => `${windowName(t, w)}: ${t('usage.used', { pct: Math.round(w.usedPercent) })} ${resetText(t, w.resetsAt, i18n.language)}`),
      stale ? t('usage.asOf', { time: new Date(u.subscription.at).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' }) }) : ''
    ]
      .filter(Boolean)
      .join('\n')
    return (
      <button type="button" className="usage-badge" title={title} onClick={open} aria-label={`${t(`usage.of.${provider}`)}. ${title}`}>
        {u.subscription.windows.map((w, i) => (
          <span key={i} className="usage-win">
            <span className="muted">{windowName(t, w)}</span>
            <span className={`usage-bar tone-${tone(w.usedPercent)}`} aria-hidden>
              <span style={{ width: `${Math.min(100, w.usedPercent)}%` }} />
            </span>
            <span>{Math.round(w.usedPercent)}%</span>
          </span>
        ))}
        {stale && <span className="muted">·</span>}
      </button>
    )
  }

  if (u.spend) {
    const pct = budget > 0 ? (u.spend.monthUsd / budget) * 100 : 0
    const parts = [t('usage.month', { spent: u.spend.monthUsd.toFixed(2) }) + (budget > 0 ? ` / ${budget}` : '')]
    if (u.spend.keyRemainingUsd != null) parts.push(t('usage.keyLeft', { value: u.spend.keyRemainingUsd.toFixed(2) }))
    return (
      <button type="button" className={`usage-badge tone-text-${budget > 0 ? tone(pct) : 'ok'}`} onClick={open} title={u.spend.source === 'local' ? t('usage.localNote') : t('usage.fromOpenRouter')}>
        {parts.join(' · ')}
      </button>
    )
  }

  // Sin datos todavía: Claude informa su cupo recién cuando corre una tarea con la suscripción.
  const hint = u.error === 'no_session' ? t('usage.claudeLater') : u.error === 'not_logged_in' ? t('usage.codexLogin') : u.error === 'no_key' || u.error === 'no_quota_info' ? null : t('usage.unavailable')
  return hint && !quiet ? (
    <span className="usage-badge muted" title={hint}>
      {hint}
    </span>
  ) : null
}

/** Tarjeta del pie global: Codex y Claude muestran solo su ventana más corta (5 h), OpenRouter el gasto del mes. */
function ProviderCard({ provider }: { provider: Provider }) {
  const { t, i18n } = useTranslation()
  const budget = useStore((s) => s.settings.monthlyBudgetUsd)
  const u = useProviderUsage(provider)
  const open = () => setState({ view: 'settings', settingsTab: 'budget' })

  if (!u) return null
  const label = t(`usage.short.${provider}`)

  if (provider === 'openrouter') {
    if (!u.spend) return null
    const pct = budget > 0 ? (u.spend.monthUsd / budget) * 100 : 0
    const text = t('usage.month', { spent: u.spend.monthUsd.toFixed(2) }) + (budget > 0 ? ` / ${budget}` : '')
    return (
      <button type="button" className={`global-usage-card tone-text-${budget > 0 ? tone(pct) : 'ok'}`} onClick={open} title={u.spend.source === 'local' ? t('usage.localNote') : t('usage.fromOpenRouter')}>
        <span className="muted">{label}</span>
        <span>{text}</span>
      </button>
    )
  }

  // Sin datos (p. ej. no tenés Codex) la tarjeta queda con un guion.
  const w = u.subscription?.windows.reduce<LimitWindow | null>((m, x) => (!m || (x.windowMinutes ?? Infinity) < (m.windowMinutes ?? Infinity) ? x : m), null)
  const title = w ? `${windowName(t, w)}: ${t('usage.used', { pct: Math.round(w.usedPercent) })} ${resetText(t, w.resetsAt, i18n.language)}` : t('usage.unavailable')
  return (
    <button type="button" className="global-usage-card" title={title} onClick={open} aria-label={`${label}. ${title}`}>
      <span className="muted">{label}</span>
      {w ? (
        <span className="usage-win">
          <span className={`usage-bar tone-${tone(w.usedPercent)}`} aria-hidden>
            <span style={{ width: `${Math.min(100, w.usedPercent)}%` }} />
          </span>
          <span>{Math.round(w.usedPercent)}%</span>
        </span>
      ) : (
        <span className="muted">—</span>
      )}
    </button>
  )
}

/** Codex, Claude y OpenRouter, una tarjeta al lado de la otra. Con una tarea abierta viven dentro de su barra de botones. */
export function UsageCards() {
  return (
    <div className="usage-cards">
      {FOOTER_PROVIDERS.map((p) => (
        <ProviderCard key={p} provider={p} />
      ))}
    </div>
  )
}

/** Pie de pantalla inferior-izquierdo, para las pantallas sin tarea abierta. */
export function GlobalUsageFooter() {
  return (
    <div className="global-usage-footer">
      <UsageCards />
    </div>
  )
}
