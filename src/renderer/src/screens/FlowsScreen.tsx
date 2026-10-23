import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Download, MoreHorizontal, Pencil, Play, Plus, Trash2, Upload, Workflow } from 'lucide-react'
import { call } from '../api'
import { attempt, newId } from '../lib'
import { DEFAULT_MAX_LOOPS, type Flow, type FlowImportPreview } from '../../../shared/flows'
import { toast } from '../store'
import { BotPreviewContent, ScopeField } from '../components/BotDialogs'
import { BotIcon } from '../components/botParts'
import { Button, Confirm, Dialog, EmptyState, Help, Menu, Spinner } from '../components/ui'
import { Toolbar } from '../components/chrome'
import { FlowRunDialog, StageChain, stageOk, useFlows, useStageOptions } from '../components/flowParts'
import { FlowEditor, blankStage } from '../components/FlowEditor'

/** Flujos de trabajo: cadenas de bots. Una acción principal por tarjeta: Ejecutar. */
export function FlowsScreen() {
  const { t } = useTranslation()
  const { flows, reload } = useFlows()
  const { bots, procedures } = useStageOptions()
  const [editing, setEditing] = useState<{ flow: Flow; isNew: boolean } | null>(null)
  const [running, setRunning] = useState<Flow | null>(null)
  const [deleting, setDeleting] = useState<Flow | null>(null)
  const [importing, setImporting] = useState<FlowImportPreview | null>(null)
  const factory = useFactory()

  if (editing) return <FlowEditor flow={editing.flow} isNew={editing.isNew} onClose={() => setEditing(null)} onSaved={reload} />

  const blank = (): Flow => ({ id: newId(), name: t('flows.newName'), stages: [blankStage((bots ?? []).filter((b) => procedures.some((p) => p.botId === b.id)), procedures)], maxLoops: DEFAULT_MAX_LOOPS, capUsd: null, createdAt: 0, updatedAt: 0 })

  return (
    <div className="screen-frame">
      <Toolbar title={t('nav.flows')}>
        <Help term="flow" />
        <Button
          variant="ghost"
          icon={<Upload size={15} aria-hidden />}
          onClick={async () => {
            const p = await attempt(() => call<FlowImportPreview | null>('flows:importPick'), { retry: false })
            if (p) setImporting(p)
          }}
        >
          {t('flows.import')}
        </Button>
        <Button icon={<Plus size={15} aria-hidden />} onClick={() => setEditing({ flow: blank(), isNew: true })}>
          {t('flows.create')}
        </Button>
      </Toolbar>
      <div className="screen flows">
        {!flows || !bots ? (
          <Spinner />
        ) : flows.length === 0 ? (
          <EmptyState icon={<Workflow size={22} />} title={t('flows.emptyTitle')} body={t('flows.emptyBody')} />
        ) : (
          <div className="cards">
            {flows.map((f) => {
              const ok = f.stages.every((s) => stageOk(s, bots, procedures))
              return (
                <article key={f.id} className="card">
                  <h3>{f.name}</h3>
                  <StageChain flow={f} bots={bots} procedures={procedures} />
                  <div className="card-foot">
                    <Menu
                      label={`${t('common.moreOptions')}: ${f.name}`}
                      trigger={<MoreHorizontal size={16} aria-hidden />}
                      items={[
                        { label: t('flows.edit'), icon: <Pencil size={15} />, onSelect: () => setEditing({ flow: structuredClone(f), isNew: false }) },
                        {
                          label: t('flows.export'),
                          icon: <Download size={15} />,
                          disabled: !ok,
                          onSelect: async () => {
                            const r = await attempt(() => call<{ path: string; redactions: number } | null>('flows:export', { id: f.id }), { retry: false })
                            if (r) toast({ kind: 'success', text: t('flows.exported', { path: r.path }), detail: r.redactions ? t('bots.exportedRedacted', { count: r.redactions }) : undefined })
                          }
                        },
                        { label: t('flows.delete'), icon: <Trash2 size={15} />, danger: true, onSelect: () => setDeleting(f) }
                      ]}
                    />
                    {ok ? (
                      <Button variant="primary" icon={<Play size={14} aria-hidden />} onClick={() => setRunning(f)}>
                        {t('flows.run')}
                      </Button>
                    ) : (
                      <Button icon={<Pencil size={14} aria-hidden />} onClick={() => setEditing({ flow: structuredClone(f), isNew: false })}>
                        {t('flows.edit')}
                      </Button>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}
        {factory.items && (
          <section className="stack factory" aria-labelledby="factory-title">
            <h2 id="factory-title" className="section-title">
              {t('flows.factoryTitle')}
            </h2>
            <p className="muted small">{t('flows.factoryHint')}</p>
            <div className="cards">
              {factory.items.map((x) => (
                <article key={x.key} className="card">
                  <h3>{t(`flows.factory.${x.key}.name`)}</h3>
                  <p>{t(`flows.factory.${x.key}.description`)}</p>
                  <div className="card-foot">
                    <span className="row muted" aria-hidden>
                      {x.templates.map((tpl, i) => (
                        <BotIcon key={i} name={TEMPLATE_ICONS[tpl] ?? 'bot'} size={13} />
                      ))}
                    </span>
                    {x.added ? (
                      <span className="muted small row">
                        <Check size={14} aria-hidden /> {t('flows.factoryAdded')}
                      </span>
                    ) : (
                      <Button
                        busy={factory.busy === x.key}
                        onClick={async () => {
                          await factory.add(x.key)
                          await reload()
                        }}
                      >
                        {t('flows.factoryAdd')}
                      </Button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}
      </div>
      {importing && (
        <FlowImportDialog
          preview={importing}
          onClose={() => setImporting(null)}
          onInstalled={async () => {
            setImporting(null)
            await reload()
          }}
        />
      )}
      {running && <FlowRunDialog flow={running} onClose={() => setRunning(null)} />}
      {deleting && (
        <Confirm
          title={t('flows.deleteTitle', { name: deleting.name })}
          body={<p>{t('flows.deleteBody')}</p>}
          confirmLabel={t('flows.delete')}
          danger
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await attempt(() => call('flows:delete', { id: deleting.id }))
            setDeleting(null)
            await reload()
          }}
        />
      )}
    </div>
  )
}

const TEMPLATE_ICONS: Record<string, string> = { developer: 'code', tester: 'test-tube', reviewer: 'git-pull-request', security: 'shield', documenter: 'file-text', researcher: 'search' }

function useFactory() {
  const [items, setItems] = useState<{ key: string; templates: string[]; added: boolean }[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const load = useCallback(async () => setItems((await attempt(() => call<{ key: string; templates: string[]; added: boolean }[]>('flows:factory'), { retry: false })) ?? null), [])
  useEffect(() => void load(), [load])
  return {
    items,
    busy,
    add: async (key: string) => {
      setBusy(key)
      await attempt(() => call('flows:addFactory', { key }), { retry: false })
      setBusy(null)
      await load()
    }
  }
}

/** Importar un flujo: TODO a la vista (etapas y cada bot completo) antes de instalar. */
function FlowImportDialog({ preview, onClose, onInstalled }: { preview: FlowImportPreview; onClose: () => void; onInstalled: () => Promise<void> }) {
  const { t } = useTranslation()
  const [scope, setScope] = useState('')
  const [busy, setBusy] = useState(false)
  const danger = preview.bots.some((b) => b.warnings.some((w) => w.severity === 'danger'))
  return (
    <Dialog
      title={t('flows.importTitle')}
      wide
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            busy={busy}
            onClick={async () => {
              setBusy(true)
              const f = await attempt(() => call<Flow>('flows:importInstall', { previewId: preview.previewId, projectId: scope || null }), { retry: false })
              setBusy(false)
              if (!f) return
              toast({ kind: 'success', text: t('flows.installed') })
              await onInstalled()
            }}
          >
            {t('flows.install')}
          </Button>
        </>
      }
    >
      <div className="stack">
        <p>{t('flows.importIntro')}</p>
        <p className="muted small">{t('bots.import.source', { source: preview.source })}</p>
        <h3 className="section-title">
          <Workflow size={15} aria-hidden /> {preview.name}
        </h3>
        <h3 className="section-title">{t('flows.importStages')}</h3>
        <ol className="plain-list">
          {preview.stages.map((s, i) => (
            <li key={i}>
              {t('flows.stageN', { n: i + 1 })}: <strong>{preview.bots[s.bot]?.name}</strong> · {s.procedure}
              {s.readOnly && <span className="muted small"> · {t('flows.readOnly')}</span>}
              {s.backTo !== null && <span className="muted small"> · {t('flows.backEdge')} → {t('flows.stageN', { n: s.backTo + 1 })}</span>}
            </li>
          ))}
        </ol>
        <ScopeField value={scope} onChange={setScope} />
        <h3 className="section-title">{t('flows.importBots')}</h3>
        {preview.bots.map((b) => (
          <details key={b.previewId} open={preview.bots.length === 1}>
            <summary>
              <BotIcon name={b.icon} /> {b.name}
              {b.warnings.length > 0 && <span className="chip chip-warning">{b.warnings.length}</span>}
            </summary>
            <div className="stack">
              <p>{b.description}</p>
              <BotPreviewContent preview={b} />
            </div>
          </details>
        ))}
      </div>
    </Dialog>
  )
}
