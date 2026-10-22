import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ChevronDown, RefreshCcw, Search } from 'lucide-react'
import { call } from '../api'
import { setState, useStore } from '../store'
import type { ModelCatalog, ModelChoice, ModelOption, Provider } from '../../../shared/types'
import { ProviderDot } from './ui'

// Un solo pedido por sesión de la app: todos los selectores comparten el catálogo.
let cached: ModelCatalog | null = null
let inflight: Promise<ModelCatalog> | null = null
const listeners = new Set<(c: ModelCatalog) => void>()

function load(refresh = false): Promise<ModelCatalog> {
  if (!inflight || refresh) {
    inflight = call<ModelCatalog>('models:list', { refresh }).then((c) => {
      cached = c
      listeners.forEach((l) => l(c))
      return c
    })
    inflight.catch(() => (inflight = null))
  }
  return inflight
}

export function useModels(): { catalog: ModelCatalog | null; refresh: () => void } {
  const [catalog, setCatalog] = useState(cached)
  useEffect(() => {
    listeners.add(setCatalog)
    void load().catch(() => undefined)
    return () => void listeners.delete(setCatalog)
  }, [])
  return { catalog, refresh: () => void load(true).catch(() => undefined) }
}

/** Nombre visible de un modelo; sin catálogo cae en el id. */
export function modelLabel(t: (k: string) => string, m: Pick<ModelChoice, 'provider' | 'model'>, catalog: ModelCatalog | null = cached): string {
  if (!m.model) return t(`models.default.${m.provider}`)
  const list = m.provider === 'codex' ? catalog?.codex : m.provider === 'google' ? catalog?.google : m.provider === 'openrouter' ? catalog?.openrouter : catalog?.claude
  return list?.find((x) => x.id === m.model)?.name || (m.provider === 'claude' || m.provider === 'anthropic' ? m.model[0]!.toUpperCase() + m.model.slice(1) : m.model)
}

const TIERS = ['premium', 'mid', 'cheap'] as const
const PER_TIER = 5
const usd = (n: number) => (n < 1 ? n.toFixed(2) : n.toFixed(n < 10 ? 1 : 0))

export function ModelPicker({ value, onChange, label }: { value: ModelChoice; onChange: (m: ModelChoice) => void; label: string }) {
  const { t } = useTranslation()
  const { catalog, refresh } = useModels()
  const apiOn = useStore((s) => s.secrets.anthropic && s.settings.apiModeEnabled)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<CSSProperties>({})

  // Posición fija respecto de la ventana: ningún contenedor con scroll lo recorta. Abre hacia donde haya más lugar.
  useLayoutEffect(() => {
    if (!open || !ref.current) return
    const r = ref.current.getBoundingClientRect()
    const w = Math.min(420, window.innerWidth - 32)
    const below = window.innerHeight - r.bottom - 12
    const above = r.top - 12
    let left = r.left
    if (r.left + w > window.innerWidth - 16 && r.right - w >= 16) {
      left = r.right - w
    } else if (r.left + w > window.innerWidth - 16) {
      left = window.innerWidth - w - 16
    }
    left = Math.max(16, Math.min(left, window.innerWidth - w - 16))
    setPlace(
      below >= 360 || below >= above
        ? { left, top: r.bottom + 4, maxHeight: Math.min(560, below), width: w, zIndex: 60 }
        : { left, bottom: window.innerHeight - r.top + 4, maxHeight: Math.min(560, above), width: w, zIndex: 60 }
    )
  }, [open])

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === 'Escape') setOpen(false)
        return
      }
      const target = e.target as Node
      if (!ref.current?.contains(target) && !popRef.current?.contains(target)) {
        setOpen(false)
      }
    }
    const onScrollOrResize = (e: Event) => {
      if (popRef.current?.contains(e.target as Node)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    window.addEventListener('resize', onScrollOrResize)
    window.addEventListener('scroll', onScrollOrResize, true)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
      window.removeEventListener('resize', onScrollOrResize)
      window.removeEventListener('scroll', onScrollOrResize, true)
    }
  }, [open])

  const sections: { provider: Provider; title: string; models: ModelOption[] }[] = []
  if (catalog) {
    sections.push({ provider: 'claude', title: t('models.section.claude'), models: catalog.claude })
    if (catalog.codex.length) sections.push({ provider: 'codex', title: t('models.section.codex'), models: catalog.codex })
    if (catalog.google.length) sections.push({ provider: 'google', title: t('models.section.google'), models: catalog.google })
    if (apiOn) sections.push({ provider: 'anthropic', title: t('models.section.anthropic'), models: catalog.claude.map((m) => ({ ...m, provider: 'anthropic' })) })
  }
  const q = query.trim().toLowerCase()
  const match = (m: ModelOption) => !q || `${m.name} ${m.id ?? ''} ${m.id ? '' : t(`models.default.${m.provider}`)}`.toLowerCase().includes(q)
  const selectedOption =
    sections.flatMap((s) => s.models).concat(catalog?.openrouter ?? []).find((m) => m.provider === value.provider && m.id === value.model) ?? null
  const efforts = selectedOption?.efforts ?? []

  const pick = (m: ModelOption) => {
    const effort = value.effort && m.efforts.includes(value.effort) ? value.effort : null
    onChange({ provider: m.provider, model: m.id, effort })
  }

  const row = (m: ModelOption) => {
    const selected = m.provider === value.provider && m.id === value.model
    return (
      <button key={`${m.provider}-${m.id}`} type="button" className={`model-row ${selected ? 'selected' : ''}`} aria-pressed={selected} onClick={() => pick(m)}>
        <span className="truncate">{m.id ? m.name : t(`models.default.${m.provider}`)}</span>
        {m.price && (
          <span className="model-price" title={t('models.priceHint')}>
            ${usd(m.price.input)} / ${usd(m.price.output)}
          </span>
        )}
      </button>
    )
  }

  const or = (catalog?.openrouter ?? []).filter(match)
  return (
    <div className="model-picker" ref={ref}>
      <button type="button" className="model-trigger" aria-haspopup="dialog" aria-expanded={open} aria-label={label} onClick={() => setOpen((o) => !o)}>
        <ProviderDot provider={value.provider} />
        <span className="truncate">{modelLabel(t, value, catalog)}</span>
        {value.effort && <span className="model-effort">{t(`models.effort.${value.effort}`, { defaultValue: value.effort })}</span>}
        <ChevronDown size={14} aria-hidden />
      </button>
      {open &&
        createPortal(
          <div ref={popRef} className="model-pop" role="dialog" aria-label={label} style={place}>
          <label className="model-search">
            <Search size={14} aria-hidden />
            <span className="sr-only">{t('models.search')}</span>
            <input autoFocus value={query} placeholder={t('models.search')} onChange={(e) => setQuery(e.target.value)} />
            <button type="button" className="icon-btn" aria-label={t('models.refresh')} title={t('models.refresh')} onClick={refresh}>
              <RefreshCcw size={13} />
            </button>
          </label>
          <div className="model-list">
            {!catalog && <p className="muted small model-note">{t('models.loading')}</p>}
            {sections.map((s) => {
              const ms = s.models.filter(match)
              return ms.length ? (
                <section key={s.provider} className="model-section">
                  <h3>
                    <ProviderDot provider={s.provider} /> {s.title}
                  </h3>
                  {ms.map(row)}
                </section>
              ) : null
            })}
            {catalog && (
              <section className="model-section">
                <h3>
                  <ProviderDot provider="openrouter" /> {t('models.section.openrouter')}
                </h3>
                {catalog.errors.openrouter === 'no_key' ? (
                  <button type="button" className="link small model-note" onClick={() => setState({ view: 'settings', settingsTab: 'accounts' })}>
                    {t('models.connectOpenRouter')}
                  </button>
                ) : (
                  <>
                    {catalog.errors.openrouter === 'offline' && <p className="muted small model-note">{t('models.offline')}</p>}
                    {q
                      ? or.slice(0, 40).map(row)
                      : TIERS.map((tier) => {
                          const ms = or.filter((m) => m.tier === tier)
                          // El seleccionado se muestra aunque no esté entre los primeros de su grupo.
                          const top = ms.slice(0, PER_TIER)
                          const extra = ms.find((m) => m.id === value.model && !top.includes(m))
                          return ms.length ? (
                            <div key={tier} className="model-tier">
                              <h4>{t(`models.tier.${tier}`)}</h4>
                              {[...top, ...(extra ? [extra] : [])].map(row)}
                            </div>
                          ) : null
                        })}
                    {!q && or.length > 0 && <p className="muted small model-note">{t('models.searchMore', { count: or.length })}</p>}
                  </>
                )}
              </section>
            )}
          </div>
          {efforts.length > 0 && (
            <div className="model-efforts">
              <span className="small muted">{t('models.effortLabel')}</span>
              <div className="segmented small" role="radiogroup" aria-label={t('models.effortLabel')}>
                {[null, ...efforts].map((e) => (
                  <button
                    key={e ?? 'auto'}
                    type="button"
                    role="radio"
                    aria-checked={value.effort === e}
                    className={`segment ${value.effort === e ? 'selected' : ''}`}
                    onClick={() => onChange({ ...value, effort: e })}
                  >
                    {e ? t(`models.effort.${e}`, { defaultValue: e }) : t('models.effort.auto')}
                  </button>
                ))}
              </div>
            </div>
          )}
          <p className="muted small model-foot">{t(`models.runsIn.${value.provider}`)}</p>
        </div>,
        document.body
      )}
    </div>
  )
}
