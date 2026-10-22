import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ArrowRight, ChevronRight, MoreHorizontal, Pencil, Plus, Trash2, Workflow } from 'lucide-react'
import { Background, Handle, Position, ReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { call } from '../api'
import { attempt, newId } from '../lib'
import { setState, toast, useStore } from '../store'
import type { ModelChoice, Recipe, RecipeNode } from '../../../shared/types'
import { Button, Confirm, EmptyState, Help, Menu, ProviderDot, Spinner } from '../components/ui'
import { Toolbar } from '../components/chrome'
import { RunField, StepModelField, StepModelLabel, recipeName, stepName, useRecipes, useStepModel } from '../components/recipeParts'

const VARS = ['{{objetivo}}', '{{resultado_anterior}}', '{{diff}}'] as const

export function RecipesScreen() {
  const { t } = useTranslation()
  const { recipes: all, reload } = useRecipes()
  // Las recetas de un bot se ven y se editan en el bot.
  const recipes = all?.filter((r) => !r.botId) ?? null
  const [editing, setEditing] = useState<Recipe | null>(null)
  const [deleting, setDeleting] = useState<Recipe | null>(null)
  const [hidden, setHidden] = useState(0)
  const loadHidden = async () => setHidden(((await attempt(() => call<string[]>('recipes:hidden'))) ?? []).length)
  useEffect(() => void loadHidden(), [])

  if (editing) return <RecipeEditor recipe={editing} onClose={() => setEditing(null)} onSaved={reload} />

  const blank = (): Recipe => ({
    id: newId(),
    name: t('recipes.newName'),
    builtin: false,
    nodes: [{ id: newId(), name: t('recipes.newStep'), model: null, run: 'interactive', prompt: 'Objetivo: {{objetivo}}' }],
    edges: []
  })

  return (
    <div className="screen-frame">
      <Toolbar title={t('nav.recipes')}>
        <Help term="recipe" />
        {hidden > 0 && (
          <Button
            variant="ghost"
            onClick={async () => {
              await attempt(() => call('recipes:unhide'))
              await Promise.all([reload(), loadHidden()])
            }}
          >
            {t('recipes.restoreAll')}
          </Button>
        )}
        <Button icon={<Plus size={15} aria-hidden />} onClick={() => setEditing(blank())}>
          {t('recipes.create')}
        </Button>
      </Toolbar>
      <div className="screen recipes">
      {!recipes ? (
        <Spinner />
      ) : recipes.length === 0 ? (
        <EmptyState icon={<Workflow size={22} />} title={t('recipes.emptyTitle')} body={t('recipes.emptyBody')} />
      ) : (
        <div className="cards">
          {recipes.map((r) => (
            <article key={r.id} className="card card-click" onClick={() => setEditing(structuredClone(r))}>
              <h3>
                <button type="button" className="card-open">
                  {recipeName(t, r)}
                </button>
              </h3>
              <ol className="steps-inline" aria-label={t('recipes.stepsOf', { name: recipeName(t, r) })}>
                {r.nodes.map((n, i) => (
                  <li key={n.id} className="row">
                    {i > 0 && <ChevronRight size={12} aria-hidden className="muted" />}
                    <StepDot model={n.model} />
                    {stepName(t, r.id, n)}
                  </li>
                ))}
              </ol>
              <div className="card-foot" onClick={(e) => e.stopPropagation()}>
                <Menu
                  label={`${t('common.moreOptions')}: ${recipeName(t, r)}`}
                  trigger={<MoreHorizontal size={16} aria-hidden />}
                  items={[
                    { label: t('recipes.customize'), icon: <Pencil size={15} />, onSelect: () => setEditing(structuredClone(r)) },
                    { label: t('recipes.delete'), icon: <Trash2 size={15} />, danger: true, onSelect: () => setDeleting(r) }
                  ]}
                />
                <Button
                  variant="primary"
                  onClick={() => {
                    setState({ view: 'active', selectedTaskId: null, composerRecipe: r.id })
                    setState((s) => ({ composerFocus: s.composerFocus + 1 }))
                  }}
                >
                  {t('recipes.use')}
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}
      {deleting && (
        <Confirm
          title={t('recipes.deleteTitle', { name: recipeName(t, deleting) })}
          body={<p>{t(deleting.builtin ? 'recipes.deleteBuiltinBody' : 'recipes.deleteBody')}</p>}
          confirmLabel={t('recipes.delete')}
          danger
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await attempt(() => call('recipes:hide', { id: deleting.id }))
            setDeleting(null)
            await Promise.all([reload(), loadHidden()])
          }}
        />
      )}
      </div>
    </div>
  )
}

function StepDot({ model }: { model: RecipeNode['model'] }) {
  const resolved = useStepModel(model)
  return <ProviderDot provider={resolved.provider} />
}

type StepData = { node: RecipeNode; recipeId: string; index: number; botMode: ModelChoice | null }

function StepNode({ data, selected }: NodeProps<Node<StepData>>) {
  const { t } = useTranslation()
  const resolved = useStepModel(data.node.model, data.botMode)
  return (
    <div className={`flow-node provider-edge-${resolved.provider} ${selected ? 'selected' : ''}`}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <div className="muted small">{t('recipes.stepN', { n: data.index + 1 })}</div>
      <strong>{stepName(t, data.recipeId, data.node)}</strong>
      <div className="small">
        <StepModelLabel model={data.node.model} botMode={data.botMode} />
      </div>
      <div className="muted small">{data.node.run === 'interactive' ? t('recipes.runInteractive') : t('recipes.runSolo')}</div>
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  )
}

const nodeTypes = { step: StepNode }

/** Editor de una receta (también las de un bot: `botMode` es el modo que usan sus pasos sin modelo propio). */
export function RecipeEditor({ recipe, onClose, onSaved, botMode = null }: { recipe: Recipe; onClose: () => void; onSaved: () => Promise<void>; botMode?: ModelChoice | null }) {
  const { t } = useTranslation()
  const theme = useStore((s) => s.settings.theme)
  const [r, setR] = useState(recipe)
  const [sel, setSel] = useState(0)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const node = r.nodes[sel]!

  // v1 lineal: las aristas salen del orden de los pasos (el modelo de datos ya admite ramas).
  const linear = (nodes: RecipeNode[]) => ({ nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i]!.id, to: n.id })) })
  const setNodes = (nodes: RecipeNode[]) => setR((x) => ({ ...x, ...linear(nodes) }))
  const setNode = (patch: Partial<RecipeNode>) => setNodes(r.nodes.map((n, i) => (i === sel ? { ...n, ...patch } : n)))

  const flow = useMemo(() => {
    const nodes: Node<StepData>[] = r.nodes.map((n, i) => ({ id: n.id, type: 'step', position: { x: i * 280, y: 0 }, data: { node: n, recipeId: r.id, index: i, botMode }, selected: i === sel, draggable: false }))
    const edges: Edge[] = r.nodes.slice(1).map((n, i) => ({ id: `${r.nodes[i]!.id}-${n.id}`, source: r.nodes[i]!.id, target: n.id, animated: false }))
    return { nodes, edges }
  }, [r, sel, botMode])

  const move = (d: -1 | 1) => {
    const j = sel + d
    if (j < 0 || j >= r.nodes.length) return
    const nodes = [...r.nodes]
    ;[nodes[sel], nodes[j]] = [nodes[j]!, nodes[sel]!]
    setNodes(nodes)
    setSel(j)
  }
  const add = () => {
    const nodes = [...r.nodes]
    nodes.splice(sel + 1, 0, { id: newId(), name: t('recipes.newStep'), model: null, run: 'solo', prompt: 'Objetivo: {{objetivo}}\n\n{{resultado_anterior}}' })
    setNodes(nodes)
    setSel(sel + 1)
  }
  const remove = () => {
    if (r.nodes.length === 1) return
    setNodes(r.nodes.filter((_, i) => i !== sel))
    setSel(Math.max(0, sel - 1))
  }
  const insertVar = (v: string) => setNode({ prompt: `${node.prompt}${node.prompt.endsWith('\n') || !node.prompt ? '' : '\n\n'}${v}` })

  const save = async () => {
    setBusy(true)
    const ok = await attempt(() => call('recipes:save', { id: r.id, name: r.name.trim() || t('recipes.newName'), botId: r.botId ?? undefined, ...linear(r.nodes) }), { retry: false })
    setBusy(false)
    if (ok !== undefined) {
      toast({ kind: 'success', text: t('recipes.saved') })
      await onSaved()
      onClose()
    }
  }

  return (
    <div className="screen-frame">
      <Toolbar
        title={r.builtin ? recipeName(t, r) : r.name || t('recipes.newName')}
        leading={
          <button type="button" className="tool-btn" aria-label={t('common.back')} title={t('common.back')} onClick={onClose}>
            <ArrowLeft size={17} strokeWidth={1.75} aria-hidden />
          </button>
        }
      >
        {r.builtin ? (
          <Button
            variant="ghost"
            onClick={async () => {
              await attempt(() => call('recipes:delete', { id: r.id }))
              await onSaved()
              onClose()
            }}
          >
            {t('recipes.restore')}
          </Button>
        ) : (
          <Button variant="ghost" onClick={() => setConfirmDelete(true)}>
            {t('recipes.delete')}…
          </Button>
        )}
        <Button variant="primary" busy={busy} onClick={() => void save()}>
          {t('common.save')}
        </Button>
      </Toolbar>
      <div className="screen recipes-editor">
      {!r.builtin && (
        <label className="field-inline">
          <span>{t('recipes.name')}</span>
          <input className="input" value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} />
        </label>
      )}

      <div className="canvas" aria-label={t('recipes.canvasLabel')}>
        <ReactFlow
          nodes={flow.nodes}
          edges={flow.edges}
          nodeTypes={nodeTypes}
          onNodeClick={(_, n) => setSel(r.nodes.findIndex((x) => x.id === n.id))}
          nodesDraggable={false}
          nodesConnectable={false}
          fitView
          fitViewOptions={{ padding: 0.3, maxZoom: 1 }}
          colorMode={theme}
          proOptions={{ hideAttribution: true }}
        >
          <Background />
        </ReactFlow>
      </div>

      <section className="step-editor" aria-label={t('recipes.editStep', { n: sel + 1 })}>
        <div className="row-between">
          <h2 className="section-title">{t('recipes.stepN', { n: sel + 1 })}</h2>
          <div className="row">
            <Button variant="ghost" icon={<ArrowLeft size={14} aria-hidden />} disabled={sel === 0} onClick={() => move(-1)} aria-label={t('recipes.moveLeft')} />
            <Button variant="ghost" icon={<ArrowRight size={14} aria-hidden />} disabled={sel === r.nodes.length - 1} onClick={() => move(1)} aria-label={t('recipes.moveRight')} />
            <Button variant="ghost" icon={<Plus size={14} aria-hidden />} onClick={add}>
              {t('recipes.addStep')}
            </Button>
            <Button variant="ghost" icon={<Trash2 size={14} aria-hidden />} disabled={r.nodes.length === 1} onClick={remove}>
              {t('recipes.removeStep')}
            </Button>
          </div>
        </div>
        <label className="field-inline">
          <span>{t('recipes.stepName')}</span>
          <input className="input" value={stepName(t, r.id, node)} onChange={(e) => setNode({ name: e.target.value })} />
        </label>
        <div className="field-inline">
          <span>{t('recipes.model')}</span>
          <StepModelField value={node.model} onChange={(model) => setNode({ model })} label={t('recipes.model')} botMode={botMode} />
        </div>
        <div className="field-inline">
          <span>{t('recipes.when')}</span>
          <RunField value={node.run} onChange={(run) => setNode({ run })} label={t('recipes.when')} />
        </div>
        <label className="stack">
          <span>{t('recipes.prompt')}</span>
          <textarea className="input" rows={7} value={node.prompt} onChange={(e) => setNode({ prompt: e.target.value })} />
        </label>
        <div className="row small">
          <span className="muted">{t('recipes.vars')}</span>
          {VARS.map((v) => (
            <button key={v} type="button" className="chip mono" onClick={() => insertVar(v)} title={t(`recipes.var.${v.slice(2, -2)}`)}>
              {v}
            </button>
          ))}
        </div>
        <p className="muted small">{t('recipes.subscriptionNote')}</p>
      </section>

      {confirmDelete && (
        <Confirm
          title={t('recipes.deleteTitle', { name: r.name })}
          body={<p>{t('recipes.deleteBody')}</p>}
          confirmLabel={t('recipes.delete')}
          danger
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            await attempt(() => call('recipes:delete', { id: r.id }))
            await onSaved()
            onClose()
          }}
        />
      )}
      </div>
    </div>
  )
}
