import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MoreHorizontal, Trash2 } from 'lucide-react'
import { call, on } from '../api'
import { attempt } from '../lib'
import { useStore } from '../store'
import type { Procedure, Routine } from '../../../shared/types'
import { Menu } from './ui'
import { useTriggerSummary } from './botParts'

/** Rutinas de la versión anterior que no pasaron a ser bots (por ejemplo las encadenadas): se listan y siguen como estaban. */
export function LegacyRoutines() {
  const { t } = useTranslation()
  const projects = useStore((s) => s.projects)
  const [routines, setRoutines] = useState<Routine[]>([])
  const [procedures, setProcedures] = useState<Procedure[]>([])
  const load = useCallback(async () => {
    setRoutines(((await attempt(() => call<Routine[]>('routines:list'), { retry: false })) ?? []).filter((r) => !r.botId))
    setProcedures((await attempt(() => call<Procedure[]>('procedures:list', {}), { retry: false })) ?? [])
  }, [])
  useEffect(() => {
    void load()
    return on('routines:changed', () => void load())
  }, [load])
  const name = (id: string) => {
    return procedures.find((x) => x.id === id)?.name ?? '—'
  }
  const summary = useTriggerSummary(name)
  if (!routines.length) return null

  return (
    <section className="stack legacy" aria-labelledby="legacy-title">
      <h2 id="legacy-title" className="section-title">
        {t('bots.legacy.title')}
      </h2>
      <p className="muted small">{t('bots.legacy.body')}</p>
      <ul className="plain-list">
        {routines.map((r) => (
          <li key={r.id} className="history-row">
            <span className="stack tight">
              <strong>
                {name(r.procedureId)} · {summary(r.trigger)}
              </strong>
              <span className="muted small">
                {projects.find((p) => p.id === r.projectId)?.name ?? '—'} · {t(r.trigger.kind === 'after' ? 'bots.legacy.reasonAfter' : 'bots.legacy.reasonOther')}
              </span>
              {r.lastError && <span className="small routine-error">{t('routines.lastError', { error: t(`errors.${r.lastError}`, { defaultValue: r.lastError, detail: '' }) })}</span>}
            </span>
            <span className="row">
              <label className="switch">
                <input
                  type="checkbox"
                  role="switch"
                  checked={r.enabled}
                  onChange={(e) => void attempt(() => call('routines:save', { id: r.id, procedureId: r.procedureId, projectId: r.projectId, goal: r.goal, trigger: r.trigger, enabled: e.target.checked })).then(load)}
                />
                <span className="switch-track" aria-hidden />
                <span className="sr-only">{t('routines.enabledNamed', { name: summary(r.trigger) })}</span>
              </label>
              <Menu
                label={`${t('common.moreOptions')}: ${summary(r.trigger)}`}
                trigger={<MoreHorizontal size={16} aria-hidden />}
                items={[{ label: t('bots.legacy.delete'), icon: <Trash2 size={15} />, danger: true, onSelect: () => void attempt(() => call('routines:delete', { id: r.id })).then(load) }]}
              />
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
