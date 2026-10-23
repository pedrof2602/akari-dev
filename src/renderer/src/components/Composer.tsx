import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, CircleDot } from 'lucide-react'
import { call } from '../api'
import { attempt, errorText, fixAction, newId } from '../lib'
import { getState, openTask, setState, toast, upsertTask, useStore } from '../store'
import { botsFor, findMention } from '../../../shared/bots'
import type { ModelChoice, Procedure, Task } from '../../../shared/types'
import type { Flow } from '../../../shared/flows'
import { useFlows } from './flowParts'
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
  const [procedures, setProcedures] = useState<Procedure[]>([])
  const [procedureId, setProcedureId] = useState('')
  const [flowId, setFlowId] = useState('')
  const { flows } = useFlows()
  const [baseRef, setBaseRef] = useState('')
  const [branches, setBranches] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [issueOpen, setIssueOpen] = useState(false)
  const [pendingId, setPendingId] = useState(newId)
  const ref = useRef<HTMLTextAreaElement>(null)
  const commands = useSlashCommands(projectId, model.provider === 'claude' || model.provider === 'openrouter' || model.provider === 'anthropic')
  const visibleBots = botsFor(useBots().bots ?? [], projectId)
  const slash = useSlashMenu({ text: goal, setText: setGoal, inputRef: ref, commands, bots: visibleBots, placement: 'below' })
  // Un bot por tarea: el que se nombra con @ en el texto.
  const mention = findMention(goal, visibleBots)
  const bot = mention.kind === 'one' ? mention.bot : undefined
  const flow: Flow | undefined = flows?.find((f) => f.id === flowId)
  // Un flujo ya trae sus bots: con un flujo elegido, una @mención es ambigua.
  const flowAndBot = !!flow && mention.kind !== 'none'
  const tooMany = mention.kind === 'many' || flowAndBot
  const botProcedures = bot ? procedures.filter((p) => p.botId === bot.id) : []
  const att = useAttachments()

  useEffect(() => ref.current?.focus(), [focusTick, projectId])
  // El bot sugiere un modo; se puede cambiar antes de empezar.
  const botKey = bot?.id ?? ''
  const suggestedKey = JSON.stringify(bot?.suggested ?? null)
  useEffect(() => {
    const suggested = JSON.parse(suggestedKey) as ModelChoice | null
    if (suggested) setModel(suggested)
  }, [botKey, suggestedKey])
  useEffect(() => setProcedureId(''), [botKey])
  useEffect(() => {
    void call<Procedure[]>('procedures:list', {}).then(setProcedures).catch(() => setProcedures([]))
  }, [botKey])
  useEffect(() => {
    if (projectId) void call<string[]>('project:branches', { projectId }).then(setBranches).catch(() => setBranches([]))
  }, [projectId])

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
      if (flow) {
        const task = await call<Task>('flows:run', { id: pendingId, flowId: flow.id, projectId, goal })
        upsertTask(task)
        openTask(task.id)
      } else if (procedureId && mention.kind === 'one') {
        const task = await call<Task>('procedures:start', { id: pendingId, procedureId, projectId, goal: mention.text, images: att.items.map((a) => a.path) })
        att.clear()
        upsertTask(task)
        openTask(task.id)
      } else {
        created(await call<Task>('task:create', { id: pendingId, projectId, goal, model, baseRef: baseRef || undefined, images: att.items.map((a) => a.path) }))
        att.clear()
      }
      setGoal('')
      setProcedureId('')
      setFlowId('')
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
    <div className="composer-wrap">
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
          {!procedureId && !flow && (
            <div className="composer-mode">
              <ModelPicker value={model} onChange={setModel} label={t('composer.modelLabel')} />
              <UsageBadge provider={model.provider} quiet />
              <Help term="model" />
            </div>
          )}
          <div className="composer-actions">
            <div className="composer-group">
              {!!flows?.length && (
                <>
                  <span className="muted small" aria-hidden>
                    {t('composer.assignTo')}
                  </span>
                  <PopUp
                    label={t('composer.assignTo')}
                    value={flowId}
                    onChange={setFlowId}
                    options={[{ value: '', label: t('composer.noFlow') }, ...flows.map((f) => ({ value: f.id, label: f.name }))]}
                  />
                </>
              )}
              {botProcedures.length > 0 && !flow && (
                <PopUp
                  label={t('composer.procedure')}
                  value={procedureId}
                  onChange={setProcedureId}
                  options={[{ value: '', label: t('composer.noProcedure') }, ...botProcedures.map((r) => ({ value: r.id, label: r.name }))]}
                />
              )}
              <AttachButton onFiles={(f) => void att.add(f)} />
            </div>
            <div className="composer-group">
              <Button variant="ghost" icon={<CircleDot size={15} aria-hidden />} onClick={() => setIssueOpen(true)} disabled={!projectId}>
                {t('composer.fromIssue')}
              </Button>
              <Button variant="primary" onClick={() => void start()} busy={busy} disabled={!goal.trim() || !projectId || tooMany}>
                {t('composer.start')}
              </Button>
            </div>
          </div>
        </div>
        {bot && !tooMany && !flow && (
          <div className="composer-bot" role="note">
            <BotIcon name={bot.icon} />
            <span>{t('bots.assignedTo', { name: bot.name })}</span>
            <span className="muted small">· {t(`bots.autonomy.${bot.autonomy}`)}</span>
            <DegradeList keys={degradations(bot, model.provider)} />
          </div>
        )}
        {flow && !flowAndBot && (
          <p className="composer-bot muted small" role="note">
            {t('composer.flowHint', { name: flow.name })}
          </p>
        )}
        {tooMany && (
          <p className="callout callout-warning" role="alert">
            {t(flowAndBot ? 'composer.flowAndBot' : 'bots.oneBotPerTask')}
          </p>
        )}
        <div className="composer-more">
          <div className="field-inline">
            <span>{t('composer.baseBranch')}</span>
            <PopUp label={t('composer.baseBranch')} value={baseRef} onChange={setBaseRef} options={[{ value: '', label: t('composer.currentBranch') }, ...branches.map((b) => ({ value: b, label: b }))]} />
          </div>
        </div>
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
        {guide !== 'expert' && visibleBots.length > 0 && mention.kind === 'none' && !flow && <span className="muted small">{t('composer.mentionHint')}</span>}
      </div>
    </div>
  )
}
