import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot as BotGlyph, FileDown, FlaskConical, MoreHorizontal, Pause, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import { call } from '../api'
import { attempt } from '../lib'
import { openTask, toast, upsertTask, useStore } from '../store'
import type { Bot, BotDraft, BotTemplateInfo, ImportPreview } from '../../../shared/bots'
import type { Task } from '../../../shared/types'
import { Button, Confirm, EmptyState, Menu, Spinner, relativeTime } from '../components/ui'
import { Toolbar } from '../components/chrome'
import { BotIcon, useBots, useTriggerSummary } from '../components/botParts'
import { LegacyRoutines } from '../components/LegacyRoutines'
import { BotEditor, blankBot, type BotDraftInput } from '../components/BotEditor'
import { BotCreateDialog, BotImportDialog } from '../components/BotDialogs'

type Editing = (BotDraftInput & { pending?: Bot['pending']; approved?: boolean; key: string }) | null

export function BotsScreen() {
  const { t, i18n } = useTranslation()
  const { bots, error, reload } = useBots()
  const projects = useStore((s) => s.projects)
  const projectId = useStore((s) => s.projectId)
  const tasks = useStore((s) => s.tasks)
  const summary = useTriggerSummary()
  const [removing, setRemoving] = useState<Bot | null>(null)
  const [editing, setEditing] = useState<Editing>(null)
  const [creating, setCreating] = useState(false)
  const [templates, setTemplates] = useState<BotTemplateInfo[]>([])
  const [preview, setPreview] = useState<ImportPreview | null>(null)

  useEffect(() => {
    void call<BotTemplateInfo[]>('bots:templates').then(setTemplates).catch(() => setTemplates([]))
  }, [])

  const edit = (b: Bot) => setEditing({ ...b, key: b.id })
  const setPaused = async (b: Bot, paused: boolean) => {
    await attempt(() => call('bots:setPaused', { id: b.id, paused }))
    await reload()
  }
  const importFile = async () => {
    const p = await attempt(() => call<ImportPreview | null>('bots:importPick'), { retry: false })
    if (p) setPreview(p)
  }
  /** "Probar ahora": una tarea de prueba en solo lectura, en el proyecto elegido. */
  const testNow = async (b: Bot) => {
    const pid = b.projectId ?? projectId
    if (!pid) return toast({ kind: 'info', text: t('bots.testNoProject') })
    const task = await attempt(() => call<Task>('bots:test', { id: b.id, projectId: pid }), { retry: false })
    if (task) {
      upsertTask(task)
      openTask(task.id)
    }
  }
  const stats = (b: Bot) => {
    const mine = Object.values(tasks).filter((x) => x.botId === b.id)
    const month = new Date().toISOString().slice(0, 7)
    return { count: mine.length, cost: mine.filter((x) => new Date(x.createdAt).toISOString().slice(0, 7) === month).reduce((n, x) => n + x.costUsd, 0), last: mine.reduce((n, x) => Math.max(n, x.updatedAt), 0) }
  }
  const exportBot = async (b: Bot) => {
    const r = await attempt(() => call<{ path: string; redactions: number } | null>('bots:export', { id: b.id }), { retry: false })
    if (r) toast({ kind: 'success', text: t('bots.exported', { path: r.path }), detail: r.redactions ? t('bots.exportedRedacted', { count: r.redactions }) : undefined })
  }
  const fromDraft = (d: BotDraft, projectId: string | null) => {
    setCreating(false)
    toast({ kind: 'info', text: t(d.source === 'model' ? 'bots.create.draftModel' : 'bots.create.draftTemplate', { name: d.name }) })
    setEditing({ ...blankBot(projectId), name: d.name, icon: d.icon, description: d.description, basePrompt: d.basePrompt, autonomy: d.autonomy, expert: d.expert, key: `draft-${Date.now()}` })
  }

  if (editing) {
    return (
      <BotEditor
        key={editing.key}
        bot={editing}
        onClose={() => {
          setEditing(null)
          void reload()
        }}
        onSaved={reload}
      />
    )
  }

  const anyActive = !!bots?.some((b) => !b.paused)
  const actions = (
    <>
      {!!bots?.length && (
        <Button
          variant="ghost"
          icon={anyActive ? <Pause size={15} aria-hidden /> : <Play size={15} aria-hidden />}
          onClick={async () => {
            await attempt(() => call('bots:pauseAll', { paused: anyActive }))
            await reload()
          }}
        >
          {t(anyActive ? 'bots.pauseAll' : 'bots.resumeAll')}
        </Button>
      )}
      <Button variant="ghost" icon={<FileDown size={15} aria-hidden />} onClick={() => void importFile()}>
        {t('bots.import.button')}
      </Button>
      <Button variant="primary" icon={<Plus size={15} aria-hidden />} onClick={() => setCreating(true)}>
        {t('bots.new')}
      </Button>
    </>
  )

  return (
    <div className="screen-frame">
      <Toolbar title={t('nav.bots')}>{actions}</Toolbar>
      <div className="screen bots">
        {error && !bots ? (
          <EmptyState title={t('bots.errorTitle')} body={t('bots.errorBody')} action={<Button onClick={() => void reload()}>{t('common.retry')}</Button>} />
        ) : !bots ? (
          <Spinner label={t('common.loading')} />
        ) : bots.length === 0 ? (
          <EmptyState icon={<BotGlyph size={22} />} title={t('bots.emptyTitle')} body={t('bots.emptyBody')} action={<Button variant="primary" onClick={() => setCreating(true)}>{t('bots.emptyAction')}</Button>} />
        ) : (
          <ul className="cards" aria-label={t('nav.bots')}>
            {bots.map((b) => (
              <li key={b.id} className="card">
                <h2 className="row card-title">
                  <BotIcon name={b.icon} size={16} /> {b.name}
                  {b.paused && <span className="chip chip-warning">{t(b.pausedReason === 'budget' ? 'bots.status.pausedBudget' : 'bots.status.paused')}</span>}
                  {!b.approved && <span className="chip chip-warning">{t('bots.status.unapproved')}</span>}
                </h2>
                <p>{b.description}</p>
                <p className="muted small">
                  {t(`bots.autonomy.${b.autonomy}`)} · {b.projectId ? (projects.find((p) => p.id === b.projectId)?.name ?? '—') : t('bots.scopeGlobal')}
                </p>
                {b.routine && (
                  <p className="muted small">
                    {t(b.routine.enabled ? 'bots.card.routine' : 'bots.card.routineOff', { when: summary(b.routine.trigger) })}
                  </p>
                )}
                <p className="muted small">
                  {(() => {
                    const st = stats(b)
                    return st.count ? t('bots.card.stats', { count: st.count, cost: st.cost.toFixed(2), last: relativeTime(st.last, i18n.language) }) : t('bots.card.noTasks')
                  })()}
                </p>
                <div className="card-foot">
                  <Menu
                    label={`${t('common.moreOptions')}: ${b.name}`}
                    trigger={<MoreHorizontal size={16} aria-hidden />}
                    items={[
                      { label: t('bots.testNow'), icon: <FlaskConical size={15} />, onSelect: () => void testNow(b), disabled: b.paused },
                      { label: t('bots.export'), icon: <FileDown size={15} />, onSelect: () => void exportBot(b) },
                      { label: b.paused ? t('bots.resume') : t('bots.pause'), icon: b.paused ? <Play size={15} /> : <Pause size={15} />, onSelect: () => void setPaused(b, !b.paused) },
                      { label: t('bots.delete'), icon: <Trash2 size={15} />, danger: true, onSelect: () => setRemoving(b) }
                    ]}
                  />
                  <Button variant="primary" icon={<Pencil size={14} aria-hidden />} onClick={() => edit(b)}>
                    {t('bots.edit')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <LegacyRoutines />
      </div>
      {creating && (
        <BotCreateDialog
          templates={templates}
          onClose={() => setCreating(false)}
          onCreated={async (b) => {
            setCreating(false)
            await reload()
            edit(b)
          }}
          onDraft={fromDraft}
          onBlank={(projectId) => {
            setCreating(false)
            setEditing({ ...blankBot(projectId), key: `new-${Date.now()}` })
          }}
        />
      )}
      {preview && (
        <BotImportDialog
          preview={preview}
          onClose={() => setPreview(null)}
          onInstalled={async (b) => {
            setPreview(null)
            await reload()
            edit(b)
          }}
        />
      )}
      {removing && (
        <Confirm
          title={t('bots.deleteTitle', { name: removing.name })}
          body={<p>{t('bots.deleteBody')}</p>}
          confirmLabel={t('bots.delete')}
          danger
          onConfirm={async () => {
            await attempt(() => call('bots:delete', { id: removing.id }))
            setRemoving(null)
            await reload()
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  )
}
