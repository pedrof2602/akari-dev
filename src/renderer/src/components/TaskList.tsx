import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Archive, Eye, Inbox } from 'lucide-react'
import { FINAL_STATUSES, type Task } from '../../../shared/types'
import { openTask, setState, useStore } from '../store'
import { EmptyState, ProviderDot, StatusLabel, relativeTime } from './ui'

export function useVisibleTasks(): Task[] {
  const tasks = useStore((s) => s.tasks)
  const projectId = useStore((s) => s.projectId)
  const view = useStore((s) => s.view)
  return useMemo(() => {
    // Las etapas de un flujo se ven dentro de su flujo.
    const list = Object.values(tasks).filter((x) => x.projectId === projectId && x.flowStage == null)
    const filtered =
      view === 'history' ? list.filter((x) => FINAL_STATUSES.includes(x.status)) : view === 'review' ? list.filter((x) => x.status === 'ready') : list.filter((x) => !FINAL_STATUSES.includes(x.status))
    return filtered.sort((a, b) => b.updatedAt - a.updatedAt)
  }, [tasks, projectId, view])
}

export function TaskList({ compact }: { compact?: boolean }) {
  const { t, i18n } = useTranslation()
  const view = useStore((s) => s.view)
  const selected = useStore((s) => s.selectedTaskId)
  const stale = useStore((s) => s.stale)
  const tasks = useVisibleTasks()

  if (!tasks.length) {
    if (view === 'history') return <EmptyState icon={<Archive size={22} />} title={t('list.emptyHistoryTitle')} body={t('list.emptyHistoryBody')} />
    if (view === 'review') return <EmptyState icon={<Eye size={22} />} title={t('list.emptyReviewTitle')} body={t('list.emptyReviewBody')} />
    if (compact) return <p className="list-empty muted">{t('list.emptyActiveTitle')}</p>
    return (
      <EmptyState
        icon={<Inbox size={22} />}
        title={t('list.emptyActiveTitle')}
        body={t('list.emptyActiveBody')}
        action={
          <button type="button" className="btn btn-secondary" onClick={() => setState((s) => ({ composerFocus: s.composerFocus + 1 }))}>
            {t('list.emptyActiveAction')}
          </button>
        }
      />
    )
  }

  const onKey = (e: React.KeyboardEvent<HTMLUListElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('.task-row')]
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus()
  }

  return (
    <ul className={`task-list ${compact ? 'compact' : ''}`} aria-label={t(`nav.${view}`)} onKeyDown={onKey}>
      {tasks.map((x) => (
        <li key={x.id}>
          <button type="button" className={`task-row ${selected === x.id ? 'selected' : ''}`} aria-current={selected === x.id || undefined} onClick={() => openTask(x.id, x.status === 'ready' && view === 'review' ? 'review' : 'conversation')}>
            <ProviderDot provider={x.provider} />
            <span className="task-title truncate">{x.title}</span>
            <span className="task-meta">
              {x.botSnapshot && <span className="chip">{x.botSnapshot.name}</span>}
              {x.flowRunId && x.flowStage == null && <span className="chip">{t('flows.chip')}</span>}
              <StatusLabel status={x.status} approximate={x.approximate} />
              {stale[x.id] && <span className="chip chip-warning">{t('detail.staleShort')}</span>}
              <time className="muted small" dateTime={new Date(x.updatedAt).toISOString()}>
                {relativeTime(x.updatedAt, i18n.language)}
              </time>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
