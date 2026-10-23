import { useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { CircleHelp, Loader2, X } from 'lucide-react'
import type { ModelChoice, Provider, Risk, TaskStatus } from '../../../shared/types'
import { modelLabel } from './ModelPicker'
import { useStore } from '../store'

export function useGuide() {
  return useStore((s) => s.settings.guide)
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'

export function Button({
  variant = 'secondary',
  busy,
  icon,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean; icon?: ReactNode }) {
  return (
    <button {...rest} className={`btn btn-${variant} ${className}`} disabled={rest.disabled || busy} aria-busy={busy || undefined}>
      {busy ? <Loader2 className="spin" size={15} aria-hidden /> : icon}
      {children && <span>{children}</span>}
    </button>
  )
}

export function IconButton({ label, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button {...rest} className={`icon-btn ${className}`} aria-label={label} title={label}>
      {children}
    </button>
  )
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="spinner" role="status">
      <Loader2 className="spin" size={16} aria-hidden />
      {label && <span>{label}</span>}
    </span>
  )
}

export function ProviderDot({ provider, size = 8 }: { provider: Provider; size?: number }) {
  return <span className={`provider-dot provider-${provider}`} style={{ width: size, height: size }} aria-hidden />
}

/** Modelo y esfuerzo de una tarea, con el proveedor en el título. */
export function ModelName({ model }: { model: ModelChoice }) {
  const { t } = useTranslation()
  return (
    <span className="model-name" title={t(`models.section.${model.provider}`)}>
      <ProviderDot provider={model.provider} />
      {modelLabel(t, model)}
      {model.effort && <span className="muted"> · {t(`models.effort.${model.effort}`, { defaultValue: model.effort })}</span>}
    </span>
  )
}

const STATUS_TONE: Record<TaskStatus, 'neutral' | 'active' | 'attention' | 'danger' | 'done'> = {
  preparing: 'active',
  working: 'active',
  needs_approval: 'attention',
  waiting: 'neutral',
  ready: 'attention',
  prepared: 'attention',
  no_quota: 'danger',
  interrupted: 'neutral',
  failed: 'danger',
  prep_failed: 'danger',
  integrating: 'active',
  closing: 'neutral',
  merged: 'done',
  pr_open: 'done',
  discarded: 'neutral'
}

export function StatusLabel({ status, approximate }: { status: TaskStatus; approximate?: boolean }) {
  const { t } = useTranslation()
  const tone = STATUS_TONE[status]
  return (
    <span className={`status status-${tone}`}>
      {tone === 'active' ? <Loader2 className="spin" size={12} aria-hidden /> : <span className="status-dot" aria-hidden />}
      {t(`status.${status}`)}
      {approximate && <span className="muted"> · {t('status.approximate')}</span>}
    </span>
  )
}

export function RiskBadge({ risk }: { risk: Risk }) {
  const { t } = useTranslation()
  return <span className={`risk risk-${risk}`}>{t(`risk.${risk}`)}</span>
}

/** "¿Qué es esto?": visible en Guiado, discreto en Estándar, oculto en Experto. */
export function Help({ term }: { term: 'model' | 'flow' | 'procedure' | 'skill' | 'worktree' | 'review' | 'guide' }) {
  const { t } = useTranslation()
  const guide = useGuide()
  const [open, setOpen] = useState(false)
  const id = useId()
  const ref = useRef<HTMLSpanElement>(null)
  const popRef = useRef<HTMLSpanElement>(null)
  const [place, setPlace] = useState<CSSProperties>({})

  useLayoutEffect(() => {
    if (!open || !ref.current) return
    const r = ref.current.getBoundingClientRect()
    const w = Math.min(300, window.innerWidth - 16)
    const h = popRef.current?.offsetHeight || 120
    const spaceBelow = window.innerHeight - r.bottom - 8
    const spaceAbove = r.top - 8
    const openUp = spaceBelow < h && spaceAbove > spaceBelow
    const top = openUp ? Math.max(8, r.top - h - 6) : r.bottom + 6
    const maxHeight = Math.min(360, Math.max(100, openUp ? spaceAbove : spaceBelow))

    // Si hacia la derecha se pasa de la pantalla, abrir hacia la izquierda (alinear derecha)
    let left = r.left
    if (r.left + w > window.innerWidth - 8 && r.right - w >= 8) {
      left = r.right - w
    } else if (r.left + w > window.innerWidth - 8) {
      left = window.innerWidth - w - 8
    }
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8))

    setPlace({
      position: 'fixed',
      top,
      left,
      width: w,
      maxHeight,
      zIndex: 60
    })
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

  if (guide === 'expert') return null
  return (
    <span className="help" ref={ref}>
      <button
        type="button"
        className={`help-trigger ${guide === 'guided' ? 'help-visible' : ''}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        <CircleHelp size={14} aria-hidden />
        {guide === 'guided' ? <span>{t('help.whatIsThis')}</span> : <span className="sr-only">{t('help.whatIsThis')}</span>}
      </button>
      {open &&
        createPortal(
          <span id={id} ref={popRef} role="note" className="help-pop" style={place}>
            <strong>{t(`help.${term}.title`)}</strong>
            <span>{t(`help.${term}.body`)}</span>
          </span>,
          document.body
        )}
    </span>
  )
}

/** Diálogo modal accesible: foco atrapado, Escape cierra, foco devuelto al cerrar. */
export function Dialog({
  title,
  children,
  onClose,
  footer,
  wide
}: {
  title: string
  children: ReactNode
  onClose: () => void
  footer?: ReactNode
  wide?: boolean
}) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    const el = ref.current
    const focusables = () => [...(el?.querySelectorAll<HTMLElement>('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])') ?? [])].filter((x) => !x.hasAttribute('disabled'))
    ;(el?.querySelector<HTMLElement>('[data-autofocus]') ?? focusables()[1] ?? focusables()[0])?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
      if (e.key === 'Tab') {
        const f = focusables()
        if (!f.length) return
        const first = f[0]!
        const last = f[f.length - 1]!
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    el?.addEventListener('keydown', onKey)
    return () => {
      el?.removeEventListener('keydown', onKey)
      prev?.focus?.()
    }
  }, [onClose])
  return (
    // En el body: un diálogo modal no hereda el ancho ni el desplazamiento de la pantalla que lo abre.
    createPortal(
      <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div ref={ref} className={`dialog ${wide ? 'dialog-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
          <header className="dialog-head">
            <h2 id={titleId}>{title}</h2>
            <IconButton label={t('common.close')} onClick={onClose}>
              <X size={16} />
            </IconButton>
          </header>
          <div className="dialog-body">{children}</div>
          {footer && <footer className="dialog-foot">{footer}</footer>}
        </div>
      </div>,
      document.body
    )
  )
}

export function Confirm({
  title,
  body,
  confirmLabel,
  danger,
  onConfirm,
  onClose,
  busy
}: {
  title: string
  body: ReactNode
  confirmLabel: string
  danger?: boolean
  onConfirm: () => void
  onClose: () => void
  busy?: boolean
}) {
  const { t } = useTranslation()
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} busy={busy} data-autofocus={danger ? undefined : true}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="confirm-body">{body}</div>
    </Dialog>
  )
}

export interface MenuItem {
  label: string
  icon?: ReactNode
  onSelect: () => void
  danger?: boolean
  disabled?: boolean
  hint?: string
}

export function Menu({ label, trigger, items }: { label: string; trigger: ReactNode; items: (MenuItem | null)[] }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<CSSProperties>({})
  const visible = items.filter((x): x is MenuItem => !!x)

  useLayoutEffect(() => {
    if (!open || !ref.current) return
    const r = ref.current.getBoundingClientRect()
    const w = listRef.current?.offsetWidth || 240
    const h = listRef.current?.offsetHeight || (visible.length * 36 + 10)
    const spaceBelow = window.innerHeight - r.bottom - 8
    const spaceAbove = r.top - 8
    const openUp = spaceBelow < h && spaceAbove > spaceBelow
    const top = openUp ? Math.max(8, r.top - h - 4) : r.bottom + 4
    const maxHeight = Math.min(480, Math.max(120, openUp ? spaceAbove : spaceBelow))

    // Horizontal:
    // Por defecto abre hacia la derecha (left = r.left).
    // Si no entra a la derecha (o el botón está contra el borde derecho),
    // abre hacia la izquierda ("para el otro lado", left = r.right - w).
    let left = r.left
    if (r.left + w > window.innerWidth - 8 && r.right - w >= 8) {
      left = r.right - w
    } else if (r.left + w > window.innerWidth - 8) {
      left = window.innerWidth - w - 8
    }
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8))

    setPlace({
      position: 'fixed',
      top,
      left,
      minWidth: Math.max(200, r.width),
      maxHeight,
      zIndex: 60
    })
  }, [open, visible.length])

  useEffect(() => {
    if (!open) return
    listRef.current?.querySelector<HTMLElement>('[role=menuitem]:not([disabled])')?.focus()
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === 'Escape') setOpen(false)
        return
      }
      const target = e.target as Node
      if (!ref.current?.contains(target) && !listRef.current?.contains(target)) {
        setOpen(false)
      }
    }
    const onScrollOrResize = (e: Event) => {
      if (listRef.current?.contains(e.target as Node)) return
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

  const onKey = (e: React.KeyboardEvent) => {
    const els = [...(listRef.current?.querySelectorAll<HTMLElement>('[role=menuitem]:not([disabled])') ?? [])]
    const i = els.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      els[(i + 1) % els.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      els[(i - 1 + els.length) % els.length]?.focus()
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div className="menu" ref={ref}>
      <button
        type="button"
        className="btn btn-ghost"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {trigger}
        <span className="sr-only">{label}</span>
      </button>
      {open &&
        createPortal(
          <div className="menu-list" role="menu" ref={listRef} onKeyDown={onKey} style={place}>
            {visible.map((it) => (
              <button
                key={it.label}
                role="menuitem"
                type="button"
                disabled={it.disabled}
                className={`menu-item ${it.danger ? 'menu-danger' : ''}`}
                onClick={() => {
                  setOpen(false)
                  it.onSelect()
                }}
              >
                {it.icon}
                <span>{it.label}</span>
                {it.hint && <span className="menu-hint">{it.hint}</span>}
              </button>
            ))}
          </div>,
          document.body
        )}
    </div>
  )
}

export function EmptyState({ icon, title, body, action }: { icon?: ReactNode; title: string; body: string; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon && <div className="empty-icon">{icon}</div>}
      <h3>{title}</h3>
      <p>{body}</p>
      {action}
    </div>
  )
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>
}

export function relativeTime(ts: number, lang: string): string {
  const diff = (ts - Date.now()) / 1000
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' })
  const abs = Math.abs(diff)
  if (abs < 60) return rtf.format(Math.round(diff), 'second')
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour')
  return rtf.format(Math.round(diff / 86400), 'day')
}
