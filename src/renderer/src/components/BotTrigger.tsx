import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import { call } from '../api'
import { attempt } from '../lib'
import { toast, useStore } from '../store'
import { nextRuns } from '../../../shared/routines'
import { runsInTerminal, type ModelChoice, type Procedure, type Routine, type RoutineTrigger } from '../../../shared/types'
import { Button } from './ui'
import { PopUp } from './PopUp'

// Lunes primero; los números son los de `Date.getDay` (0 = domingo).
const WEEK = [1, 2, 3, 4, 5, 6, 0]
type Kind = 'at' | 'every' | 'github'

/** La rutina (disparador opcional) de un bot: horario simple, cada tantas horas, o GitHub por sondeo con `gh`. */
export function BotTrigger({ botId, projectId, procedures, routine, mode, onChanged }: { botId: string; projectId: string | null; procedures: Procedure[]; routine: Routine | null; mode: ModelChoice; onChanged: () => Promise<void> }) {
  const { t, i18n } = useTranslation()
  const projects = useStore((s) => s.projects)
  const current = useStore((s) => s.projectId)
  const g = routine?.trigger
  const [project, setProject] = useState(routine?.projectId ?? projectId ?? current ?? projects[0]?.id ?? '')
  const [procedureId, setProcedureId] = useState(routine?.procedureId ?? procedures[0]?.id ?? '')
  const [goal, setGoal] = useState(routine?.goal ?? '')
  const [enabled, setEnabled] = useState(routine?.enabled ?? true)
  const [kind, setKind] = useState<Kind>(g?.kind === 'every' || g?.kind === 'github' ? g.kind : 'at')
  const [days, setDays] = useState(g?.kind === 'at' ? g.days : [1, 2, 3, 4, 5])
  const [at, setAt] = useState(g?.kind === 'at' ? g.at : '09:00')
  const [hours, setHours] = useState(g?.kind === 'every' ? g.hours : 6)
  const [event, setEvent] = useState<'issue_label' | 'pr_opened' | 'pr_updated'>(g?.kind === 'github' ? g.event : 'issue_label')
  const [label, setLabel] = useState(g?.kind === 'github' ? (g.label ?? '') : '')
  const [busy, setBusy] = useState(false)
  const day = (d: number, style: 'narrow' | 'long') => new Date(2024, 0, 7 + d).toLocaleDateString(i18n.language, { weekday: style })

  const trigger: RoutineTrigger = kind === 'at' ? { kind, days, at } : kind === 'every' ? { kind, hours } : { kind, event, ...(event === 'issue_label' ? { label: label.trim() } : {}) }
  const valid = !!project && !!procedureId && !!goal.trim() && (kind !== 'at' || (days.length > 0 && !!at)) && (kind !== 'every' || (hours >= 1 && hours <= 168)) && (kind !== 'github' || event !== 'issue_label' || !!label.trim())
  // Vista previa de las próximas ejecuciones (sin cron crudo).
  const preview = useMemo(() => (valid ? nextRuns(trigger, Date.now(), 5, routine?.lastRunAt ?? undefined) : []), [valid, kind, days, at, hours, routine?.lastRunAt]) // eslint-disable-line react-hooks/exhaustive-deps
  const fmt = (ts: number) => new Date(ts).toLocaleString(i18n.language, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const claudeMode = runsInTerminal(mode.provider)

  const save = async () => {
    setBusy(true)
    const ok = await attempt(() => call('bots:setTrigger', { botId, trigger: { projectId: project, procedureId, goal, trigger, enabled } }), { retry: false })
    setBusy(false)
    if (ok !== undefined) {
      toast({ kind: 'success', text: t('bots.trigger.saved') })
      await onChanged()
    }
  }
  const remove = async () => {
    await attempt(() => call('bots:setTrigger', { botId, trigger: null }), { retry: false })
    await onChanged()
  }

  if (procedures.length === 0) {
    return (
      <section className="stack" aria-label={t('bots.trigger.title')}>
        <h2 className="section-title">{t('bots.trigger.title')}</h2>
        <p className="muted small">{t('bots.trigger.needProcedure')}</p>
      </section>
    )
  }

  return (
    <section className="stack" aria-label={t('bots.trigger.title')}>
      <div className="row-between">
        <h2 className="section-title">{t('bots.trigger.title')}</h2>
        {routine && (
          <label className="switch">
            <input type="checkbox" role="switch" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            <span className="switch-track" aria-hidden />
            <span className="sr-only">{t('bots.trigger.enabled')}</span>
          </label>
        )}
      </div>
      <p className="muted small">{t('bots.trigger.intro')}</p>
      {claudeMode && (
        <p className="callout callout-info" role="note">
          {t('bots.trigger.prepareNote')}
        </p>
      )}
      {routine?.lastError && <p className="small routine-error">{t('routines.lastError', { error: t(`errors.${routine.lastError}`, { defaultValue: routine.lastError, detail: '' }) })}</p>}
      {!routine?.botId && null}
      <div className="field-inline">
        <span>{t('routines.project')}</span>
        <PopUp label={t('routines.project')} value={project} onChange={setProject} options={projects.filter((p) => !projectId || p.id === projectId).map((p) => ({ value: p.id, label: p.name }))} />
      </div>
      <div className="field-inline">
        <span>{t('bots.trigger.procedure')}</span>
        <PopUp label={t('bots.trigger.procedure')} value={procedureId} onChange={setProcedureId} options={procedures.map((r) => ({ value: r.id, label: r.name }))} />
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
            { value: 'github', label: t('bots.trigger.kindGithub') }
          ]}
        />
      </div>
      {kind === 'at' && (
        <>
          <div className="row" role="group" aria-label={t('routines.days')}>
            {WEEK.map((d) => (
              <button key={d} type="button" className={`day-btn ${days.includes(d) ? 'on' : ''}`} aria-pressed={days.includes(d)} aria-label={day(d, 'long')} title={day(d, 'long')} onClick={() => setDays((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d]))}>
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
          <input className="input narrow" type="number" min={1} max={168} value={hours} onChange={(e) => setHours(Math.round(Number(e.target.value)))} />
        </label>
      )}
      {kind === 'github' && (
        <>
          <div className="field-inline">
            <span>{t('bots.trigger.event')}</span>
            <PopUp
              label={t('bots.trigger.event')}
              value={event}
              onChange={setEvent}
              options={[
                { value: 'issue_label', label: t('bots.trigger.event_issue_label') },
                { value: 'pr_opened', label: t('bots.trigger.event_pr_opened') },
                { value: 'pr_updated', label: t('bots.trigger.event_pr_updated') }
              ]}
            />
          </div>
          {event === 'issue_label' && (
            <label className="field-inline">
              <span>{t('bots.trigger.label')}</span>
              <input className="input" value={label} maxLength={100} onChange={(e) => setLabel(e.target.value)} />
            </label>
          )}
          <p className="muted small">{t('bots.trigger.githubNote')}</p>
        </>
      )}
      {kind !== 'github' && preview.length > 0 && (
        <div>
          <h3 className="small">{t('bots.trigger.next')}</h3>
          <ol className="plain-list small">
            {preview.map((ts) => (
              <li key={ts}>{fmt(ts)}</li>
            ))}
          </ol>
        </div>
      )}
      <p className="muted small">{t('routines.openNote')}</p>
      <div className="row">
        <Button variant="primary" busy={busy} disabled={!valid} onClick={() => void save()}>
          {t('bots.trigger.save')}
        </Button>
        {routine && (
          <Button variant="ghost" icon={<Trash2 size={14} aria-hidden />} onClick={() => void remove()}>
            {t('bots.trigger.remove')}
          </Button>
        )}
      </div>
    </section>
  )
}
