import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronRight, Circle, Loader2 } from 'lucide-react'
import { call, on } from '../api'
import { attempt } from '../lib'
import { setState } from '../store'
import type { RecipeRun, Task } from '../../../shared/types'
import { Button, ModelName } from './ui'
import { StepModelLabel, stepName } from './recipeParts'

/** "Paso 2 de 3 · Construir": dónde va la receta y, si espera, el botón para seguir. */
export function RecipeProgress({ task }: { task: Task }) {
  const { t } = useTranslation()
  const [run, setRun] = useState<RecipeRun | null>(null)
  const [busy, setBusy] = useState<'continue' | 'stop' | null>(null)

  useEffect(() => {
    if (run) setState((s) => ({ recipeRuns: { ...s.recipeRuns, [task.id]: run.status } }))
  }, [run, task.id])

  useEffect(() => {
    let live = true
    void call<RecipeRun | null>('recipes:status', { taskId: task.id }).then((r) => live && setRun(r))
    const off = on<{ taskId: string; run: RecipeRun }>('recipe:changed', (e) => e.taskId === task.id && setRun(e.run))
    return () => {
      live = false
      off()
    }
  }, [task.id])

  if (!run) return null
  const act = async (kind: 'continue' | 'stop') => {
    setBusy(kind)
    await attempt(() => call(kind === 'continue' ? 'recipes:continue' : 'recipes:stop', { taskId: task.id }), { retry: false })
    setBusy(null)
  }
  const working = run.status === 'running'
  const current = run.nodes[run.step]
  const next = run.nodes[run.step + 1]
  return (
    <div className="recipe-progress" role="status" aria-label={t('recipes.progressLabel')}>
      <strong className="truncate">{t(`recipes.builtin.${run.recipeId}`, { defaultValue: run.name })}</strong>
      <span className="muted small">{t('recipes.stepOf', { step: run.step + 1, total: run.nodes.length })}</span>
      <ol className="rp-steps">
        {run.nodes.map((n, i) => {
          const state = i < run.step || (i === run.step && (run.status === 'done' || run.status === 'approval')) ? 'done' : i === run.step && working ? 'current' : 'todo'
          return (
            <li key={n.id} className={`rp-step ${state}`} aria-current={i === run.step ? 'step' : undefined}>
              {i > 0 && <ChevronRight size={12} aria-hidden className="muted" />}
              {state === 'done' ? <Check size={13} aria-hidden /> : state === 'current' ? <Loader2 size={13} className="spin" aria-hidden /> : <Circle size={11} aria-hidden />}
              {stepName(t, run.recipeId, n)}
            </li>
          )
        })}
      </ol>
      <div className="rp-actions">
        {run.status === 'approval' && next && (
          <>
            <span className="muted small rp-next">
              {t('recipes.next', { step: stepName(t, run.recipeId, next) })} <StepModelLabel model={next.model} />
            </span>
            <Button variant="ghost" busy={busy === 'stop'} onClick={() => void act('stop')}>
              {t('recipes.stopHere')}
            </Button>
            <Button variant="primary" busy={busy === 'continue'} onClick={() => void act('continue')}>
              {t('recipes.approveContinue')}
            </Button>
          </>
        )}
        {working && current && <ModelName model={{ provider: task.provider, model: task.model, effort: task.effort }} />}
        {run.status === 'done' && <span className="muted small">{t('recipes.done')}</span>}
        {run.status === 'stopped' && <span className="muted small">{t('recipes.stopped')}</span>}
      </div>
    </div>
  )
}
