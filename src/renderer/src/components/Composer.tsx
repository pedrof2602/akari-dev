import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, CircleDot } from 'lucide-react'
import { call } from '../api'
import { attempt, errorText, fixAction, newId } from '../lib'
import { getState, openTask, setState, toast, upsertTask, useStore } from '../store'
import { botsFor, findMention } from '../../../shared/bots'
import type { ModelChoice, Recipe, Task } from '../../../shared/types'
import { Button, Help, Kbd, useGuide } from './ui'
import { ModelPicker } from './ModelPicker'
import { UsageBadge } from './UsageBadge'
import { IssuePicker } from './IssuePicker'
import { useSlashCommands, useSlashMenu } from './SlashMenu'
import { PopUp } from './PopUp'
import { AttachButton, AttachmentStrip, useAttachments } from './Attachments'
import { BotIcon, DegradeList, degradations, useBots } from './botParts'

// Errores que reintentar no arregla: hay que cambiar algo antes.
const NO_RETRY = new Set(['no_commits', 'not_repo', 'not_git_bot_only', 'multiple_bots', 'bot_paused', 'bot_cap_reached', 'bot_unapproved_agent', 'bot_not_found', 'folder_too_big'])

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
  const [pickedBot, setPickedBot] = useState('')
  const [baseRef, setBaseRef] = useState('')
  const [branches, setBranches] = useState<string[]>([])
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [issueOpen, setIssueOpen] = useState(false)
  const [pendingId, setPendingId] = useState(newId)
  const ref = useRef<HTMLTextAreaElement>(null)
  const commands = useSlashCommands(projectId, model.provider === 'claude' || model.provider === 'openrouter' || model.provider === 'anthropic')
  const visibleBots = botsFor(useBots().bots ?? [], projectId)
  const slash = useSlashMenu({ text: goal, setText: setGoal, inputRef: ref, commands, bots: visibleBots, placement: 'below' })
  // Un bot por tarea: el del selector o el que se nombra con @ en el texto.
  const mention = findMention(goal, visibleBots)
  const bot = mention.kind === 'one' ? mention.bot : visibleBots.find((b) => b.id === pickedBot)
  const tooMany = mention.kind === 'many' || (mention.kind === 'one' && !!pickedBot && pickedBot !== mention.bot.id)
  const att = useAttachments()

  useEffect(() => ref.current?.focus(), [focusTick, projectId])
  // El bot sugiere un modo; se puede cambiar antes de empezar.
  const botKey = bot?.id ?? ''
  const suggestedKey = JSON.stringify(bot?.suggested ?? null)
  useEffect(() => {
    const suggested = JSON.parse(suggestedKey) as ModelChoice | null
    if (suggested) setModel(suggested)
  }, [botKey, suggestedKey])
  useEffect(() => setRecipeId(''), [botKey])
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
    if (!goal.trim() || !projectId || busy || tooMany) return
    setBusy(true)
    try {
      if (recipeId) {
        const task = await call<Task>('recipes:start', { recipeId, projectId, goal: mention.kind === 'one' ? mention.text : goal, images: att.items.map((a) => a.path) })
        att.clear()
        upsertTask(task)
        openTask(task.id)
      } else {
        created(await call<Task>('task:create', { id: pendingId, projectId, goal, model, botId: bot?.id, baseRef: baseRef || undefined, images: att.items.map((a) => a.path) }))
        att.clear()
      }
      setGoal('')
      setRecipeId('')
      setPendingId(newId())
    } catch (e) {
      const err = errorText(e)
      const action = fixAction(err.code) ?? (NO_RETRY.has(err.code) ? undefined : { label: t('common.retry'), run: () => void start() })
      toast({ kind: 'error', text: err.text, detail: guide === 'expert' ? err.detail : undefined, actions: action ? [action] : undefined })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="composer" aria-label={t('composer.label')} onDragOver={att.handlers.onDragOver} onDrop={att.handlers.onDrop}>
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
          onPaste={att.handlers.onPaste}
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
      <AttachmentStrip items={att.items} onRemove={att.remove} />
      <div className="composer-row">
        {!recipeId && (
          <div className="composer-mode">
            <ModelPicker value={model} onChange={setModel} label={t('composer.modelLabel')} />
            <UsageBadge provider={model.provider} quiet />
            <Help term="model" />
          </div>
        )}
        <div className="composer-actions">
          {visibleBots.length > 0 && <span className="muted small">{t('bots.assignTo')}</span>}
          {visibleBots.length > 0 && (
            <PopUp
              label={t('bots.assignTo')}
              value={mention.kind === 'one' ? mention.bot.id : pickedBot}
              onChange={setPickedBot}
              options={[{ value: '', label: t('bots.noBot') }, ...visibleBots.map((b) => ({ value: b.id, label: b.paused ? `${b.name} (${t('bots.pausedTag')})` : b.name }))]}
            />
          )}
          {recipes.filter((r) => (r.botId ?? '') === (bot?.id ?? '')).length > 0 && (
            <PopUp
              label={t('composer.recipe')}
              value={recipeId}
              onChange={setRecipeId}
              options={[{ value: '', label: t('composer.noRecipe') }, ...recipes.filter((r) => (r.botId ?? '') === (bot?.id ?? '')).map((r) => ({ value: r.id, label: r.builtin ? t(`recipes.builtin.${r.id}`, { defaultValue: r.name }) : r.name }))]}
            />
          )}
          <AttachButton onFiles={(f) => void att.add(f)} />
          <Button variant="ghost" icon={<CircleDot size={15} aria-hidden />} onClick={() => setIssueOpen(true)} disabled={!projectId}>
            {t('composer.fromIssue')}
          </Button>
          <Button variant="primary" onClick={() => void start()} busy={busy} disabled={!goal.trim() || !projectId || tooMany}>
            {t('composer.start')}
          </Button>
        </div>
      </div>
      {bot && !tooMany && (
        <div className="composer-bot" role="note">
          <BotIcon name={bot.icon} />
          <span>{t('bots.assignedTo', { name: bot.name })}</span>
          <span className="muted small">· {t(`bots.autonomy.${bot.autonomy}`)}</span>
          <DegradeList keys={degradations(bot, model.provider)} />
        </div>
      )}
      {tooMany && (
        <p className="callout callout-warning" role="alert">
          {t('bots.oneBotPerTask')}
        </p>
      )}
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
          <div className="field-inline">
            <span>{t('composer.baseBranch')}</span>
            <PopUp label={t('composer.baseBranch')} value={baseRef} onChange={setBaseRef} options={[{ value: '', label: t('composer.currentBranch') }, ...branches.map((b) => ({ value: b, label: b }))]} />
          </div>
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
