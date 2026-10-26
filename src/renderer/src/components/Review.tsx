import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, FileText, FolderInput, GitMerge, GitPullRequest, Sparkles, BarChart3 } from 'lucide-react'
import { call } from '../api'
import { attempt, errorText, updateSettings } from '../lib'
import { setState, toast, useStore } from '../store'
import type { ReviewData, Task } from '../../../shared/types'
import { Button, Dialog, EmptyState, Help, Spinner, useGuide } from './ui'
import { DiffView } from './DiffView'
import { orphanToast } from './TaskDetail'
import { Learnings } from './Learnings'
import { MemoryChanges } from './MemoryChanges'
import { FlowReviewSummary } from './FlowRunView'
import { UsageCards } from './UsageBadge'

type AcceptResult =
  | { ok: true; task: Task; orphans: { pid: number; cmd: string }[]; skipped?: string[] }
  | { ok: false; reason: 'branch_mismatch'; current: string | null; base: string }
  | { ok: false; reason: 'dirty_overlap' | 'conflict' | 'copy_conflict'; files: string[] }
  | { ok: false; reason: 'commit_failed'; output: string }
  | { ok: false; reason: 'push_failed' | 'pr_failed'; output: string; command: string }
  | { ok: false; reason: 'no_github' }

export function Review({ task, jumpTo, onKeepWorking, onDiscard }: { task: Task; jumpTo: string | null; onKeepWorking: () => void; onDiscard: () => void }) {
  const { t } = useTranslation()
  const guide = useGuide()
  const view = useStore((s) => s.settings.diffView)
  const [data, setData] = useState<ReviewData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ignoreWs, setIgnoreWs] = useState(false)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [accept, setAccept] = useState(false)
  const [busy, setBusy] = useState<'merge' | 'pr' | null>(null)
  const [problem, setProblem] = useState<(Exclude<AcceptResult, { ok: true }> & { from: 'merge' | 'pr' }) | null>(null)
  const refs = useRef<Record<string, HTMLElement | null>>({})

  const load = () => {
    setError(null)
    call<ReviewData>('task:review', { taskId: task.id, ignoreWs })
      .then((d) => {
        setData(d)
        setOpen((prev) => Object.fromEntries(d.files.map((f) => [f.path, prev[f.path] ?? !f.collapsedByDefault])))
      })
      .catch((e) => setError(errorText(e).text))
  }
  useEffect(load, [task.id, ignoreWs])
  useEffect(() => {
    if (!jumpTo || !data) return
    setOpen((o) => ({ ...o, [jumpTo]: true }))
    requestAnimationFrame(() => refs.current[jumpTo]?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  }, [jumpTo, data])

  const finish = (r: AcceptResult | undefined, kind: 'merge' | 'pr') => {
    setBusy(null)
    if (!r) return
    if (r.ok) {
      setAccept(false)
      orphanToast(task.id, r.orphans, t)
      toast({ kind: 'success', text: data?.kind === 'copy' ? t('review.applied') : kind === 'merge' ? t('review.merged') : t('review.prCreated'), detail: r.skipped?.length ? t('review.applySkipped', { files: r.skipped.join(', ') }) : undefined })
      if (kind === 'pr' && r.task.prUrl) void call('app:openExternal', { url: r.task.prUrl })
      setState({ detailMode: 'conversation' })
    } else {
      setAccept(false)
      setProblem({ ...r, from: kind })
    }
  }
  const merge = async (opts: { confirmBranch?: boolean; noVerify?: boolean } = {}) => {
    setBusy('merge')
    finish(await attempt(() => call<AcceptResult>('task:acceptMerge', { taskId: task.id, ...opts })), 'merge')
  }
  const pr = async (opts: { noVerify?: boolean } = {}) => {
    setBusy('pr')
    finish(await attempt(() => call<AcceptResult>('task:acceptPr', { taskId: task.id, ...opts })), 'pr')
  }

  if (error) return <EmptyState title={t('review.errorTitle')} body={error} action={<Button onClick={load}>{t('common.retry')}</Button>} />
  if (!data) return <div className="center pad"><Spinner label={t('review.loading')} /></div>
  const flowTask = !!task.flowRunId && task.flowStage == null
  // En tareas terminadas los límites ya están en el pie de resultado.
  const closed = ['merged', 'pr_open', 'discarded'].includes(task.status)
  if (!data.files.length && (data.report || flowTask)) {
    return (
      <div className="review">
        <div className="review-scroll">
          {data.report && (
            <section className="summary" aria-labelledby="report-title">
              <h2 id="report-title" className="section-title">
                <FileText size={15} aria-hidden /> {t('review.report', { name: task.botSnapshot?.name ?? '' })}
              </h2>
              <div className="report">{data.report}</div>
            </section>
          )}
          {flowTask && <FlowReviewSummary task={task} />}
          <Learnings task={task} />
          <MemoryChanges task={task} />
        </div>
        <footer className="review-actions">
          <Button variant="primary" onClick={onDiscard}>
            {t('detail.closeTask')}
          </Button>
          <Button onClick={onKeepWorking}>{t('review.keepWorking')}</Button>
          {!closed && <UsageCards />}
        </footer>
      </div>
    )
  }
  if (!data.files.length) {
    return (
      <EmptyState
        title={t('review.noChangesTitle')}
        body={t('review.noChangesBody')}
        action={
          <div className="row">
            <Button onClick={onKeepWorking}>{t('review.keepWorking')}</Button>
            <Button variant="ghost" onClick={onDiscard}>
              {t('detail.closeTask')}
            </Button>
          </div>
        }
      />
    )
  }

  const s = data.summary
  const statBullets = [
    t('review.stats.files', { count: s.stats.files, add: s.stats.additions, del: s.stats.deletions }),
    s.stats.added ? t('review.stats.added', { count: s.stats.added }) : null,
    s.stats.deleted ? t('review.stats.deleted', { count: s.stats.deleted }) : null,
    s.stats.topDirs.length ? t('review.stats.dirs', { dirs: s.stats.topDirs.join(', ') }) : null
  ].filter(Boolean) as string[]

  return (
    <div className="review">
      <div className="review-scroll">
        <section className="summary" aria-labelledby="summary-title">
          <h2 id="summary-title" className="section-title">
            {s.source === 'model' ? <Sparkles size={15} aria-hidden /> : <BarChart3 size={15} aria-hidden />} {t('review.summary')}
            <Help term="review" />
          </h2>
          <ul className="bullets">
            {(s.source === 'model' ? s.bullets : statBullets).map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
          {s.source === 'model' && <p className="muted small">{statBullets[0]}</p>}
          {s.source === 'stats' && guide !== 'expert' && <p className="muted small">{t('review.statsNote')}</p>}
        </section>

        {flowTask && <FlowReviewSummary task={task} />}
        <Learnings task={task} />
        <MemoryChanges task={task} />
        {data.report && (
          <details className="report-details">
            <summary>{t('review.report', { name: task.botSnapshot?.name ?? '' })}</summary>
            <div className="report">{data.report}</div>
          </details>
        )}

        <div className="diff-toolbar">
          <div className="segmented small" role="radiogroup" aria-label={t('review.view')}>
            {(['unified', 'split'] as const).map((v) => (
              <button key={v} type="button" role="radio" aria-checked={view === v} className={`segment ${view === v ? 'selected' : ''}`} onClick={() => void updateSettings({ diffView: v })}>
                {t(`review.${v}`)}
              </button>
            ))}
          </div>
          <label className="check">
            <input type="checkbox" checked={ignoreWs} onChange={(e) => setIgnoreWs(e.target.checked)} />
            {t('review.ignoreWs')}
          </label>
          <span className="muted small">{t('review.fileCount', { count: data.files.length })}</span>
        </div>

        {data.files.map((f) => (
          <section key={f.path} className="file-diff" ref={(el) => void (refs.current[f.path] = el)}>
            <button type="button" className="file-diff-head" aria-expanded={!!open[f.path]} onClick={() => setOpen((o) => ({ ...o, [f.path]: !o[f.path] }))}>
              <ChevronRight size={14} className={`chev ${open[f.path] ? 'open' : ''}`} aria-hidden />
              <span className="mono truncate">{f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}</span>
              <span className="chip">{t(`diff.kind.${f.kind}`)}</span>
              {!f.binary && (
                <span className="numstat">
                  <span className="add">+{f.additions}</span> <span className="del">−{f.deletions}</span>
                </span>
              )}
            </button>
            {open[f.path] &&
              (f.binary ? (
                <p className="muted small pad">{t('diff.binary', { size: f.patch ? `${Math.round(Number(f.patch) / 1024)} KB` : '—' })}</p>
              ) : f.patch.trim() ? (
                <div className="diff-wrap">
                  <DiffView patch={f.patch} path={f.path} view={view} />
                </div>
              ) : (
                <p className="muted small pad">{t('diff.onlyWhitespace')}</p>
              ))}
            {!open[f.path] && f.collapsedByDefault && (
              <p className="muted small pad">
                {f.category === 'lock' ? t('diff.lockCollapsed') : t('diff.bigCollapsed')}{' '}
                <button type="button" className="link" onClick={() => setOpen((o) => ({ ...o, [f.path]: true }))}>
                  {t('diff.show')}
                </button>
              </p>
            )}
          </section>
        ))}
      </div>

      <footer className="review-actions">
        <Button variant="primary" onClick={() => setAccept(true)}>
          {t(data.kind === 'copy' ? 'review.applyAccept' : 'review.accept')}
        </Button>
        <Button onClick={onKeepWorking}>{t('review.keepWorking')}</Button>
        <Button variant="ghost" onClick={onDiscard}>
          {t('detail.discard')}
        </Button>
        {guide === 'expert' && <span className="mono small muted truncate">{task.branch}</span>}
        {!closed && <UsageCards />}
      </footer>

      {accept && (
        <Dialog title={t(data.kind === 'copy' ? 'review.applyTitle' : 'review.acceptTitle')} onClose={() => setAccept(false)}>
          <div className="choices">
            {data.kind === 'copy' ? (
              <button type="button" className="choice" onClick={() => void merge()} disabled={!!busy} data-autofocus>
                <FolderInput size={20} aria-hidden />
                <span>
                  <strong>{t('review.applyChoice')}</strong>
                  <span className="muted small">{t('review.applyBody', { count: data.files.length })}</span>
                </span>
                {busy === 'merge' && <Spinner />}
              </button>
            ) : (
              <>
            <button type="button" className="choice" onClick={() => void merge()} disabled={!!busy} data-autofocus>
              <GitMerge size={20} aria-hidden />
              <span>
                <strong>{t('review.mergeTitle')}</strong>
                <span className="muted small">{t('review.mergeBody', { branch: data.currentBranch ?? data.baseBranch })}</span>
                {guide === 'expert' && <code className="small">{data.commands.merge}</code>}
              </span>
              {busy === 'merge' && <Spinner />}
            </button>
            <button type="button" className="choice" onClick={() => void pr()} disabled={!data.canPr || !!busy}>
              <GitPullRequest size={20} aria-hidden />
              <span>
                <strong>{t('review.prTitle')}</strong>
                <span className="muted small">{data.canPr ? t('review.prBody', { base: data.baseBranch }) : t(`review.prBlocked.${data.prBlockedReason}`)}</span>
                {guide === 'expert' && data.canPr && <code className="small">{data.commands.pr}</code>}
              </span>
              {busy === 'pr' && <Spinner />}
            </button>
            {!data.canPr && data.prBlockedReason === 'gh_not_logged' && (
              <button type="button" className="link" onClick={() => setState({ view: 'settings', settingsTab: 'accounts' })}>
                {t('review.configureGithub')}
              </button>
            )}
              </>
            )}
          </div>
        </Dialog>
      )}

      {problem && <AcceptProblem problem={problem} task={task} onClose={() => setProblem(null)} merge={merge} pr={pr} onAskAgent={onKeepWorking} />}
    </div>
  )
}

function AcceptProblem({
  problem,
  task,
  onClose,
  merge,
  pr,
  onAskAgent
}: {
  problem: Exclude<AcceptResult, { ok: true }> & { from: 'merge' | 'pr' }
  task: Task
  onClose: () => void
  merge: (o?: { confirmBranch?: boolean; noVerify?: boolean }) => Promise<void>
  pr: (o?: { noVerify?: boolean }) => Promise<void>
  onAskAgent: () => void
}) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    await fn()
    setBusy(false)
    onClose()
  }
  const cancel = (
    <Button variant="ghost" onClick={onClose}>
      {t('common.cancel')}
    </Button>
  )
  switch (problem.reason) {
    case 'branch_mismatch':
      return (
        <Dialog title={t('review.branchMismatchTitle')} onClose={onClose} footer={<>{cancel}<Button variant="primary" busy={busy} onClick={() => void run(() => merge({ confirmBranch: true }))}>{t('review.mergeAnyway', { branch: problem.current ?? '?' })}</Button></>}>
          <p>{t('review.branchMismatchBody', { current: problem.current ?? '?', base: problem.base })}</p>
        </Dialog>
      )
    case 'dirty_overlap':
      return (
        <Dialog title={t('review.dirtyTitle')} onClose={onClose} footer={<Button variant="primary" onClick={onClose}>{t('common.understood')}</Button>}>
          <p>{t('review.dirtyBody')}</p>
          <pre className="code-block">{problem.files.join('\n')}</pre>
        </Dialog>
      )
    case 'conflict':
      return (
        <Dialog
          title={t('review.conflictTitle', { count: problem.files.length })}
          onClose={onClose}
          footer={
            <>
              <Button busy={busy} onClick={() => void run(() => attempt(() => call('task:manualMerge', { taskId: task.id })))}>{t('review.openEditor')}</Button>
              <Button variant="primary" busy={busy} onClick={() => void run(async () => { await attempt(() => call('task:resolveConflicts', { taskId: task.id })); setState({ detailMode: 'conversation' }) })}>
                {t('review.askAgentResolve')}
              </Button>
            </>
          }
        >
          <p>{t('review.conflictBody')}</p>
          <pre className="code-block">{problem.files.join('\n')}</pre>
        </Dialog>
      )
    case 'commit_failed':
      return (
        <Dialog
          title={t('review.commitFailedTitle')}
          onClose={onClose}
          wide
          footer={
            <>
              <Button variant="danger" busy={busy} onClick={() => void run(() => (problem.from === 'pr' ? pr({ noVerify: true }) : merge({ noVerify: true })))}>{t('review.commitNoVerify')}</Button>
              <Button variant="primary" onClick={() => { onClose(); onAskAgent() }}>{t('failure.askAgent')}</Button>
            </>
          }
        >
          <p>{t('review.commitFailedBody')}</p>
          <pre className="code-block">{problem.output}</pre>
        </Dialog>
      )
    case 'push_failed':
    case 'pr_failed':
      return (
        <Dialog
          title={problem.reason === 'push_failed' ? t('review.pushFailedTitle') : t('review.prFailedTitle')}
          onClose={onClose}
          wide
          footer={
            <>
              <Button onClick={() => void call('app:copyText', { text: problem.command })}>{t('review.copyCommand')}</Button>
              <Button variant="primary" busy={busy} onClick={() => void run(() => pr())}>{t('common.retry')}</Button>
            </>
          }
        >
          <pre className="code-block">{problem.output}</pre>
        </Dialog>
      )
    case 'copy_conflict':
      return (
        <Dialog title={t('review.copyConflictTitle', { count: problem.files.length })} onClose={onClose} footer={<Button variant="primary" onClick={onClose}>{t('common.understood')}</Button>}>
          <p>{t('review.copyConflictBody')}</p>
          <pre className="code-block">{problem.files.join('\n')}</pre>
        </Dialog>
      )
    case 'no_github':
      return (
        <Dialog title={t('review.prBlocked.gh_not_logged')} onClose={onClose} footer={<Button variant="primary" onClick={() => setState({ view: 'settings', settingsTab: 'accounts' })}>{t('review.configureGithub')}</Button>}>
          <p>{t('review.noGithubBody')}</p>
        </Dialog>
      )
  }
}
