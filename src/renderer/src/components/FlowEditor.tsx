import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ArrowRight, Plus, Trash2 } from 'lucide-react'
import { Background, Handle, MarkerType, Position, ReactFlow, type Connection, type Edge, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { call } from '../api'
import { attempt, newId } from '../lib'
import { setState, toast, useStore } from '../store'
import { STAGE_INPUTS, type Flow, type FlowStage } from '../../../shared/flows'
import type { Bot } from '../../../shared/bots'
import type { Procedure } from '../../../shared/types'
import { Button, Confirm, EmptyState, Help, useGuide } from './ui'
import { Toolbar } from './chrome'
import { PopUp } from './PopUp'
import { BotIcon } from './botParts'
import { stageOk, useStageOptions } from './flowParts'
import { useStepModel } from './procedureParts'

export const blankStage = (bots: Bot[], procedures: Procedure[]): FlowStage => {
  const bot = bots.find((b) => procedures.some((p) => p.botId === b.id))
  return { id: newId(), botId: bot?.id ?? '', procedureId: procedures.find((p) => p.botId === bot?.id)?.id ?? '', inputs: ['objetivo', 'resultado_anterior'], pauseAfter: false, backTo: null, readOnly: false }
}

type StageData = { stage: FlowStage; index: number; bot: Bot | undefined; procedure: Procedure | undefined }

function StageNode({ data, selected }: NodeProps<Node<StageData>>) {
  const { t } = useTranslation()
  const mode = useStepModel(data.procedure?.steps[0]?.model ?? null, data.bot?.suggested ?? null)
  const ok = !!data.bot && !!data.procedure
  return (
    <div className={`flow-node provider-edge-${mode.provider} ${selected ? 'selected' : ''} ${ok ? '' : 'broken'}`}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <Handle type="target" id="back-in" position={Position.Bottom} className="back-handle" style={{ left: '30%' }} />
      <div className="muted small">{t('flows.stageN', { n: data.index + 1 })}</div>
      <strong className="row">
        {data.bot && <BotIcon name={data.bot.icon} size={13} />}
        {data.bot?.name ?? t('flows.stageMissing')}
      </strong>
      <div className="small">{data.procedure?.name ?? '—'}</div>
      <div className="muted small">
        {[data.stage.readOnly && t('flows.readOnly'), data.stage.pauseAfter && t('flows.pauseAfter')].filter(Boolean).join(' · ') || ' '}
      </div>
      <Handle type="source" position={Position.Right} isConnectable={false} />
      <Handle type="source" id="back" position={Position.Bottom} className="back-handle" style={{ left: '70%' }} />
    </div>
  )
}

const nodeTypes = { stage: StageNode }

/** Lienzo del flujo: etapas en orden (aristas hacia adelante) y, abajo, las aristas de vuelta. Todo también se edita con el panel. */
export function FlowEditor({ flow, isNew, onClose, onSaved }: { flow: Flow; isNew: boolean; onClose: () => void; onSaved: () => Promise<void> }) {
  const { t } = useTranslation()
  const guide = useGuide()
  const theme = useStore((s) => s.settings.theme)
  const { bots, procedures } = useStageOptions()
  const [f, setF] = useState(flow)
  const [sel, setSel] = useState(0)
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const stage = f.stages[sel]
  const usable = (bots ?? []).filter((b) => procedures.some((p) => p.botId === b.id))

  const setStages = (stages: FlowStage[]) =>
    // Una vuelta solo puede ir a una etapa anterior: al reordenar o quitar, las que dejan de valer se limpian.
    setF((x) => ({ ...x, stages: stages.map((s, i) => (s.backTo && !stages.slice(0, i).some((p) => p.id === s.backTo) ? { ...s, backTo: null } : s)) }))
  const setStage = (patch: Partial<FlowStage>) => setStages(f.stages.map((s, i) => (i === sel ? { ...s, ...patch } : s)))

  const graph = useMemo(() => {
    const nodes: Node<StageData>[] = f.stages.map((s, i) => ({
      id: s.id, type: 'stage', position: { x: i * 270, y: 0 }, selected: i === sel, draggable: false,
      data: { stage: s, index: i, bot: bots?.find((b) => b.id === s.botId), procedure: procedures.find((p) => p.id === s.procedureId && p.botId === s.botId) }
    }))
    const edges: Edge[] = [
      ...f.stages.slice(1).map((s, i) => ({ id: `f-${f.stages[i]!.id}-${s.id}`, source: f.stages[i]!.id, target: s.id, deletable: false, markerEnd: { type: MarkerType.ArrowClosed } })),
      ...f.stages.filter((s) => s.backTo).map((s) => ({
        id: `b-${s.id}`, source: s.id, sourceHandle: 'back', target: s.backTo!, targetHandle: 'back-in', type: 'smoothstep', className: 'back-edge',
        markerEnd: { type: MarkerType.ArrowClosed }
      }))
    ]
    return { nodes, edges }
  }, [f.stages, sel, bots, procedures])

  const index = (id: string | null) => f.stages.findIndex((s) => s.id === id)
  const validBack = (c: Connection | Edge) => c.sourceHandle === 'back' && index(c.target) >= 0 && index(c.target) < index(c.source)
  const onConnect = (c: Connection) => {
    if (!validBack(c)) return toast({ kind: 'info', text: t('flows.invalidBack') })
    setStages(f.stages.map((s) => (s.id === c.source ? { ...s, backTo: c.target } : s)))
  }

  const move = (d: -1 | 1) => {
    const j = sel + d
    if (j < 0 || j >= f.stages.length) return
    const stages = [...f.stages]
    ;[stages[sel], stages[j]] = [stages[j]!, stages[sel]!]
    setStages(stages)
    setSel(j)
  }
  const add = () => {
    const stages = [...f.stages]
    stages.splice(sel + 1, 0, blankStage(usable, procedures))
    setStages(stages)
    setSel(sel + 1)
  }
  const remove = () => {
    if (f.stages.length === 1) return
    setStages(f.stages.filter((_, i) => i !== sel))
    setSel(Math.max(0, sel - 1))
  }

  const nameOk = f.name.trim().length > 0
  const stagesOk = !!bots && f.stages.every((s) => stageOk(s, bots, procedures))
  const save = async () => {
    setTried(true)
    if (!nameOk || !stagesOk) return
    setBusy(true)
    const { createdAt: _c, updatedAt: _u, ...rest } = f
    const ok = await attempt(() => call('flows:save', { ...rest, name: f.name.trim() }), { retry: false })
    setBusy(false)
    if (ok === undefined) return
    toast({ kind: 'success', text: t('flows.saved') })
    await onSaved()
    onClose()
  }

  if (bots && !usable.length) {
    return (
      <div className="screen-frame">
        <Toolbar title={f.name || t('flows.newName')} leading={<BackButton onClick={onClose} />} />
        <div className="screen center">
          <EmptyState title={t('flows.noBots')} body={t('help.flow.body')} action={<Button variant="primary" onClick={() => setState({ view: 'bots' })}>{t('flows.goBots')}</Button>} />
        </div>
      </div>
    )
  }

  return (
    <div className="screen-frame">
      <Toolbar title={f.name.trim() || t('flows.newName')} leading={<BackButton onClick={onClose} />}>
        <Help term="flow" />
        {!isNew && (
          <Button variant="ghost" onClick={() => setConfirmDelete(true)}>
            {t('flows.delete')}…
          </Button>
        )}
        <Button variant="primary" busy={busy} onClick={() => void save()}>
          {t('common.save')}
        </Button>
      </Toolbar>
      <div className="screen flow-editor">
        <label className="stack">
          <span>{t('flows.name')}</span>
          <input className="input" value={f.name} maxLength={120} aria-invalid={tried && !nameOk} aria-describedby="flow-name-err" onChange={(e) => setF({ ...f, name: e.target.value })} />
          {tried && !nameOk && (
            <span id="flow-name-err" className="field-error" role="alert">
              {t('flows.nameRequired')}
            </span>
          )}
        </label>

        <div className="canvas" role="group" aria-label={t('flows.canvasLabel')}>
          <ReactFlow
            nodes={graph.nodes}
            edges={graph.edges}
            nodeTypes={nodeTypes}
            onNodeClick={(_, n) => setSel(index(n.id))}
            onConnect={onConnect}
            isValidConnection={validBack}
            onEdgeClick={(_, e) => setSel(index(e.source))}
            deleteKeyCode={null}
            nodesDraggable={false}
            fitView
            fitViewOptions={{ padding: 0.3, maxZoom: 1 }}
            colorMode={theme}
            proOptions={{ hideAttribution: true }}
          >
            <Background />
          </ReactFlow>
        </div>
        <p className="muted small canvas-legend">
          <span className="legend-back" aria-hidden /> {t('flows.backEdge')} · {t('flows.legendHint')}
        </p>
        {tried && !stagesOk && (
          <p className="field-error" role="alert">
            {t('flows.stageIncomplete')}
          </p>
        )}

        {/* Elegir la etapa también con teclado (el lienzo es para el mouse). */}
        <div className="row wrap stage-picker" role="group" aria-label={t('flows.importStages')}>
          {f.stages.map((s, i) => (
            <button key={s.id} type="button" className={`chip ${i === sel ? 'chip-selected' : ''}`} aria-pressed={i === sel} onClick={() => setSel(i)}>
              {t('flows.stageN', { n: i + 1 })} · {bots?.find((b) => b.id === s.botId)?.name ?? t('flows.stageMissing')}
            </button>
          ))}
        </div>
        {stage && (
          <section className="step-editor" aria-labelledby="stage-editor-title">
            <div className="row-between">
              <h2 id="stage-editor-title" className="section-title">
                {t('flows.editStage', { n: sel + 1 })}
              </h2>
              <div className="row">
                <Button variant="ghost" icon={<ArrowLeft size={14} aria-hidden />} disabled={sel === 0} onClick={() => move(-1)} aria-label={t('flows.moveLeft')} title={t('flows.moveLeft')} />
                <Button variant="ghost" icon={<ArrowRight size={14} aria-hidden />} disabled={sel === f.stages.length - 1} onClick={() => move(1)} aria-label={t('flows.moveRight')} title={t('flows.moveRight')} />
                <Button variant="ghost" icon={<Plus size={14} aria-hidden />} onClick={add}>
                  {t('flows.addStage')}
                </Button>
                <Button variant="ghost" icon={<Trash2 size={14} aria-hidden />} disabled={f.stages.length === 1} onClick={remove}>
                  {t('flows.removeStage')}
                </Button>
              </div>
            </div>
            <div className="field-inline">
              <span>{t('flows.bot')}</span>
              <PopUp
                label={t('flows.bot')}
                value={usable.some((b) => b.id === stage.botId) ? stage.botId : ''}
                onChange={(botId) => setStage({ botId, procedureId: procedures.find((p) => p.botId === botId)?.id ?? '' })}
                options={[...(usable.some((b) => b.id === stage.botId) ? [] : [{ value: '', label: t('flows.chooseBot') }]), ...usable.map((b) => ({ value: b.id, label: b.name }))]}
              />
            </div>
            <div className="field-inline">
              <span>{t('flows.procedure')}</span>
              <PopUp
                label={t('flows.procedure')}
                value={procedures.some((p) => p.id === stage.procedureId && p.botId === stage.botId) ? stage.procedureId : ''}
                onChange={(procedureId) => setStage({ procedureId })}
                options={[
                  ...(procedures.some((p) => p.id === stage.procedureId && p.botId === stage.botId) ? [] : [{ value: '', label: t('flows.chooseProcedure') }]),
                  ...procedures.filter((p) => p.botId === stage.botId).map((p) => ({ value: p.id, label: p.name }))
                ]}
              />
            </div>
            <fieldset className="stack">
              <legend>{t('flows.inputs')}</legend>
              {STAGE_INPUTS.map((k) => (
                <label key={k} className="check">
                  <input type="checkbox" checked={stage.inputs.includes(k)} onChange={(e) => setStage({ inputs: e.target.checked ? [...stage.inputs, k] : stage.inputs.filter((x) => x !== k) })} />
                  {t(`flows.input.${k}`)} <code className="small mono muted">{`{{${k}}}`}</code>
                </label>
              ))}
            </fieldset>
            <div className="field-inline">
              <span>{t('flows.backTo')}</span>
              <PopUp
                label={t('flows.backTo')}
                value={stage.backTo ?? ''}
                onChange={(v) => setStage({ backTo: v || null })}
                options={[{ value: '', label: t('flows.backNone') }, ...f.stages.slice(0, sel).map((s, i) => ({ value: s.id, label: `${t('flows.stageN', { n: i + 1 })} · ${bots?.find((b) => b.id === s.botId)?.name ?? '—'}` }))]}
              />
            </div>
            <label className="check">
              <input type="checkbox" checked={stage.pauseAfter} onChange={(e) => setStage({ pauseAfter: e.target.checked })} />
              {t('flows.pauseAfter')}
            </label>
            <label className="check">
              <input type="checkbox" checked={stage.readOnly} onChange={(e) => setStage({ readOnly: e.target.checked })} />
              {t('flows.readOnly')}
            </label>
          </section>
        )}

        <section className="stack" aria-label={t('flows.name')}>
          {guide !== 'guided' && (
            <div className="row wrap">
              <label className="stack">
                <span>{t('flows.maxLoops')}</span>
                <input className="input narrow" type="number" min={0} max={10} value={f.maxLoops} onChange={(e) => setF({ ...f, maxLoops: Math.max(0, Math.min(10, Math.round(Number(e.target.value) || 0))) })} />
              </label>
              <label className="stack">
                <span>{t('flows.cap')}</span>
                <input className="input narrow" type="number" min={0} step={0.5} value={f.capUsd ?? ''} onChange={(e) => setF({ ...f, capUsd: e.target.value === '' || Number(e.target.value) <= 0 ? null : Number(e.target.value) })} />
              </label>
            </div>
          )}
          {guide !== 'guided' && <p className="muted small">{t('flows.capHint')}</p>}
          <p className="muted small">{t(`flows.guideNote.${guide}`)}</p>
          <p className="muted small">{t('flows.subscriptionNote')}</p>
        </section>
      </div>
      {confirmDelete && (
        <Confirm
          title={t('flows.deleteTitle', { name: f.name })}
          body={<p>{t('flows.deleteBody')}</p>}
          confirmLabel={t('flows.delete')}
          danger
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            await attempt(() => call('flows:delete', { id: f.id }))
            await onSaved()
            onClose()
          }}
        />
      )}
    </div>
  )
}

function BackButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation()
  return (
    <button type="button" className="tool-btn" aria-label={t('common.back')} title={t('common.back')} onClick={onClick}>
      <ArrowLeft size={17} strokeWidth={1.75} aria-hidden />
    </button>
  )
}
