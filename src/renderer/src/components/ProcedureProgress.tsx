import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronRight, Circle, Loader2 } from 'lucide-react'
import { call, on } from '../api'
import { attempt } from '../lib'
import { setState } from '../store'
import type { ProcedureRun, Task } from '../../../shared/types'
import { Button, ModelName } from './ui'
import { StepModelLabel } from './procedureParts'

/** "Paso 2 de 5 · Plan": dónde va el procedimiento y, si espera, el botón para seguir. */
export function ProcedureProgress({ task }: { task: Task }) {
  const { t } = useTranslation()
  const [run, setRun] = useState<ProcedureRun | null>(null)
  const [busy, setBusy] = useState<'continue' | 'stop' | null>(null)

  useEffect(() => {
    if (run) setState((s) => ({ procedureRuns: { ...s.procedureRuns, [task.id]: run.status } }))
  }, [run, task.id])

  useEffect(() => {
    let live = true
    void call<ProcedureRun | null>('procedures:status', { taskId: task.id }).then((r) => live && setRun(r))
    const off = on<{ taskId: string; run: ProcedureRun }>('procedure:changed', (e) => e.taskId === task.id && setRun(e.run))
    return () => {
      live = false
      off()
    }
  }, [task.id])

  if (!run) return null
  const act = async (kind: 'continue' | 'stop') => {
    setBusy(kind)
    await attempt(() => call(kind === 'continue' ? 'procedures:continue' : 'procedures:stop', { taskId: task.id }), { retry: false })
    setBusy(null)
  }
  const working = run.status === 'running'
  const current = run.steps[run.step]
  const next = run.steps[run.step + 1]
  return (
    <div className="procedure-progress" role="status" aria-label={t('procedures.progressLabel')}>
      <strong className="truncate">{run.name}</strong>
      <span className="muted small">{t('procedures.stepOf', { step: run.step + 1, total: run.steps.length })}</span>
      <ol className="rp-steps">
        {run.steps.map((n, i) => {
          const state = i < run.step || (i === run.step && (run.status === 'done' || run.status === 'approval')) ? 'done' : i === run.step && working ? 'current' : 'todo'
          return (
            <li key={n.id} className={`rp-step ${state}`} aria-current={i === run.step ? 'step' : undefined}>
              {i > 0 && <ChevronRight size={12} aria-hidden className="muted" />}
              {state === 'done' ? <Check size={13} aria-hidden /> : state === 'current' ? <Loader2 size={13} className="spin" aria-hidden /> : <Circle size={11} aria-hidden />}
              {n.name}
            </li>
          )
        })}
      </ol>
      <div className="rp-actions">
        {run.status === 'approval' && next && (
          <>
            <span className="muted small rp-next">
              {t('procedures.next', { step: next.name })} <StepModelLabel model={next.model} />
            </span>
            <Button variant="ghost" busy={busy === 'stop'} onClick={() => void act('stop')}>
              {t('procedures.stopHere')}
            </Button>
            <Button variant="primary" busy={busy === 'continue'} onClick={() => void act('continue')}>
              {t('procedures.approveContinue')}
            </Button>
          </>
        )}
        {working && current && <ModelName model={{ provider: task.provider, model: task.model, effort: task.effort }} />}
        {run.status === 'done' && <span className="muted small">{t('procedures.done')}</span>}
        {run.status === 'stopped' && <span className="muted small">{t('procedures.stopped')}</span>}
      </div>
    </div>
  )
}
