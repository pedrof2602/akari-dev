import { useTranslation } from 'react-i18next'
import { FolderPlus, ListTodo, Plus } from 'lucide-react'
import { setState, useStore } from '../store'
import { Composer } from '../components/Composer'
import { TaskList } from '../components/TaskList'
import { TaskDetail } from '../components/TaskDetail'
import { Button, EmptyState } from '../components/ui'
import { useAddProject } from '../components/AddProject'
import { Resizer, Toolbar } from '../components/chrome'
import { GlobalUsageFooter } from '../components/UsageBadge'

/** Tres columnas como Mail o Notas (HIG "Split views"): barra lateral, lista de tareas y detalle. */
export function TasksScreen() {
  const { t } = useTranslation()
  const view = useStore((s) => s.view)
  const selected = useStore((s) => s.selectedTaskId)
  const task = useStore((s) => (s.selectedTaskId ? s.tasks[s.selectedTaskId] : undefined))
  const project = useStore((s) => s.projects.find((p) => p.id === s.projectId))
  const listWidth = useStore((s) => s.settings.listWidth)
  const add = useAddProject()
  const title = t(`nav.${view === 'review' || view === 'history' ? view : 'active'}`)

  if (!project) {
    return (
      <div className="screen-frame">
        <Toolbar title={title} />
        <div className="screen center">
          <EmptyState
            icon={<FolderPlus size={24} />}
            title={t('main.noProjectTitle')}
            body={t('main.noProjectBody')}
            action={
              <Button variant="primary" onClick={() => void add.start()}>
                {t('main.pickFolder')}
              </Button>
            }
          />
          {add.dialog}
        </div>
      </div>
    )
  }

  const newTask = () => setState((s) => ({ view: 'active', selectedTaskId: null, composerFocus: s.composerFocus + 1 }))
  return (
    <div className="screen-frame">
      <Toolbar title={title} subtitle={project.name}>
        <Button variant="primary" icon={<Plus size={15} aria-hidden />} onClick={newTask} title={`${t('main.newTask')} (Ctrl+N)`}>
          {t('main.newTask')}
        </Button>
      </Toolbar>
      <div className="columns" style={{ '--list-width': `${listWidth}px` } as React.CSSProperties}>
        <section className="list-col" aria-label={title}>
          <TaskList compact />
          <Resizer setting="listWidth" min={240} max={480} fallback={300} label={t('window.resizeList')} />
        </section>
        <section className="detail-col">
          {selected && task ? (
            <TaskDetail key={task.id} task={task} />
          ) : view === 'active' ? (
            <div className="composer-pane">
              <Composer />
            </div>
          ) : (
            <EmptyState icon={<ListTodo size={24} />} title={t('main.pickTaskTitle')} body={t('main.pickTaskBody')} />
          )}
        </section>
      </div>
      {!(selected && task) && <GlobalUsageFooter />}
    </div>
  )
}
