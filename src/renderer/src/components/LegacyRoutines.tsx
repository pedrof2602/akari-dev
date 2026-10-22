import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MoreHorizontal, Trash2 } from 'lucide-react'
import { call, on } from '../api'
import { attempt } from '../lib'
import { useStore } from '../store'
import type { Recipe, Routine } from '../../../shared/types'
import { Menu } from './ui'
import { recipeName } from './recipeParts'
import { useTriggerSummary } from './botParts'

/** Rutinas de la versión anterior que no pasaron a ser bots (por ejemplo las que encadenan recetas): se listan y siguen como estaban. */
export function LegacyRoutines() {
  const { t } = useTranslation()
  const projects = useStore((s) => s.projects)
  const [routines, setRoutines] = useState<Routine[]>([])
  const [recipes, setRecipes] = useState<Recipe[]>([])
  const load = useCallback(async () => {
    setRoutines(((await attempt(() => call<Routine[]>('routines:list'), { retry: false })) ?? []).filter((r) => !r.botId))
    setRecipes((await attempt(() => call<Recipe[]>('recipes:list'), { retry: false })) ?? [])
  }, [])
  useEffect(() => {
    void load()
    return on('routines:changed', () => void load())
  }, [load])
  const name = (id: string) => {
    const r = recipes.find((x) => x.id === id)
    return r ? recipeName(t, r) : '—'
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
                {name(r.recipeId)} · {summary(r.trigger)}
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
                  onChange={(e) => void attempt(() => call('routines:save', { id: r.id, recipeId: r.recipeId, projectId: r.projectId, goal: r.goal, trigger: r.trigger, enabled: e.target.checked })).then(load)}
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
