import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, FolderOpen, PanelRightClose, PanelRightOpen, RefreshCcw, RotateCcw, Shuffle, Square, Stethoscope, Code2, MoreHorizontal } from 'lucide-react'
import { call } from '../api'
import { attempt, updateSettings } from '../lib'
import { setState, toast, useStore } from '../store'
import { runsInTerminal, type ModelChoice, type Task } from '../../../shared/types'
import { Button, Confirm, Dialog, Menu, ModelName, RiskBadge, StatusLabel, useGuide } from './ui'
import { ChatView } from './ChatView'
import { TerminalView } from './TerminalView'
import { ChangesPanel, useChanges } from './ChangesPanel'
import { Review } from './Review'
import { ModelPicker } from './ModelPicker'
import { ProcedureProgress } from './ProcedureProgress'
import { FlowRunView, FlowStageNote } from './FlowRunView'
import { AttachButton, MAX_IMAGES, imageFiles, saveImage } from './Attachments'
import { BotIcon, BotReceivedDialog } from './botParts'
import { UsageCards } from './UsageBadge'

export function TaskDetail({ task }: { task: Task }) {
  const { t } = useTranslation()
  const guide = useGuide()
  const mode = useStore((s) => s.detailMode)
  const panelOpen = useStore((s) => s.settings.changesPanelOpen)
  // Con el procedimiento esperando "Aprobar y continuar", ese es el botón principal: revisar pasa a secundario.
  const procedureWaiting = useStore((s) => s.procedureRuns[task.id] === 'approval')
  const stale = useStore((s) => s.stale[task.id])
  const files = useChanges(task.id)
  const [focusTick, setFocusTick] = useState(0)
  const [draft, setDraft] = useState<string | undefined>(undefined)
  const [confirmDiscard, setConfirmDiscard] = useState<{ files: number; commits: number } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [switchOpen, setSwitchOpen] = useState(false)
  const current: ModelChoice = { provider: task.provider, model: task.model, effort: task.effort }
  const [newModel, setNewModel] = useState<ModelChoice>(current)
  const [diag, setDiag] = useState<string | null>(null)
  const [received, setReceived] = useState(false)
  const [jumpTo, setJumpTo] = useState<string | null>(null)
  const terminal = runsInTerminal(task.provider)
  const final = ['merged', 'pr_open', 'discarded'].includes(task.status)
  // La tarea de un flujo no tiene agente propio (la trabajan sus etapas); una etapa se acepta con su flujo.
  const flowTask = !!task.flowRunId && task.flowStage == null
  const stageTask = task.flowStage != null

  const act = useCallback(
    async (key: string, channel: Parameters<typeof call>[0], payload: unknown = { taskId: task.id }) => {
      setBusy(key)
      await attempt(() => call(channel, payload))
      setBusy(null)
    },
    [task.id]
  )

  // Terminal de Claude: la imagen se guarda y su ruta se pega en lo que estás escribiendo (como arrastrar el archivo).
  const pasteImages = async (files: File[]) => {
    const saved = (await Promise.all(files.slice(0, MAX_IMAGES).map((f) => saveImage(f, t)))).filter((x): x is NonNullable<typeof x> => !!x)
    if (!saved.length) return
    await attempt(() => call('task:pasteImages', { taskId: task.id, images: saved.map((s) => s.path) }))
    setFocusTick((n) => n + 1)
  }

  const askDiscard = async () => {
    const info = await attempt(() => call<{ files: number; unpushedCommits: number }>('task:discardInfo', { taskId: task.id }))
    if (info) setConfirmDiscard({ files: info.files, commits: info.unpushedCommits })
  }
  const discard = async () => {
    setBusy('discard')
    const r = await attempt(() => call<{ orphans: { pid: number; cmd: string }[] }>('task:discard', { taskId: task.id }))
    setBusy(null)
    setConfirmDiscard(null)
    if (r) {
      orphanToast(task.id, r.orphans, t)
      toast({ kind: 'success', text: t('detail.discarded') })
      setState({ selectedTaskId: null })
    }
  }
  const keepWorking = (comment?: string) => {
    setState({ detailMode: 'conversation' })
    setDraft(comment ?? '')
    setFocusTick((n) => n + 1)
  }

  const primary = (() => {
    if (final || flowTask) return null
    if (stageTask && task.status === 'ready') return null
    switch (task.status) {
      case 'needs_approval':
        return terminal ? (
          <Button variant="primary" onClick={() => setFocusTick((n) => n + 1)}>
            {t('detail.approveInTerminal')}
          </Button>
        ) : null
      case 'ready':
        return (
          <Button variant={procedureWaiting ? 'secondary' : 'primary'} onClick={() => setState({ detailMode: 'review' })}>
            {t('detail.reviewChanges')}
          </Button>
        )
      case 'prepared':
        return (
          <Button variant="primary" busy={busy === 'start'} onClick={() => void act('start', 'task:startPrepared')}>
            {t('detail.startPrepared')}
          </Button>
        )
      case 'waiting':
        return files.length ? (
          <Button variant="primary" onClick={() => setState({ detailMode: 'review' })}>
            {t('detail.reviewChanges')}
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => setConfirmDiscard({ files: 0, commits: 0 })}>
            {t('detail.closeTask')}
          </Button>
        )
      case 'interrupted':
        return (
          <>
            <Button variant="primary" busy={busy === 'resume'} onClick={() => void act('resume', 'task:resume')}>
              {t('detail.resume')}
            </Button>
            <Button busy={busy === 'restart'} onClick={() => void act('restart', 'task:restartWithSummary')}>
              {t('detail.restartWithSummary')}
            </Button>
          </>
        )
      case 'no_quota':
        return (
          <>
            <Button variant="primary" busy={busy === 'switch'} onClick={() => setSwitchOpen(true)}>
              {t('detail.continueOther')}
            </Button>
            <Button onClick={() => toast({ kind: 'info', text: t('detail.waitQuota') })}>{t('detail.wait')}</Button>
          </>
        )
      default:
        return null
    }
  })()

  return (
    <section className="detail" aria-labelledby={`title-${task.id}`}>
      <header className="detail-head">
        <div className="detail-title">
          <div className="truncate">
            <h1 id={`title-${task.id}`} className="truncate">
              {task.title}
            </h1>
            <div className="detail-meta">
              {task.botSnapshot && (
                <button type="button" className="chip chip-bot" onClick={() => setReceived(true)} title={t('bots.receivedButton')}>
                  <BotIcon name={task.botSnapshot.icon} size={13} /> {task.botSnapshot.name} · {t('bots.receivedButton')}
                </button>
              )}
              {!flowTask && <ModelName model={current} />}
              <StatusLabel status={task.status} approximate={task.approximate} />
              {guide === 'expert' && (
                <span className="mono small muted truncate" title={task.worktreePath}>
                  {task.branch} · {task.worktreePath}
                </span>
              )}
              {task.costUsd > 0 && <span className="muted small">US$ {task.costUsd.toFixed(3)}</span>}
            </div>
          </div>
        </div>
        <div className="detail-actions">
          {terminal && !final && <AttachButton onFiles={(f) => void pasteImages(f)} />}
          {mode === 'review' && (
            <Button variant="ghost" onClick={() => setState({ detailMode: 'conversation' })}>
              {t('detail.backToConversation')}
            </Button>
          )}
          <Menu
            label={t('common.moreOptions')}
            trigger={<MoreHorizontal size={16} aria-hidden />}
            items={[
              { label: t('detail.openEditor'), icon: <Code2 size={15} />, onSelect: () => void act('editor', 'task:openEditor') },
              { label: t('detail.openFolder'), icon: <FolderOpen size={15} />, onSelect: () => void act('folder', 'task:openFolder') },
              !final && !flowTask && task.status !== 'closing' ? { label: t('detail.stop'), icon: <Square size={15} />, onSelect: () => void act('stop', 'task:stop'), disabled: !['working', 'needs_approval', 'waiting', 'ready'].includes(task.status) } : null,
              !final && !flowTask ? { label: t('detail.switchModel'), icon: <Shuffle size={15} />, onSelect: () => setSwitchOpen(true) } : null,
              !final && !flowTask ? { label: t('detail.resetStatus'), icon: <RotateCcw size={15} />, onSelect: () => void act('reset', 'task:reset') } : null,
              task.prUrl ? { label: t('detail.openPr'), icon: <ExternalLink size={15} />, onSelect: () => void call('app:openExternal', { url: task.prUrl }) } : null,
              { label: t('detail.diagnostics'), icon: <Stethoscope size={15} />, onSelect: () => void call<string>('task:diagnostics', { taskId: task.id }).then(setDiag) },
              !final && !stageTask ? { label: t('detail.discard'), danger: true, onSelect: () => void askDiscard() } : null
            ]}
          />
          <button
            type="button"
            className="icon-btn"
            aria-pressed={panelOpen}
            aria-label={panelOpen ? t('detail.hideChanges') : t('detail.showChanges')}
            title={panelOpen ? t('detail.hideChanges') : t('detail.showChanges')}
            onClick={() => void updateSettings({ changesPanelOpen: !panelOpen })}
          >
            {panelOpen ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
          </button>
        </div>
      </header>

      {stageTask && <FlowStageNote task={task} />}
      {task.procedureId && <ProcedureProgress task={task} />}
      {(!flowTask || task.status === 'prep_failed') && <StatusBanner task={task} stale={!!stale} busy={busy} act={act} onShowTerminal={() => setFocusTick((n) => n + 1)} onAskAgent={(msg) => keepWorking(msg)} onDiscard={() => void askDiscard()} />}

      <div className={`detail-body ${panelOpen ? 'with-panel' : ''}`}>
        <div className="detail-main">
          {mode === 'review' && !stageTask ? (
            <Review task={task} jumpTo={jumpTo} onKeepWorking={() => (flowTask ? setState({ detailMode: 'conversation' }) : keepWorking())} onDiscard={() => void askDiscard()} />
          ) : flowTask ? (
            <FlowRunView task={task} />
          ) : terminal ? (
            <div
              className="terminal-wrap"
              onDragOver={(e) => [...e.dataTransfer.items].some((i) => i.kind === 'file') && e.preventDefault()}
              onDrop={(e) => {
                const imgs = imageFiles(e.dataTransfer.files)
                if (!imgs.length) return
                e.preventDefault()
                void pasteImages(imgs)
              }}
              onPasteCapture={(e) => {
                const imgs = imageFiles(e.clipboardData.files)
                if (!imgs.length) return
                e.preventDefault()
                e.stopPropagation()
                void pasteImages(imgs)
              }}
            >
              {task.status === 'needs_approval' && task.pendingApproval && <TerminalApproval task={task} />}
              <TerminalView id={task.id} focusTick={focusTick} />
            </div>
          ) : (
            <ChatView task={task} inputFocusTick={focusTick} draft={draft} />
          )}
        </div>
        {panelOpen && (
          <ChangesPanel
            files={files}
            onOpenFile={(p) => {
              setJumpTo(p)
              setState({ detailMode: 'review' })
            }}
          />
        )}
      </div>

      {final ? (
        <ResultFooter task={task} />
      ) : (
        (mode !== 'review' || stageTask) && (
          <footer className="detail-foot">
            {/* Al terminar, los botones de revisar/finalizar van solos: los límites estorban. */}
            {!['ready', 'waiting'].includes(task.status) && <UsageCards />}
            {mode === 'conversation' && primary}
          </footer>
        )
      )}

      {confirmDiscard && (
        <Confirm
          title={confirmDiscard.files ? t('detail.discardTitle') : t('detail.closeTitle')}
          body={
            confirmDiscard.files ? (
              <p>{t('detail.discardBody', { count: confirmDiscard.files })}</p>
            ) : (
              <p>{t('detail.closeBody')}</p>
            )
          }
          confirmLabel={confirmDiscard.files ? t('detail.discardConfirm') : t('detail.closeTask')}
          danger={confirmDiscard.files > 0}
          busy={busy === 'discard'}
          onConfirm={() => void discard()}
          onClose={() => setConfirmDiscard(null)}
        />
      )}
      {switchOpen && (
        <Dialog
          title={t('detail.switchModelTitle')}
          onClose={() => setSwitchOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setSwitchOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                disabled={JSON.stringify(newModel) === JSON.stringify(current)}
                onClick={() => {
                  setSwitchOpen(false)
                  void act('switch', 'task:switchModel', { taskId: task.id, model: newModel })
                }}
              >
                {t('detail.switchModelConfirm')}
              </Button>
            </>
          }
        >
          <p>{t(newModel.provider === task.provider && task.provider !== 'codex' ? 'detail.switchModelSame' : 'detail.switchModelBody')}</p>
          <ModelPicker value={newModel} onChange={setNewModel} label={t('composer.modelLabel')} />
        </Dialog>
      )}
      {received && task.botSnapshot && <BotReceivedDialog snapshot={task.botSnapshot} provider={task.provider} onClose={() => setReceived(false)} />}
      {diag !== null && (
        <Dialog
          title={t('detail.diagnostics')}
          onClose={() => setDiag(null)}
          wide
          footer={<Button onClick={() => void call('app:copyText', { text: diag })}>{t('common.copy')}</Button>}
        >
          <pre className="code-block">{diag}</pre>
        </Dialog>
      )}
    </section>
  )
}

export function orphanToast(taskId: string, orphans: { pid: number; cmd: string }[], t: (k: string, o?: Record<string, unknown>) => string): void {
  if (!orphans.length) return
  toast({
    kind: 'info',
    text: t('detail.orphans', { count: orphans.length }),
    detail: orphans.map((o) => o.cmd).join('\n'),
    actions: [
      { label: t('detail.orphansStop'), run: () => void call('task:killOrphans', { taskId, pids: orphans.map((o) => o.pid) }) },
      { label: t('detail.orphansKeep'), run: () => undefined }
    ]
  })
}

function StatusBanner({
  task,
  stale,
  busy,
  act,
  onShowTerminal,
  onAskAgent,
  onDiscard
}: {
  task: Task
  stale: boolean
  busy: string | null
  act: (key: string, channel: Parameters<typeof call>[0], payload?: unknown) => Promise<void>
  onShowTerminal: () => void
  onAskAgent: (msg: string) => void
  onDiscard: () => void
}) {
  const { t } = useTranslation()
  const guide = useGuide()
  const minutes = useStore((s) => s.settings.inactivityMinutes)
  const e = task.error
  if (stale && task.status === 'working') {
    return (
      <div className="banner banner-warning" role="status">
        <span>{t('detail.stale', { minutes })}</span>
        <div className="row">
          <Button variant="ghost" onClick={onShowTerminal}>
            {t('detail.showTerminal')}
          </Button>
          <Button variant="ghost" onClick={() => void act('stop', 'task:stop')}>
            {t('detail.stop')}
          </Button>
          <Button variant="ghost" onClick={() => setState((s) => ({ stale: { ...s.stale, [task.id]: false } }))}>
            {t('detail.keepWaiting')}
          </Button>
        </div>
      </div>
    )
  }
  if (task.status === 'prepared') {
    return (
      <div className="banner banner-info" role="status">
        <div>
          <strong>{t('detail.preparedTitle')}</strong>
          <p className="small">{t('detail.preparedBody', { name: task.botSnapshot?.name ?? '' })}</p>
        </div>
      </div>
    )
  }
  if (task.status === 'prep_failed' && e?.code === 'setup_approval') {
    return (
      <div className="banner banner-info" role="alert">
        <div>
          <strong>{t('setup.approvalTitle')}</strong>
          <p className="small">{t('setup.approvalBody')}</p>
          <pre className="code-block">{e.detail}</pre>
        </div>
        <div className="row">
          <Button variant="primary" busy={busy === 'approve'} onClick={() => void act('approve', 'task:approveSetup')}>
            {t('setup.approve')}
          </Button>
          <Button busy={busy === 'anyway'} onClick={() => void act('anyway', 'task:startAnyway')}>
            {t('setup.skip')}
          </Button>
        </div>
      </div>
    )
  }
  if (task.status === 'prep_failed') {
    const [cmd, ...rest] = (e?.detail ?? '').split('\n\n')
    return (
      <div className="banner banner-danger" role="alert">
        <div>
          <strong>{t('setup.failed', { command: cmd })}</strong>
          <pre className="code-block">{rest.join('\n\n')}</pre>
        </div>
        <div className="row">
          <Button variant="primary" busy={busy === 'retry'} onClick={() => void act('retry', 'task:retrySetup')}>
            {t('common.retry')}
          </Button>
          <Button busy={busy === 'anyway'} onClick={() => void act('anyway', 'task:startAnyway')}>
            {t('setup.startAnyway')}
          </Button>
          <Button variant="ghost" onClick={() => void act('folder', 'task:openEditor')}>
            {t('setup.edit')}
          </Button>
        </div>
      </div>
    )
  }
  if (task.status === 'failed' && e?.code === 'budget_exceeded') {
    return (
      <div className="banner banner-warning" role="alert">
        <div>
          <strong>{t('failure.budget_exceeded', { detail: e.detail })}</strong>
          <p className="small">{t('failure.budgetBody')}</p>
        </div>
        <div className="row">
          <Button
            variant="primary"
            busy={busy === 'budget'}
            onClick={async () => {
              await attempt(() => call('budget:allowThisMonth'))
              await act('budget', 'task:resume')
            }}
          >
            {t('budget.allowMonth')}
          </Button>
          <Button onClick={() => setState({ view: 'settings', settingsTab: 'budget' })}>{t('budget.change')}</Button>
          <Button variant="ghost" onClick={onDiscard}>
            {t('failure.goBack')}
          </Button>
        </div>
      </div>
    )
  }
  if (task.status === 'failed' && e) {
    const loginNeeded = e.code === 'authentication_failed' || e.code === 'not_logged_in'
    const keyIssue = e.code === 'auth_key' || e.code === 'no_openrouter_key' || e.code === 'no_credits'
    const missing = e.code === 'worktree_missing'
    return (
      <div className="banner banner-danger" role="alert">
        <div>
          <strong>{t(`failure.${e.code}`, { defaultValue: t('failure.generic') })}</strong>
          {e.detail && (guide !== 'guided' || e.code === 'exit') && <pre className="code-block">{e.detail}</pre>}
        </div>
        <div className="row">
          {missing ? (
            <Button variant="primary" busy={busy === 'recreate'} onClick={() => void act('recreate', 'task:recreate')}>
              {t('failure.recreate')}
            </Button>
          ) : loginNeeded ? (
            <Button variant="primary" onClick={() => setState({ view: 'settings', settingsTab: 'accounts' })}>
              {t('failure.login')}
            </Button>
          ) : keyIssue ? (
            <Button variant="primary" onClick={() => setState({ view: 'settings', settingsTab: 'accounts' })}>
              {t('failure.checkKey')}
            </Button>
          ) : (
            <Button variant="primary" busy={busy === 'resume'} onClick={() => void act('resume', 'task:resume')} icon={<RefreshCcw size={15} aria-hidden />}>
              {t('common.retry')}
            </Button>
          )}
          {!missing && !loginNeeded && !keyIssue && <Button onClick={() => onAskAgent(t('failure.askAgentMessage'))}>{t('failure.askAgent')}</Button>}
          <Button variant="ghost" onClick={onDiscard}>
            {t('failure.goBack')}
          </Button>
        </div>
      </div>
    )
  }
  if (e?.code === 'worktree_warning' && guide !== 'guided') {
    return (
      <div className="banner banner-warning" role="status">
        <span>{t('failure.worktree_warning')}</span>
      </div>
    )
  }
  return null
}

function ResultFooter({ task }: { task: Task }) {
  const { t } = useTranslation()
  return (
    <footer className="detail-foot result">
      <UsageCards />
      {task.status === 'merged' && <span>{t('result.merged', { commit: task.mergeCommit?.slice(0, 8) ?? '' })}</span>}
      {task.status === 'pr_open' && (
        <>
          <span>{t('result.prOpen')}</span>
          {task.prUrl && (
            <Button variant="secondary" icon={<ExternalLink size={15} aria-hidden />} onClick={() => void call('app:openExternal', { url: task.prUrl })}>
              {t('detail.openPr')}
            </Button>
          )}
        </>
      )}
      {task.status === 'discarded' && <span>{t('result.discarded')}</span>}
    </footer>
  )
}

/** En Calidad se aprueba dentro de la TUI; la app muestra igual el comando exacto y su riesgo. */
function TerminalApproval({ task }: { task: Task }) {
  const { t } = useTranslation()
  const guide = useGuide()
  const a = task.pendingApproval!
  const explain = a.explanationKey ? t(`risk.explain.${a.explanationKey}`, { defaultValue: '' }) : ''
  return (
    <div className="terminal-approval" role="status">
      <strong>{t('chat.approvalTitle')}</strong>
      {a.action && <code className="mono">{a.action}</code>}
      <RiskBadge risk={a.risk} />
      {guide !== 'expert' && <span className="muted">{explain || t('risk.explain.neutral')}</span>}
      <span className="muted">· {t('detail.answerInTerminal')}</span>
    </div>
  )
}
