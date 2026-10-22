import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { call, on } from './api'
import i18n, { systemLang } from './i18n'
import { getState, openTask, setState, toast, upsertTask, useStore } from './store'
import type { Settings } from '../../shared/settings'
import type { Project, Task, TaskStatus } from '../../shared/types'
import { chime } from './sound'
import { Sidebar } from './components/Sidebar'
import { Toasts } from './components/Toasts'
import { CommandPalette } from './components/CommandPalette'
import { TasksScreen } from './screens/TasksScreen'
import { SettingsScreen } from './screens/SettingsScreen'
import { Onboarding } from './screens/Onboarding'
import { RecipesScreen } from './screens/RecipesScreen'
import { BotsScreen } from './screens/BotsScreen'
import { SkillsScreen } from './screens/SkillsScreen'
import { Spinner } from './components/ui'
import { WindowControls, useWindowState } from './components/chrome'
import { updateSettings } from './lib'
import { MissedDialog } from './components/MissedDialog'

interface Bootstrap {
  settings: Settings
  settingsRecovered: boolean
  projects: Project[]
  tasks: Task[]
  secrets: { openrouter: boolean; anthropic: boolean; canPersist: boolean }
  strayWorktrees: string[]
  shellEnvOk: boolean | null
  version: string
  dataDir: string
}

function applyTheme(theme: Settings['theme']) {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
}

export function App() {
  const { t } = useTranslation()
  const ready = useStore((s) => s.ready)
  const onboarded = useStore((s) => s.settings.onboarded)
  const theme = useStore((s) => s.settings.theme)
  const language = useStore((s) => s.settings.language)
  const view = useStore((s) => s.view)
  const paletteOpen = useStore((s) => s.paletteOpen)
  const selected = useStore((s) => s.selectedTaskId)

  useEffect(() => {
    void call<Bootstrap>('app:bootstrap').then((b) => {
      const tasks: Record<string, Task> = {}
      for (const x of b.tasks) tasks[x.id] = x
      const projectId = b.projects.find((p) => p.id === b.settings.lastProjectId)?.id ?? b.projects[0]?.id ?? null
      setState({ ...b, tasks, projectId, ready: true })
    })
    const offs = [
      on<Task>('task:changed', upsertTask),
      on<string>('nav:openTask', (id) => openTask(id)),
      on<{ spentUsd: number; budgetUsd: number }>('app:budget', ({ spentUsd, budgetUsd }) =>
        toast({ kind: 'info', text: i18n.t('budget.warn80', { spent: spentUsd.toFixed(2), budget: budgetUsd }), actions: [{ label: i18n.t('budget.change'), run: () => setState({ view: 'settings', settingsTab: 'budget' }) }] })
      ),
      on<{ id: string; name: string }>('bots:paused', ({ name }) =>
        toast({ kind: 'info', text: i18n.t('bots.pausedToast', { name }), actions: [{ label: i18n.t('bots.pausedOpen'), run: () => setState({ view: 'bots' }) }] }, 0)
      ),
      on<{ ok: boolean }>('app:envReady', ({ ok }) => setState({ shellEnvOk: ok })),
      on<{ taskId: string; stale: boolean }>('task:stale', ({ taskId, stale }) => setState((s) => ({ stale: { ...s.stale, [taskId]: stale } }))),
      on<{ status: TaskStatus }>('app:sound', ({ status }) => chime(status === 'ready' ? 'done' : status === 'failed' || status === 'no_quota' || status === 'prep_failed' ? 'error' : 'attention'))
    ]
    return () => offs.forEach((f) => f())
  }, [])

  useWindowState()
  const sidebarCollapsed = useStore((s) => s.settings.sidebarCollapsed)
  const sidebarWidth = useStore((s) => s.settings.sidebarWidth)
  const accent = useStore((s) => s.settings.accent)
  const glass = useStore((s) => s.settings.glass)
  useEffect(() => {
    const root = document.documentElement
    root.dataset.accent = accent
    root.style.setProperty('--glass-t', String(glass / 100))
  }, [accent, glass])

  useEffect(() => {
    applyTheme(theme)
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const f = () => applyTheme(getState().settings.theme)
    mq.addEventListener('change', f)
    return () => mq.removeEventListener('change', f)
  }, [theme])

  useEffect(() => {
    const lng = language === 'system' ? systemLang() : language
    void i18n.changeLanguage(lng)
    document.documentElement.lang = lng
  }, [language])

  // El principal necesita saber qué tarea se ve para no notificar lo que ya estás mirando (FR-011).
  useEffect(() => {
    const report = () => {
      const s = getState()
      const onTasks = s.view === 'active' || s.view === 'review' || s.view === 'history'
      void call('app:visibleTask', { taskId: onTasks ? s.selectedTaskId : null, focused: document.hasFocus() })
    }
    report()
    window.addEventListener('focus', report)
    window.addEventListener('blur', report)
    return () => {
      window.removeEventListener('focus', report)
      window.removeEventListener('blur', report)
    }
  }, [selected, view])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setState((s) => ({ paletteOpen: !s.paletteOpen }))
      } else if (e.ctrlKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        setState((s) => ({ view: 'active', selectedTaskId: null, composerFocus: s.composerFocus + 1 }))
      } else if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 's') {
        // Mostrar u ocultar la barra lateral (HIG: más de una forma de volver a mostrar un panel oculto).
        e.preventDefault()
        void updateSettings({ sidebarCollapsed: !getState().settings.sidebarCollapsed })
      } else if (e.ctrlKey && e.key === ',') {
        e.preventDefault()
        setState({ view: 'settings' })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!ready || !onboarded) {
    // Sin barra lateral (arranque y primer uso): los semáforos y la franja para mover la ventana van igual.
    return (
      <div className="window bare">
        <div className="bare-top drag">
          <WindowControls />
        </div>
        {ready ? (
          <Onboarding />
        ) : (
          <div className="boot">
            <Spinner label={t('common.loading')} />
          </div>
        )}
        <Toasts />
      </div>
    )
  }

  return (
    <div className={`window ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`} style={{ '--sidebar-width': `${sidebarWidth}px` } as React.CSSProperties}>
      {!sidebarCollapsed && <Sidebar />}
      {sidebarCollapsed && (
        <div className="floating-lights drag">
          <WindowControls />
        </div>
      )}
      <main className="content" id="main">
        {view === 'settings' ? <SettingsScreen /> : view === 'recipes' ? <RecipesScreen /> : view === 'bots' ? <BotsScreen /> : view === 'skills' ? <SkillsScreen /> : <TasksScreen />}
      </main>
      <Toasts />
      <MissedDialog />
      {paletteOpen && <CommandPalette />}
    </div>
  )
}
