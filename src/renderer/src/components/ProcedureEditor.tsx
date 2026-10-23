import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowLeft, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { call } from '../api'
import { attempt, newId } from '../lib'
import { toast } from '../store'
import { SPECKIT_COMMANDS, type ModelChoice, type Procedure, type ProcedureStep } from '../../../shared/types'
import { Button, Confirm, Help, useGuide } from './ui'
import { Toolbar } from './chrome'
import { PopUp } from './PopUp'
import { StepModelField } from './procedureParts'

const VARS = ['{{objetivo}}', '{{resultado_anterior}}', '{{diff}}'] as const

export const blankStep = (name: string): ProcedureStep => ({ id: newId(), name, model: null, pause: false, prompt: 'Objetivo: {{objetivo}}\n\n{{resultado_anterior}}' })

/** Un procedimiento es una lista: los pasos se editan uno debajo del otro, sin lienzo. */
export function ProcedureEditor({ procedure, botMode, isNew, onClose, onSaved }: { procedure: Procedure; botMode: ModelChoice | null; isNew: boolean; onClose: () => void; onSaved: () => Promise<void> }) {
  const { t } = useTranslation()
  const guide = useGuide()
  const [p, setP] = useState(procedure)
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const setStep = (i: number, patch: Partial<ProcedureStep>) => setP((x) => ({ ...x, steps: x.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) }))
  const move = (i: number, d: -1 | 1) =>
    setP((x) => {
      const steps = [...x.steps]
      ;[steps[i], steps[i + d]] = [steps[i + d]!, steps[i]!]
      return { ...x, steps }
    })
  const nameOk = p.name.trim().length > 0

  const save = async () => {
    setTried(true)
    if (!nameOk) return
    setBusy(true)
    const ok = await attempt(() => call('procedures:save', { ...p, name: p.name.trim(), steps: p.steps.map((s) => ({ ...s, name: s.name.trim() || t('procedures.newStep') })) }), { retry: false })
    setBusy(false)
    if (ok === undefined) return
    toast({ kind: 'success', text: t('procedures.saved') })
    await onSaved()
    onClose()
  }

  return (
    <div className="screen-frame">
      <Toolbar
        title={p.name.trim() || t('procedures.newName')}
        leading={
          <button type="button" className="tool-btn" aria-label={t('common.back')} title={t('common.back')} onClick={onClose}>
            <ArrowLeft size={17} strokeWidth={1.75} aria-hidden />
          </button>
        }
      >
        <Help term="procedure" />
        {!isNew && (
          <Button variant="ghost" onClick={() => setConfirmDelete(true)}>
            {t('procedures.delete')}…
          </Button>
        )}
        <Button variant="primary" busy={busy} onClick={() => void save()}>
          {t('common.save')}
        </Button>
      </Toolbar>
      <div className="screen procedure-editor">
        <label className="stack">
          <span>{t('procedures.name')}</span>
          <input className="input" value={p.name} maxLength={120} aria-invalid={tried && !nameOk} aria-describedby="proc-name-err" onChange={(e) => setP({ ...p, name: e.target.value })} />
          {tried && !nameOk && (
            <span id="proc-name-err" className="field-error" role="alert">
              {t('procedures.nameRequired')}
            </span>
          )}
        </label>

        <ol className="proc-steps" aria-label={t('procedures.stepsLabel', { name: p.name })}>
          {p.steps.map((s, i) => (
            <li key={s.id} className="proc-step">
              <div className="row-between">
                <h2 className="section-title">{t('procedures.stepN', { n: i + 1 })}</h2>
                <div className="row">
                  <Button variant="ghost" icon={<ArrowUp size={14} aria-hidden />} disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('procedures.moveUp', { n: i + 1 })} title={t('procedures.moveUp', { n: i + 1 })} />
                  <Button variant="ghost" icon={<ArrowDown size={14} aria-hidden />} disabled={i === p.steps.length - 1} onClick={() => move(i, 1)} aria-label={t('procedures.moveDown', { n: i + 1 })} title={t('procedures.moveDown', { n: i + 1 })} />
                  <Button
                    variant="ghost"
                    icon={<Trash2 size={14} aria-hidden />}
                    disabled={p.steps.length === 1}
                    onClick={() => setP((x) => ({ ...x, steps: x.steps.filter((_, j) => j !== i) }))}
                    aria-label={t('procedures.removeStep', { n: i + 1 })}
                    title={t('procedures.removeStep', { n: i + 1 })}
                  />
                </div>
              </div>
              <label className="field-inline">
                <span>{t('procedures.stepName')}</span>
                <input className="input" value={s.name} maxLength={120} onChange={(e) => setStep(i, { name: e.target.value })} />
              </label>
              <div className="field-inline">
                <span>{t('procedures.model')}</span>
                <StepModelField value={s.model} onChange={(model) => setStep(i, { model })} label={t('procedures.modelOf', { step: s.name })} botMode={botMode} />
              </div>
              <label className="stack">
                <span>{t('procedures.prompt')}</span>
                <textarea className="input" rows={5} value={s.prompt} onChange={(e) => setStep(i, { prompt: e.target.value })} />
              </label>
              <div className="row small wrap">
                <span className="muted">{t('procedures.vars')}</span>
                {VARS.map((v) => (
                  <button key={v} type="button" className="chip mono" onClick={() => setStep(i, { prompt: `${s.prompt}${s.prompt.endsWith('\n') || !s.prompt ? '' : '\n\n'}${v}` })} title={t(`procedures.var.${v.slice(2, -2)}`)}>
                    {v}
                  </button>
                ))}
              </div>
              <label className="check">
                <input type="checkbox" checked={s.pause} onChange={(e) => setStep(i, { pause: e.target.checked })} />
                {t('procedures.pause')}
              </label>
              {guide !== 'guided' && (
                <label className="check">
                  <input type="checkbox" checked={!!s.plan} onChange={(e) => setStep(i, { plan: e.target.checked || undefined })} />
                  <span>
                    {t('procedures.plan')} <span className="muted small">· {t('procedures.planHint')}</span>
                  </span>
                </label>
              )}
              {guide === 'expert' && (
                <div className="field-inline">
                  <span>{t('procedures.speckit')}</span>
                  <PopUp
                    label={t('procedures.speckit')}
                    value={s.speckit ?? ''}
                    onChange={(v) => setStep(i, { speckit: v ? (v as ProcedureStep['speckit']) : undefined })}
                    options={[{ value: '', label: t('procedures.speckitNone') }, ...SPECKIT_COMMANDS.map((c) => ({ value: c, label: `speckit-${c}` }))]}
                  />
                </div>
              )}
              {guide === 'expert' && s.speckit && <p className="muted small">{t('procedures.speckitHint')}</p>}
            </li>
          ))}
        </ol>
        <div>
          <Button icon={<Plus size={14} aria-hidden />} onClick={() => setP((x) => ({ ...x, steps: [...x.steps, blankStep(t('procedures.newStep'))] }))}>
            {t('procedures.addStep')}
          </Button>
        </div>
        <p className="muted small">{t('procedures.subscriptionNote')}</p>
      </div>
      {confirmDelete && (
        <Confirm
          title={t('procedures.deleteTitle', { name: p.name })}
          body={<p>{t('procedures.deleteBody')}</p>}
          confirmLabel={t('procedures.delete')}
          danger
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            await attempt(() => call('procedures:delete', { id: p.id }))
            await onSaved()
            onClose()
          }}
        />
      )}
    </div>
  )
}
