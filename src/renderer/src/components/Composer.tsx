import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, CircleDot } from 'lucide-react'
import { call } from '../api'
import { attempt, errorText, fixAction, newId } from '../lib'
import { getState, openTask, setState, toast, upsertTask, useStore } from '../store'
import type { ModelChoice, Recipe, Task } from '../../../shared/types'
import { Button, Help, Kbd, useGuide } from './ui'
import { ModelPicker } from './ModelPicker'
import { UsageBadge } from './UsageBadge'
import { IssuePicker } from './IssuePicker'
import { useSlashCommands, useSlashMenu } from './SlashMenu'

export function Composer() {
  const { t } = useTranslation()
  const guide = useGuide()
  const projectId = useStore((s) => s.projectId)
  const focusTick = useStore((s) => s.composerFocus)
  const [goal, setGoal] = useState('')
  const [model, setModel] = useState<ModelChoice>(() => {
    const s = getState().settings
    return s.newTaskModel === 'fixed' ? s.defaultModel : s.lastModel
  })
  const [recipes, setRecipes] = useState<Recipe[]>([])
  const [recipeId, setRecipeId] = useState('')
  const [baseRef, setBaseRef] = useState('')
  const [branches, setBranches] = useState<string[]>([])
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [issueOpen, setIssueOpen] = useState(false)
  const [pendingId, setPendingId] = useState(newId)
  const ref = useRef<HTMLTextAreaElement>(null)
  const commands = useSlashCommands(projectId, model.provider !== 'codex')
  const slash = useSlashMenu({ text: goal, setText: setGoal, inputRef: ref, commands, placement: 'below' })

  useEffect(() => ref.current?.focus(), [focusTick, projectId])
  // "Usar receta" desde la pantalla Recetas.
  const chosenRecipe = useStore((s) => s.composerRecipe)
  useEffect(() => {
    if (!chosenRecipe) return
    setRecipeId(chosenRecipe)
    setState({ composerRecipe: null })
  }, [chosenRecipe])
  useEffect(() => {
    void call<Recipe[]>('recipes:list').then(setRecipes).catch(() => setRecipes([]))
  }, [])
  useEffect(() => {
    if ((more || guide === 'expert') && projectId) void call<string[]>('project:branches', { projectId }).then(setBranches).catch(() => setBranches([]))
  }, [more, guide, projectId])

  // El principal guarda el último modelo; acá se refleja para que la próxima caja arranque con él.
  const created = (task: Task) => {
    setState((s) => ({ settings: { ...s.settings, lastModel: model } }))
    upsertTask(task)
    openTask(task.id)
  }
  const start = async () => {
    if (!goal.trim() || !projectId || busy) return
    setBusy(true)
    try {
      if (recipeId) {
        const task = await call<Task>('recipes:start', { recipeId, projectId, goal })
        upsertTask(task)
        openTask(task.id)
      } else {
        created(await call<Task>('task:create', { id: pendingId, projectId, goal, model, baseRef: baseRef || undefined }))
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
      <div className="slash-anchor">
        <textarea
          id="goal"
          ref={ref}
          className="composer-input"
          placeholder={t('composer.placeholder')}
          value={goal}
          rows={goal.split('\n').length > 2 ? 5 : 2}
          {...slash.inputProps}
          onChange={(e) => setGoal(e.target.value)}
          onKeyDown={(e) => {
            if (slash.onKeyDown(e)) return
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              void start()
            }
          }}
        />
        {slash.menu}
      </div>
      <div className="composer-row">
        {!recipeId && (
          <div className="composer-mode">
            <ModelPicker value={model} onChange={setModel} label={t('composer.modelLabel')} />
            <UsageBadge provider={model.provider} quiet />
            <Help term="model" />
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
            {commands.length > 0 && (
              <>
                {' · '}
                <Kbd>/</Kbd> {t('slash.hint')}
              </>
            )}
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
            const task = await attempt(() => call<Task>('task:create', { id: newId(), projectId, goal: issue.title, model, issueNumber: issue.number }))
            if (task) created(task)
          }}
        />
      )}
    </section>
  )
}
