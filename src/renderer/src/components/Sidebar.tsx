import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Archive, BookOpen, CircleDot, Eye, FolderGit2, Plus, Settings as SettingsIcon, Sparkles } from 'lucide-react'
import { FINAL_STATUSES, ATTENTION_STATUSES } from '../../../shared/types'
import { updateSettings } from '../lib'
import { setState, useStore, type View } from '../store'
import { useAddProject } from './AddProject'

export function Sidebar() {
  const { t } = useTranslation()
  const projects = useStore((s) => s.projects)
  const projectId = useStore((s) => s.projectId)
  const view = useStore((s) => s.view)
  const tasks = useStore((s) => s.tasks)
  const add = useAddProject()

  const counts = useMemo(() => {
    const list = Object.values(tasks).filter((x) => x.projectId === projectId)
    return {
      active: list.filter((x) => !FINAL_STATUSES.includes(x.status)).length,
      review: list.filter((x) => x.status === 'ready').length
    }
  }, [tasks, projectId])
  const attentionByProject = useMemo(() => {
    const m: Record<string, number> = {}
    for (const x of Object.values(tasks)) if (ATTENTION_STATUSES.includes(x.status)) m[x.projectId] = (m[x.projectId] ?? 0) + 1
    return m
  }, [tasks])

  const go = (v: View) => setState({ view: v, selectedTaskId: null })
  const item = (v: View, icon: React.ReactNode, label: string, count?: number) => (
    <li>
      <button type="button" className={`nav-item ${view === v ? 'active' : ''}`} aria-current={view === v ? 'page' : undefined} onClick={() => go(v)}>
        {icon}
        <span>{label}</span>
        {!!count && <span className="nav-count">{count}</span>}
      </button>
    </li>
  )

  return (
    <nav className="sidebar" aria-label={t('nav.label')}>
      <div className="brand">
        <span className="brand-mark" aria-hidden>
          明
        </span>
        <span>Akari</span>
      </div>

      <div className="sidebar-section">
        <div className="sidebar-title">
          <span>{t('nav.projects')}</span>
          <button type="button" className="icon-btn small" aria-label={t('nav.addProject')} title={t('nav.addProject')} onClick={() => void add.start()}>
            <Plus size={14} />
          </button>
        </div>
        <ul className="nav-list">
          {projects.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className={`nav-item ${p.id === projectId && view !== 'settings' ? 'active-project' : ''}`}
                onClick={() => {
                  setState({ projectId: p.id, selectedTaskId: null, view: view === 'settings' || view === 'skills' ? 'active' : view })
                  void updateSettings({ lastProjectId: p.id })
                }}
                title={p.path}
              >
                <FolderGit2 size={15} aria-hidden />
                <span className="truncate">{p.name}</span>
                {!!attentionByProject[p.id] && (
                  <span className="nav-attention" aria-label={t('nav.attention', { count: attentionByProject[p.id] })}>
                    {attentionByProject[p.id]}
                  </span>
                )}
              </button>
            </li>
          ))}
          {projects.length === 0 && (
            <li>
              <button type="button" className="nav-item muted" onClick={() => void add.start()}>
                <Plus size={15} aria-hidden />
                <span>{t('nav.addFirstProject')}</span>
              </button>
            </li>
          )}
        </ul>
      </div>

      <ul className="nav-list sidebar-section">
        {item('active', <CircleDot size={15} aria-hidden />, t('nav.active'), counts.active)}
        {item('review', <Eye size={15} aria-hidden />, t('nav.review'), counts.review)}
        {item('history', <Archive size={15} aria-hidden />, t('nav.history'))}
        {item('recipes', <BookOpen size={15} aria-hidden />, t('nav.recipes'))}
        {item('skills', <Sparkles size={15} aria-hidden />, t('nav.skills'))}
      </ul>

      <div className="sidebar-foot">
        <ul className="nav-list">{item('settings', <SettingsIcon size={15} aria-hidden />, t('nav.settings'))}</ul>
      </div>
      {add.dialog}
    </nav>
  )
}
