import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, TriangleAlert } from 'lucide-react'
import { call, on } from '../api'
import { attempt, errorText, newId } from '../lib'
import { openTask, upsertTask, useStore } from '../store'
import type { Bot } from '../../../shared/bots'
import type { Flow, FlowRun, FlowStage } from '../../../shared/flows'
import type { Procedure, Task } from '../../../shared/types'
import { Button, Dialog } from './ui'
import { PopUp } from './PopUp'
import { BotIcon, useBots } from './botParts'

export function useFlows(): { flows: Flow[] | null; reload: () => Promise<void> } {
  const [flows, setFlows] = useState<Flow[] | null>(null)
  const reload = useCallback(async () => setFlows((await attempt(() => call<Flow[]>('flows:list'), { retry: false })) ?? []), [])
  useEffect(() => void reload(), [reload])
  return { flows, reload }
}

/** Bots y sus procedimientos: lo que se puede poner en una etapa. */
export function useStageOptions(): { bots: Bot[] | null; procedures: Procedure[]; reload: () => Promise<void> } {
  const { bots } = useBots()
  const [procedures, setProcedures] = useState<Procedure[]>([])
  const reload = useCallback(async () => setProcedures((await attempt(() => call<Procedure[]>('procedures:list', {}), { retry: false })) ?? []), [])
  useEffect(() => {
    void reload()
    return on('bots:changed', () => void reload())
  }, [reload])
  return { bots, procedures, reload }
}

/** Una etapa apunta a un bot y a un procedimiento suyo que siguen existiendo. */
export const stageOk = (s: FlowStage, bots: Bot[], procedures: Procedure[]) => bots.some((b) => b.id === s.botId) && procedures.some((p) => p.id === s.procedureId && p.botId === s.botId)

/** "Dev → Tester → Revisor": la cadena de una tarjeta. */
export function StageChain({ flow, bots, procedures }: { flow: Flow; bots: Bot[]; procedures: Procedure[] }) {
  const { t } = useTranslation()
  return (
    <ol className="steps-inline" aria-label={t('flows.stagesOf', { name: flow.name })}>
      {flow.stages.map((s, i) => {
        const bot = bots.find((b) => b.id === s.botId)
        const ok = stageOk(s, bots, procedures)
        return (
          <li key={s.id} className="row">
            {i > 0 && <ChevronRight size={12} aria-hidden className="muted" />}
            {ok && bot ? <BotIcon name={bot.icon} size={13} /> : <TriangleAlert size={13} aria-hidden className="warn-icon" />}
            {ok && bot ? bot.name : t('flows.stageMissing')}
          </li>
        )
      })}
    </ol>
  )
}

/** "Ejecutar": pide el objetivo (y el proyecto) y abre la tarea del flujo. */
export function FlowRunDialog({ flow, onClose }: { flow: Flow; onClose: () => void }) {
  const { t } = useTranslation()
  // El selector devuelve el arreglo del store tal cual (uno nuevo en cada lectura haría renderizar sin fin).
  const all = useStore((s) => s.projects)
  const projects = all.filter((p) => p.kind === 'git')
  const current = useStore((s) => s.projectId)
  const [projectId, setProjectId] = useState(projects.find((p) => p.id === current)?.id ?? projects[0]?.id ?? '')
  const [goal, setGoal] = useState('')
  const [busy, setBusy] = useState(false)
  const [id] = useState(newId)
  const [err, setErr] = useState<string | null>(null)
  const start = async () => {
    if (!goal.trim() || !projectId) return
    setBusy(true)
    setErr(null)
    try {
      const task = await call<Task>('flows:run', { id, flowId: flow.id, projectId, goal })
      upsertTask(task)
      onClose()
      openTask(task.id)
    } catch (e) {
      setErr(errorText(e).text)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      title={t('flows.runTitle', { name: flow.name })}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" busy={busy} disabled={!goal.trim() || !projectId} onClick={() => void start()}>
            {t('flows.start')}
          </Button>
        </>
      }
    >
      <label className="stack">
        <span>{t('flows.goal')}</span>
        <textarea
          className="input"
          rows={4}
          data-autofocus
          value={goal}
          placeholder={t('flows.goalPlaceholder')}
          onChange={(e) => setGoal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              void start()
            }
          }}
        />
      </label>
      {projects.length > 1 && (
        <div className="field-inline">
          <span>{t('flows.project')}</span>
          <PopUp label={t('flows.project')} value={projectId} onChange={setProjectId} options={projects.map((p) => ({ value: p.id, label: p.name }))} />
        </div>
      )}
      {!projects.length && <p className="callout callout-info">{t('errors.flow_needs_git')}</p>}
      <p className="muted small">{t('flows.subscriptionNote')}</p>
      {err && (
        <p className="field-error" role="alert">
          {err}
        </p>
      )}
    </Dialog>
  )
}

/** La ejecución de un flujo de una tarea (la del flujo o una etapa), al día con lo que avisa el principal. */
export function useFlowRun(taskId: string): FlowRun | null {
  const [run, setRun] = useState<FlowRun | null>(null)
  useEffect(() => {
    let live = true
    void call<FlowRun | null>('flows:status', { taskId }).then((r) => live && setRun(r)).catch(() => undefined)
    const off = on<FlowRun>('flow:changed', (r) => {
      if (r.taskId === taskId || r.attempts.some((a) => a.taskId === taskId)) setRun(r)
    })
    return () => {
      live = false
      off()
    }
  }, [taskId])
  return run
}
