import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MoreHorizontal, Pencil, Play, Plus, Trash2, Workflow } from 'lucide-react'
import { call } from '../api'
import { attempt, newId } from '../lib'
import { DEFAULT_MAX_LOOPS, type Flow } from '../../../shared/flows'
import { Button, Confirm, EmptyState, Help, Menu, Spinner } from '../components/ui'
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

  if (editing) return <FlowEditor flow={editing.flow} isNew={editing.isNew} onClose={() => setEditing(null)} onSaved={reload} />

  const blank = (): Flow => ({ id: newId(), name: t('flows.newName'), stages: [blankStage((bots ?? []).filter((b) => procedures.some((p) => p.botId === b.id)), procedures)], maxLoops: DEFAULT_MAX_LOOPS, capUsd: null, createdAt: 0, updatedAt: 0 })

  return (
    <div className="screen-frame">
      <Toolbar title={t('nav.flows')}>
        <Help term="flow" />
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
      </div>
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
