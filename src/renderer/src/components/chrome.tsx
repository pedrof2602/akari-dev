import { useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PanelLeft } from 'lucide-react'
import { call, on } from '../api'
import { updateSettings } from '../lib'
import { useStore } from '../store'

// Marco de ventana propio, estilo macOS (HIG "Windows"): semáforos arriba a la izquierda, barra de herramientas
// unificada con el título de la vista, y la ventana activa distinguible de la inactiva.

type WindowState = { focused: boolean; maximized: boolean }

/** Refleja en <html> si la ventana está activa o maximizada (data-focused / data-maximized). */
export function useWindowState(): void {
  useEffect(() => {
    const apply = (s: WindowState) => {
      document.documentElement.dataset.focused = String(s.focused)
      document.documentElement.dataset.maximized = String(s.maximized)
    }
    void call<WindowState>('window:state').then(apply).catch(() => undefined)
    return on<WindowState>('window:state', apply)
  }, [])
}

const control = (action: 'close' | 'minimize' | 'toggleMaximize') => void call('window:control', { action })

/** Cerrar, minimizar y maximizar. Los símbolos aparecen al pasar el puntero, como en macOS. */
export function WindowControls() {
  const { t } = useTranslation()
  return (
    <div className="traffic-lights no-drag" role="group" aria-label={t('window.controls')}>
      <button type="button" className="tl tl-close" aria-label={t('window.close')} title={t('window.close')} onClick={() => control('close')}>
        <svg viewBox="0 0 12 12" aria-hidden>
          <path d="M3.5 3.5l5 5M8.5 3.5l-5 5" />
        </svg>
      </button>
      <button type="button" className="tl tl-minimize" aria-label={t('window.minimize')} title={t('window.minimize')} onClick={() => control('minimize')}>
        <svg viewBox="0 0 12 12" aria-hidden>
          <path d="M3 6h6" />
        </svg>
      </button>
      <button type="button" className="tl tl-zoom" aria-label={t('window.zoom')} title={t('window.zoom')} onClick={() => control('toggleMaximize')}>
        <svg viewBox="0 0 12 12" aria-hidden>
          <path d="M3.2 8.8V4.6l4.2 4.2zM8.8 3.2v4.2L4.6 3.2z" className="fill" />
        </svg>
      </button>
    </div>
  )
}

export function SidebarToggle() {
  const { t } = useTranslation()
  const collapsed = useStore((s) => s.settings.sidebarCollapsed)
  return (
    <button
      type="button"
      className="tool-btn no-drag"
      aria-label={collapsed ? t('window.showSidebar') : t('window.hideSidebar')}
      title={`${collapsed ? t('window.showSidebar') : t('window.hideSidebar')} (Ctrl+Alt+S)`}
      aria-pressed={!collapsed}
      onClick={() => void updateSettings({ sidebarCollapsed: !collapsed })}
    >
      <PanelLeft size={17} strokeWidth={1.75} aria-hidden />
    </button>
  )
}

/**
 * Barra de herramientas unificada (HIG "Toolbars"): título de la vista a la izquierda (no el nombre de la app),
 * acciones a la derecha y una sola acción principal al final. Se arrastra para mover la ventana y doble clic la
 * maximiza.
 */
export function Toolbar({ title, subtitle, leading, children }: { title: string; subtitle?: string; leading?: ReactNode; children?: ReactNode }) {
  const collapsed = useStore((s) => s.settings.sidebarCollapsed)
  return (
    <header
      className="toolbar glass drag"
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('.no-drag, button, input, select, textarea, a')) return
        control('toggleMaximize')
      }}
    >
      {collapsed && <div className="toolbar-lights-space" aria-hidden />}
      {collapsed && <SidebarToggle />}
      {leading && <div className="toolbar-leading no-drag">{leading}</div>}
      <div className="toolbar-title">
        <h1 className="truncate">{title}</h1>
        {subtitle && <p className="truncate">{subtitle}</p>}
      </div>
      <div className="toolbar-items no-drag">{children}</div>
    </header>
  )
}

/** Divisor fino de 1 pt que se arrastra (HIG "Split views"); doble clic vuelve al ancho por defecto. */
export function Resizer({ setting, min, max, fallback, label }: { setting: 'sidebarWidth' | 'listWidth'; min: number; max: number; fallback: number; label: string }) {
  const width = useStore((s) => s.settings[setting])
  const ref = useRef<HTMLDivElement>(null)
  const drag = (e: React.PointerEvent) => {
    const start = e.clientX
    const startW = width
    const el = ref.current?.parentElement
    const move = (ev: PointerEvent) => {
      const w = Math.max(min, Math.min(max, startW + ev.clientX - start))
      el?.style.setProperty(setting === 'sidebarWidth' ? '--sidebar-width' : '--list-width', `${w}px`)
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      void updateSettings({ [setting]: Math.max(min, Math.min(max, Math.round(startW + ev.clientX - start))) })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  return (
    <div
      ref={ref}
      className="resizer no-drag"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={drag}
      onDoubleClick={() => void updateSettings({ [setting]: fallback })}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault()
          void updateSettings({ [setting]: Math.max(min, Math.min(max, width + (e.key === 'ArrowLeft' ? -16 : 16))) })
        }
      }}
    />
  )
}
