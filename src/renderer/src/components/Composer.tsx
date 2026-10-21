import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, CircleDot } from 'lucide-react'
import { call } from '../api'
import { attempt, errorText, fixAction, newId } from '../lib'
import { openTask, toast, upsertTask, useStore } from '../store'
import type { ModeId, Recipe, Task } from '../../../shared/types'
import { Button, Help, Kbd, useGuide } from './ui'
import { ModePicker } from './ModePicker'
import { IssuePicker } from './IssuePicker'

interface Rec {
  mode: ModeId
  reason: string
}

export function Composer() {
  const { t } = useTranslation()
  const guide = useGuide()
  const projectId = useStore((s) => s.projectId)
  const focusTick = useStore((s) => s.composerFocus)
  const [goal, setGoal] = useState('')
  const [rec, setRec] = useState<Rec>({ mode: 'quality', reason: 'default' })
  const [mode, setMode] = useState<ModeId | null>(null)
  const [recipes, setRecipes] = useState<Recipe[]>([])
  const [recipeId, setRecipeId] = useState('')
  const [baseRef, setBaseRef] = useState('')
  const [branches, setBranches] = useState<string[]>([])
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [issueOpen, setIssueOpen] = useState(false)
  const [pendingId, setPendingId] = useState(newId)
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => ref.current?.focus(), [focusTick, projectId])
  useEffect(() => {
    void call<Recipe[]>('recipes:list').then(setRecipes).catch(() => setRecipes([]))
  }, [])
  useEffect(() => {
    const h = setTimeout(() => void call<Rec>('recommend', { goal }).then(setRec).catch(() => undefined), 250)
    return () => clearTimeout(h)
  }, [goal])
  useEffect(() => {
    if (!goal) setMode(null)
  }, [goal])
  useEffect(() => {
    if ((more || guide === 'expert') && projectId) void call<string[]>('project:branches', { projectId }).then(setBranches).catch(() => setBranches([]))
  }, [more, guide, projectId])

  const chosen = mode ?? rec.mode
  const start = async () => {
    if (!goal.trim() || !projectId || busy) return
    setBusy(true)
    try {
      if (recipeId) {
        const task = await call<Task>('recipes:start', { recipeId, projectId, goal })
        upsertTask(task)
        openTask(task.id)
      } else {
        const task = await call<Task>('task:create', { id: pendingId, projectId, goal, mode: chosen, baseRef: baseRef || undefined })
        upsertTask(task)
        openTask(task.id)
      }
      setGoal('')
      setRecipeId('')
      setPendingId(newId())
    } catch (e) {
      const err = errorText(e)
      const action = fixAction(err.code) ?? (err.code === 'no_commits' || err.code === 'not_repo' ? undefined : { label: t('common.retry'), run: () => void start() })
      toast({ kind: 'error', text: err.text, detail: guide === 'expert' ? err.detail : undefined, actions: action ? [action] : undefined })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="composer" aria-label={t('composer.label')}>
      <label htmlFor="goal" className="sr-only">
        {t('composer.placeholder')}
      </label>
      <textarea
        id="goal"
        ref={ref}
        className="composer-input"
        placeholder={t('composer.placeholder')}
        value={goal}
        rows={goal.split('\n').length > 2 ? 5 : 2}
        onChange={(e) => setGoal(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            void start()
          }
        }}
      />
      <div className="composer-row">
        {!recipeId && (
          <div className="composer-mode">
            <span className="rec">
              {mode && mode !== rec.mode ? t('composer.chosen') : t('composer.recommended', { mode: t(`modes.${rec.mode}.name`) })}
              {(!mode || mode === rec.mode) && goal.trim() && <span className="muted"> · {t(`recommend.${rec.reason}`)}</span>}
              <Help term="mode" />
            </span>
            <ModePicker value={chosen} onChange={setMode} label={t('composer.modeLabel')} />
          </div>
        )}
        <div className="composer-actions">
          {recipes.length > 0 && (
            <label className="select-inline">
              <span className="sr-only">{t('composer.recipe')}</span>
              <select value={recipeId} onChange={(e) => setRecipeId(e.target.value)}>
                <option value="">{t('composer.noRecipe')}</option>
                {recipes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.builtin ? t(`recipes.builtin.${r.id}`, { defaultValue: r.name }) : r.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Button variant="ghost" icon={<CircleDot size={15} aria-hidden />} onClick={() => setIssueOpen(true)} disabled={!projectId}>
            {t('composer.fromIssue')}
          </Button>
          <Button variant="primary" onClick={() => void start()} busy={busy} disabled={!goal.trim() || !projectId}>
            {t('composer.start')}
          </Button>
        </div>
      </div>
      <div className="composer-foot">
        {guide !== 'guided' && (
          <span className="muted small">
            <Kbd>Ctrl</Kbd> + <Kbd>Enter</Kbd> {t('composer.toStart')}
          </span>
        )}
        {guide === 'guided' && <span className="muted small">{t('composer.guidedHint')}</span>}
        <button type="button" className="link small" aria-expanded={more || guide === 'expert'} onClick={() => setMore((m) => !m)}>
          {t('common.moreOptions')}
        </button>
      </div>
      {(more || guide === 'expert') && (
        <div className="composer-more">
          <label className="field-inline">
            <span>{t('composer.baseBranch')}</span>
            <select value={baseRef} onChange={(e) => setBaseRef(e.target.value)}>
              <option value="">{t('composer.currentBranch')}</option>
              {branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
          {chosen === 'economic' && <span className="muted small">{t('composer.economicNote')}</span>}
        </div>
      )}
      {!projectId && (
        <p className="callout callout-info">
          <CircleAlert size={16} aria-hidden /> {t('composer.noProject')}
        </p>
      )}
      {issueOpen && projectId && (
        <IssuePicker
          projectId={projectId}
          onClose={() => setIssueOpen(false)}
          onPick={async (issue) => {
            setIssueOpen(false)
            const task = await attempt(() => call<Task>('task:create', { id: newId(), projectId, goal: issue.title, mode: chosen, issueNumber: issue.number }))
            if (task) {
              upsertTask(task)
              openTask(task.id)
            }
          }}
        />
      )}
    </section>
  )
}
