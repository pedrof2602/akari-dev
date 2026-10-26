import { Fragment, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Check, Circle, Hand, Loader2, Workflow } from 'lucide-react'
import { call } from '../api'
import { attempt } from '../lib'
import { openTask, setState, useStore } from '../store'
import type { FlowRun, StageAttempt, Verdict } from '../../../shared/flows'
import type { ModelChoice, Task } from '../../../shared/types'
import { Button, Confirm, Dialog, Spinner } from './ui'
import { ModelPicker } from './ModelPicker'
import { BotIcon } from './botParts'
import { Learnings } from './Learnings'
import { MemoryChanges } from './MemoryChanges'
import { useFlowRun } from './flowParts'

type Act = { action: 'approve' | 'retry' | 'cancel'; carry?: string } | { action: 'verdict'; verdict: Verdict }

/** Lo que muestra la tarea del flujo: en qué etapa va, qué entregó cada una y, si está esperándote, qué podés hacer. */
export function FlowRunView({ task }: { task: Task }) {
  const { t } = useTranslation()
  const run = useFlowRun(task.id)
  const tasks = useStore((s) => s.tasks)
  const [busy, setBusy] = useState<string | null>(null)
  const [carry, setCarry] = useState<{ text: string; action: 'approve' | 'retry' } | null>(null)
  const [switching, setSwitching] = useState<ModelChoice | null>(null)
  const [cancelling, setCancelling] = useState(false)
  if (!run) return <div className="center pad"><Spinner /></div>

  const act = async (key: string, a: Act) => {
    setBusy(key)
    await attempt(() => call('flows:act', { taskId: task.id, ...a }), { retry: false })
    setBusy(null)
  }
  const cur = run.stages[run.stage]
  const curTask = run.attempts.at(-1) ? tasks[run.attempts.at(-1)!.taskId] : undefined
  // Flujo en curso y la etapa en Revisión: su procedimiento espera "Aprobar y continuar" adentro.
  const waitingInside = run.status === 'running' && curTask?.status === 'ready' && curTask.procedureId != null
  const reason = run.pause?.reason
  const cancel = (
    <Button variant="ghost" onClick={() => setCancelling(true)}>
      {t('flows.cancel')}
    </Button>
  )
  const total = run.attempts.reduce((n, a) => n + (tasks[a.taskId]?.costUsd ?? 0), 0)

  const banner = (() => {
    if (run.status === 'done' || run.status === 'cancelled')
      return (
        <div className="banner banner-info" role="status">
          <span>{t(run.status === 'done' ? 'flows.doneNote' : 'flows.cancelledNote')}</span>
          <Button variant="primary" onClick={() => setState({ detailMode: 'review' })}>
            {t('flows.review')}
          </Button>
        </div>
      )
    if (run.status !== 'paused' && run.status !== 'failed') return null
    const msg = t(`flows.pause.${reason}`, { stage: cur ? `${cur.botName} · ${cur.procedureName}` : '', detail: errorDetail(t, run.pause?.detail), max: run.maxLoops })
    const danger = run.status === 'failed'
    return (
      <div className={`banner ${danger ? 'banner-danger' : 'banner-warning'}`} role="alert">
        <span>{msg}</span>
        <div className="row wrap">
          {reason === 'approval' && (
            <>
              <Button variant="primary" busy={busy === 'approve'} onClick={() => void act('approve', { action: 'approve' })}>
                {t('flows.approve')}
              </Button>
              <Button onClick={() => setCarry({ text: run.carry, action: 'approve' })}>{t('flows.editCarry')}</Button>
            </>
          )}
          {(reason === 'loop_limit' || reason === 'needs_fixes') && (
            <>
              <Button variant="primary" busy={busy === 'approve'} onClick={() => void act('approve', { action: 'approve' })}>
                {t('flows.continueAnyway')}
              </Button>
              <Button onClick={() => setCarry({ text: run.carry, action: 'approve' })}>{t('flows.editCarry')}</Button>
            </>
          )}
          {reason === 'needs_you' && (
            <Button variant="primary" busy={busy === 'retry'} onClick={() => void act('retry', { action: 'retry' })}>
              {t('flows.startStage')}
            </Button>
          )}
          {reason === 'bad_verdict' && (
            <>
              <Button variant="primary" busy={busy === 'retry'} onClick={() => void act('retry', { action: 'retry' })}>
                {t('flows.ask')}
              </Button>
              {(['listo', 'necesita_arreglos', 'bloqueado'] as const).map((v) => (
                <Button key={v} busy={busy === v} onClick={() => void act(v, { action: 'verdict', verdict: v })}>
                  {t(`flows.verdict.${v}`)}
                </Button>
              ))}
            </>
          )}
          {(reason === 'budget' || reason === 'error' || reason === 'no_quota' || reason === 'timeout' || reason === 'blocked') && (
            <Button variant="primary" busy={busy === 'retry'} onClick={() => void act('retry', { action: 'retry' })}>
              {t('flows.retry')}
            </Button>
          )}
          {reason === 'blocked' && <Button onClick={() => setCarry({ text: run.attempts.at(-1)?.input ?? '', action: 'retry' })}>{t('flows.editCarry')}</Button>}
          {(reason === 'error' || reason === 'no_quota' || reason === 'timeout') && curTask && (
            <Button onClick={() => setSwitching({ provider: curTask.provider, model: curTask.model, effort: curTask.effort })}>{t('flows.switchModel')}</Button>
          )}
          {curTask && reason !== 'needs_you' && run.status === 'failed' && (
            <Button variant="ghost" onClick={() => openTask(curTask.id)}>
              {t('flows.openStage')}
            </Button>
          )}
          {cancel}
        </div>
      </div>
    )
  })()

  return (
    <div className="flow-run">
      <div className="flow-run-head" role="status" aria-label={t('flows.progressLabel')}>
        <Workflow size={16} aria-hidden />
        <strong className="truncate">{run.name}</strong>
        <span className={`chip flow-status-${run.status}`}>{t(`flows.status.${run.status}`)}</span>
        <span className="muted small">{t('flows.stageOf', { n: Math.min(run.stage + 1, run.stages.length), total: run.stages.length })}</span>
        {Object.keys(run.loops).length > 0 && <span className="muted small">{t('flows.loops', { n: Math.max(...Object.values(run.loops)), max: run.maxLoops })}</span>}
        {total > 0 && <span className="muted small">{t('flows.totalCost', { usd: total.toFixed(3) })}</span>}
        {run.status === 'running' && <span className="flow-run-cancel">{cancel}</span>}
      </div>
      {banner}
      {run.status === 'running' && curTask?.status === 'needs_approval' && (
        <div className="banner banner-warning" role="alert">
          <span>{t('flows.stageAsks', { stage: cur ? cur.botName : '' })}</span>
          <Button variant="primary" onClick={() => openTask(curTask.id)}>
            {t('flows.openStage')}
          </Button>
        </div>
      )}
      {waitingInside && curTask && (
        <div className="banner banner-info" role="status">
          <span>{t('flows.stageWaitsApproval')}</span>
          <Button variant="primary" onClick={() => openTask(curTask.id)}>
            {t('flows.openStage')}
          </Button>
        </div>
      )}
      <ol className="flow-stages">
        {run.attempts.map((a, i) => (
          <AttemptRow key={`${a.taskId}-${i}`} run={run} a={a} live={i === run.attempts.length - 1 && run.status === 'running'} task={tasks[a.taskId]} />
        ))}
        {run.stages.slice(nextIndex(run)).map((s, i) => (
          <li key={`todo-${s.id}-${i}`} className="flow-stage todo">
            <Circle size={12} aria-hidden className="muted" />
            <BotIcon name={s.botIcon} size={13} />
            <span>
              <strong>{s.botName}</strong> <span className="muted">· {s.procedureName}</span>
            </span>
            <span className="muted small">{t('flows.stageState.todo')}</span>
          </li>
        ))}
      </ol>
      {carry && (
        <Dialog
          title={t('flows.carryTitle')}
          wide
          onClose={() => setCarry(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setCarry(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  void act(carry.action, { action: carry.action, carry: carry.text })
                  setCarry(null)
                }}
              >
                {t(carry.action === 'approve' ? 'flows.approve' : 'flows.retry')}
              </Button>
            </>
          }
        >
          <p className="muted small">{t('flows.carryHint', { resultado_anterior: '{{resultado_anterior}}' })}</p>
          <textarea className="input mono" rows={14} data-autofocus value={carry.text} onChange={(e) => setCarry({ ...carry, text: e.target.value })} />
        </Dialog>
      )}
      {switching && curTask && (
        <Dialog
          title={t('detail.switchModelTitle')}
          onClose={() => setSwitching(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setSwitching(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  void attempt(() => call('flows:switchModel', { taskId: task.id, model: switching }), { retry: false })
                  setSwitching(null)
                }}
              >
                {t('detail.switchModelConfirm')}
              </Button>
            </>
          }
        >
          <p>{t('detail.switchModelBody')}</p>
          <ModelPicker value={switching} onChange={setSwitching} label={t('composer.modelLabel')} />
        </Dialog>
      )}
      {cancelling && (
        <Confirm
          title={t('flows.cancelTitle')}
          body={<p>{t('flows.cancelBody')}</p>}
          confirmLabel={t('flows.cancelConfirm')}
          danger
          busy={busy === 'cancel'}
          onClose={() => setCancelling(false)}
          onConfirm={async () => {
            await act('cancel', { action: 'cancel' })
            setCancelling(false)
          }}
        />
      )}
    </div>
  )
}

/** Las etapas que todavía no corrieron (después de la actual). */
const nextIndex = (run: FlowRun) => (run.status === 'done' || run.status === 'cancelled' ? run.stages.length : run.attempts.length ? run.stage + 1 : 0)

function errorDetail(t: (k: string, o?: Record<string, unknown>) => string, detail?: string): string {
  if (!detail) return ''
  return t(`failure.${detail}`, { defaultValue: t(`errors.${detail}`, { defaultValue: detail, detail: '' }) })
}

function AttemptRow({ run, a, live, task }: { run: FlowRun; a: StageAttempt; live: boolean; task: Task | undefined }) {
  const { t } = useTranslation()
  const s = run.stages[a.stage]!
  const failed = !live && !a.result && (run.status === 'failed' || run.status === 'paused')
  // Preparada (la lanzás vos), pidiendo permiso, o en Revisión con el flujo en curso: su procedimiento te espera.
  const waiting = task?.status === 'prepared' || (live && (task?.status === 'needs_approval' || task?.status === 'ready'))
  const state = a.result ? 'done' : waiting ? 'waiting' : failed ? 'failed' : live ? 'running' : 'done'
  return (
    <li className={`flow-stage ${state}`} aria-current={live || undefined}>
      {state === 'done' ? <Check size={13} aria-hidden /> : state === 'running' ? <Loader2 size={13} className="spin" aria-hidden /> : state === 'waiting' ? <Hand size={13} aria-hidden /> : <AlertTriangle size={13} aria-hidden />}
      <BotIcon name={s.botIcon} size={13} />
      <span className="flow-stage-main">
        <span>
          <strong>{s.botName}</strong> <span className="muted">· {s.procedureName}</span>
          {a.result && <span className={`chip verdict-${a.result.verdict ?? 'none'}`}>{t(`flows.verdict.${a.result.verdict ?? 'none'}`)}</span>}
          {!a.result && <span className="muted small"> · {t(`flows.stageState.${state}`)}</span>}
        </span>
        {a.result?.summary && <span className="small">{a.result.summary}</span>}
        {a.result?.notes && <span className="muted small">{a.result.notes}</span>}
        <span className="muted small">
          {a.result && t('flows.files', { count: a.result.files.length })}
          {task && task.costUsd > 0 && ` · ${t('flows.cost', { usd: task.costUsd.toFixed(3) })}`}
        </span>
      </span>
      {task && (
        <Button variant="ghost" onClick={() => openTask(task.id)}>
          {t('flows.openStage')}
        </Button>
      )}
    </li>
  )
}

/** En la Revisión de un flujo: qué hizo cada etapa (bot, veredicto, costo) y los aprendizajes de cada una. */
export function FlowReviewSummary({ task }: { task: Task }) {
  const { t } = useTranslation()
  const run = useFlowRun(task.id)
  const tasks = useStore((s) => s.tasks)
  if (!run) return null
  return (
    <section className="summary" aria-labelledby={`flow-sum-${task.id}`}>
      <h2 id={`flow-sum-${task.id}`} className="section-title">
        <Workflow size={15} aria-hidden /> {t('flows.reviewStages')}
      </h2>
      <ol className="flow-stages">
        {run.attempts.map((a, i) => (
          <AttemptRow key={`${a.taskId}-${i}`} run={run} a={a} live={false} task={tasks[a.taskId]} />
        ))}
      </ol>
      {[...new Set(run.attempts.map((a) => a.taskId))].map((id) =>
        tasks[id] ? (
          <Fragment key={id}>
            <Learnings task={tasks[id]!} />
            <MemoryChanges task={tasks[id]!} />
          </Fragment>
        ) : null
      )}
    </section>
  )
}

/** En una etapa: de qué flujo es y cómo volver a él. */
export function FlowStageNote({ task }: { task: Task }) {
  const { t } = useTranslation()
  const run = useFlowRun(task.id)
  if (!run) return null
  const s = run.stages[task.flowStage!]
  return (
    <div className="banner banner-info" role="note">
      <span>
        <Workflow size={14} aria-hidden /> {run.name} · {t('flows.stageOf', { n: task.flowStage! + 1, total: run.stages.length })}
        {s && ` · ${s.botName}`}
      </span>
      <Button variant="ghost" onClick={() => openTask(run.taskId)}>
        {t('flows.openFlow')}
      </Button>
    </div>
  )
}
