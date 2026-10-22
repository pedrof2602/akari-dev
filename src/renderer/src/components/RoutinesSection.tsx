import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Trash2 } from 'lucide-react'
import { call, on } from '../api'
import { attempt } from '../lib'
import { useStore } from '../store'
import { nextAt } from '../../../shared/routines'
import { runsInTerminal, type Recipe, type Routine, type RoutineTrigger } from '../../../shared/types'
import { Button, Dialog } from './ui'
import { PopUp } from './PopUp'
import { recipeName, useStepModel } from './recipeParts'

export function useRoutines(): { routines: Routine[]; reload: () => Promise<void> } {
  const [routines, setRoutines] = useState<Routine[]>([])
  const reload = useCallback(async () => setRoutines((await attempt(() => call<Routine[]>('routines:list'))) ?? []), [])
  useEffect(() => {
    void reload()
    return on('routines:changed', () => void reload())
  }, [reload])
  return { routines, reload }
}

// Lunes primero; los números son los de `Date.getDay` (0 = domingo).
const WEEK = [1, 2, 3, 4, 5, 6, 0]
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6]

function useDay() {
  const lang = useTranslation().i18n.language
  // 7 de enero de 2024 fue domingo.
  return (d: number, style: 'narrow' | 'short' | 'long') => new Date(2024, 0, 7 + d).toLocaleDateString(lang, { weekday: style })
}

function useSummary(recipes: Recipe[]) {
  const { t } = useTranslation()
  const day = useDay()
  return (g: RoutineTrigger) => {
    if (g.kind === 'every') return t('routines.everyN', { n: g.hours })
    if (g.kind === 'after') {
      const r = recipes.find((x) => x.id === g.recipeId)
      return t('routines.afterName', { name: r ? recipeName(t, r) : '—' })
    }
    if (g.kind === 'github') return t(`bots.trigger.github.${g.event}`, { label: g.label ?? '' })
    const days = g.days.length === 7 ? t('routines.everyDay') : WEEK.filter((d) => g.days.includes(d)).map((d) => day(d, 'short')).join(' ')
    return `${days} · ${g.at}`
  }
}

/** "Automatizar": las rutinas de una receta y el botón para sumar otra. */
export function RoutinesSection({ recipe, recipes, routines, reload }: { recipe: Recipe; recipes: Recipe[]; routines: Routine[]; reload: () => Promise<void> }) {
  const { t, i18n } = useTranslation()
  const projects = useStore((s) => s.projects)
  const summary = useSummary(recipes)
  const [editing, setEditing] = useState<Routine | 'new' | null>(null)
  const mine = routines.filter((r) => r.recipeId === recipe.id)
  const when = (ts: number) => new Date(ts).toLocaleString(i18n.language, { weekday: 'short', hour: '2-digit', minute: '2-digit' })

  return (
    <section className="routines" aria-label={t('routines.title', { name: recipeName(t, recipe) })}>
      <div className="row-between">
        <h4>{t('routines.heading')}</h4>
        <Button variant="ghost" icon={<Plus size={14} aria-hidden />} onClick={() => setEditing('new')}>
          {t('routines.add')}
        </Button>
      </div>
      {mine.length === 0 && <p className="muted small">{t('routines.empty')}</p>}
      <ul>
        {mine.map((r) => {
          const next = r.enabled && r.trigger.kind === 'at' ? nextAt(r.trigger.days, r.trigger.at, Date.now()) : null
          return (
            <li key={r.id} className="routine-row">
              <button type="button" className="routine-main" onClick={() => setEditing(r)}>
                <strong>{summary(r.trigger)}</strong>
                <span className="muted small">
                  {projects.find((p) => p.id === r.projectId)?.name ?? '—'}
                  {next ? ` · ${t('routines.next', { when: when(next) })}` : ''}
                </span>
                {r.lastError && <span className="small routine-error">{t('routines.lastError', { error: t(`errors.${r.lastError}`, { defaultValue: r.lastError, detail: '' }) })}</span>}
              </button>
              <label className="switch">
                <input
                  type="checkbox"
                  role="switch"
                  checked={r.enabled}
                  onChange={(e) => void attempt(() => call('routines:save', { ...r, enabled: e.target.checked })).then(reload)}
                />
                <span className="switch-track" aria-hidden />
                <span className="sr-only">{t('routines.enabledNamed', { name: summary(r.trigger) })}</span>
              </label>
            </li>
          )
        })}
      </ul>
      {editing && <RoutineDialog recipe={recipe} recipes={recipes} routine={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={reload} />}
    </section>
  )
}

function RoutineDialog({ recipe, recipes, routine, onClose, onSaved }: { recipe: Recipe; recipes: Recipe[]; routine: Routine | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const { t } = useTranslation()
  const day = useDay()
  const projects = useStore((s) => s.projects)
  const currentProject = useStore((s) => s.projectId)
  const g = routine?.trigger
  const [projectId, setProjectId] = useState(routine?.projectId ?? currentProject ?? projects[0]?.id ?? '')
  const [goal, setGoal] = useState(routine?.goal ?? '')
  const [kind, setKind] = useState<'at' | 'every' | 'after'>(g?.kind === 'every' || g?.kind === 'after' ? g.kind : 'at')
  const [days, setDays] = useState(g?.kind === 'at' ? g.days : ALL_DAYS)
  const [at, setAt] = useState(g?.kind === 'at' ? g.at : '09:00')
  const [hours, setHours] = useState(g?.kind === 'every' ? g.hours : 6)
  const others = recipes.filter((r) => r.id !== recipe.id)
  const [after, setAfter] = useState(g?.kind === 'after' ? g.recipeId : (others[0]?.id ?? ''))
  const [busy, setBusy] = useState(false)
  const firstStep = useStepModel(recipe.nodes[0]!.model)
  const blocked = runsInTerminal(firstStep.provider)

  const trigger: RoutineTrigger = kind === 'at' ? { kind, days, at } : kind === 'every' ? { kind, hours } : { kind, recipeId: after }
  const valid = !!projectId && !!goal.trim() && (kind !== 'at' || (days.length > 0 && !!at)) && (kind !== 'every' || (hours >= 1 && hours <= 168)) && (kind !== 'after' || !!after)

  const save = async () => {
    setBusy(true)
    const ok = await attempt(() => call('routines:save', { id: routine?.id, recipeId: recipe.id, projectId, goal, trigger, enabled: routine?.enabled ?? true }), { retry: false })
    setBusy(false)
    if (ok !== undefined) {
      await onSaved()
      onClose()
    }
  }

  return (
    <Dialog
      title={t('routines.title', { name: recipeName(t, recipe) })}
      onClose={onClose}
      footer={
        <>
          {routine && (
            <Button
              variant="ghost"
              icon={<Trash2 size={14} aria-hidden />}
              onClick={async () => {
                await attempt(() => call('routines:delete', { id: routine.id }))
                await onSaved()
                onClose()
              }}
            >
              {t('routines.delete')}
            </Button>
          )}
          <Button variant="primary" busy={busy} disabled={!valid || blocked} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="stack">
        {blocked && <p className="callout callout-warning" role="alert">{t('routines.claudeFirst')}</p>}
        <div className="field-inline">
          <span>{t('routines.project')}</span>
          <PopUp label={t('routines.project')} value={projectId} onChange={setProjectId} options={projects.map((p) => ({ value: p.id, label: p.name }))} />
        </div>
        <label className="stack">
          <span>{t('routines.goal')}</span>
          <textarea className="input" rows={3} value={goal} onChange={(e) => setGoal(e.target.value)} />
        </label>
        <div className="field-inline">
          <span>{t('routines.when')}</span>
          <PopUp
            label={t('routines.when')}
            value={kind}
            onChange={setKind}
            options={[
              { value: 'at', label: t('routines.kindAt') },
              { value: 'every', label: t('routines.kindEvery') },
              ...(others.length ? [{ value: 'after' as const, label: t('routines.kindAfter') }] : [])
            ]}
          />
        </div>
        {kind === 'at' && (
          <>
            <div className="row" role="group" aria-label={t('routines.days')}>
              {WEEK.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`day-btn ${days.includes(d) ? 'on' : ''}`}
                  aria-pressed={days.includes(d)}
                  aria-label={day(d, 'long')}
                  title={day(d, 'long')}
                  onClick={() => setDays((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d]))}
                >
                  {day(d, 'narrow')}
                </button>
              ))}
            </div>
            <label className="field-inline">
              <span>{t('routines.at')}</span>
              <input className="input" type="time" value={at} onChange={(e) => setAt(e.target.value)} />
            </label>
          </>
        )}
        {kind === 'every' && (
          <label className="field-inline">
            <span>{t('routines.hours')}</span>
            <input className="input" type="number" min={1} max={168} value={hours} onChange={(e) => setHours(Math.round(Number(e.target.value)))} />
          </label>
        )}
        {kind === 'after' && (
          <div className="field-inline">
            <span>{t('routines.afterRecipe')}</span>
            <PopUp label={t('routines.afterRecipe')} value={after} onChange={setAfter} options={others.map((r) => ({ value: r.id, label: recipeName(t, r) }))} />
          </div>
        )}
        <p className="muted small">{t(kind === 'after' ? 'routines.afterNote' : 'routines.openNote')}</p>
      </div>
    </Dialog>
  )
}
