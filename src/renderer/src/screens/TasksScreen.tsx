import { useTranslation } from 'react-i18next'
import { FolderPlus } from 'lucide-react'
import { useStore } from '../store'
import { Composer } from '../components/Composer'
import { TaskList } from '../components/TaskList'
import { TaskDetail } from '../components/TaskDetail'
import { EmptyState } from '../components/ui'
import { useAddProject } from '../components/AddProject'

export function TasksScreen() {
  const { t } = useTranslation()
  const view = useStore((s) => s.view)
  const selected = useStore((s) => s.selectedTaskId)
  const task = useStore((s) => (s.selectedTaskId ? s.tasks[s.selectedTaskId] : undefined))
  const project = useStore((s) => s.projects.find((p) => p.id === s.projectId))
  const add = useAddProject()

  if (!project) {
    return (
      <div className="screen center">
        <EmptyState
          icon={<FolderPlus size={24} />}
          title={t('main.noProjectTitle')}
          body={t('main.noProjectBody')}
          action={
            <button type="button" className="btn btn-primary" onClick={() => void add.start()}>
              {t('main.pickFolder')}
            </button>
          }
        />
        {add.dialog}
      </div>
    )
  }

  if (selected && task) {
    return (
      <div className="split">
        <aside className="list-pane" aria-label={t(`nav.${view === 'settings' ? 'active' : view}`)}>
          <header className="pane-head">
            <h1 className="pane-title">{project.name}</h1>
          </header>
          <TaskList compact />
        </aside>
        <TaskDetail key={task.id} task={task} />
      </div>
    )
  }

  return (
    <div className="screen">
      <header className="screen-head">
        <h1>{view === 'active' ? project.name : t(`nav.${view}`)}</h1>
        {view === 'active' && <p className="muted mono small">{project.path}</p>}
      </header>
      {view === 'active' && <Composer />}
      <section aria-label={t(`nav.${view}`)} className="list-section">
        {view === 'active' && <h2 className="section-title">{t('nav.active')}</h2>}
        <TaskList />
      </section>
    </div>
  )
}
