import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Download, Plus } from 'lucide-react'
import { call } from '../api'
import { attempt, newId } from '../lib'
import { toast, useStore } from '../store'
import { AUTONOMY_LEVELS, BOT_ICONS, agentPolicy, type AuditEntry, type Bot, type Autonomy } from '../../../shared/bots'
import type { ModelChoice, Procedure, SkillInfo } from '../../../shared/types'
import { Button, Spinner, useGuide } from './ui'
import { Toolbar } from './chrome'
import { PopUp } from './PopUp'
import { ModelPicker } from './ModelPicker'
import { BotIcon, DegradeList } from './botParts'
import { BotApproveDialog } from './BotDialogs'
import { BotTrigger } from './BotTrigger'
import { BotHistory } from './BotHistory'
import { ProcedureEditor, blankStep } from './ProcedureEditor'

export type BotDraftInput = Omit<Bot, 'id' | 'routine' | 'pending' | 'createdAt' | 'updatedAt' | 'paused' | 'pausedReason' | 'approved' | 'origin'> & { id?: string }

export const blankBot = (projectId: string | null): BotDraftInput => ({
  projectId, name: '', icon: 'bot', description: '', basePrompt: '', suggested: null, autonomy: 'ask', expert: { web: true },
  skills: [], connectors: [], monthlyCapUsd: null, codexRunsCap: null
})

/** Formulario del bot: lo básico arriba, lo avanzado según el nivel de guía. */
export function BotEditor({ bot, onClose, onSaved }: { bot: BotDraftInput & { pending?: Bot['pending']; approved?: boolean; routine?: Bot['routine'] }; onClose: () => void; onSaved: () => Promise<void> }) {
  const { t } = useTranslation()
  const guide = useGuide()
  const projects = useStore((s) => s.projects)
  const settings = useStore((s) => s.settings)
  const [b, setB] = useState<BotDraftInput>(bot)
  const [id, setId] = useState(bot.id)
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const [skills, setSkills] = useState<SkillInfo[]>([])
  const [connectors, setConnectors] = useState<string[]>([])
  const [procedures, setProcedures] = useState<Procedure[]>([])
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [editing, setEditing] = useState<{ procedure: Procedure; isNew: boolean } | null>(null)
  const [approving, setApproving] = useState(false)
  const [pending, setPending] = useState(bot.pending ?? null)
  const [routine, setRoutine] = useState(bot.routine ?? null)

  const loadProcedures = useCallback(async () => {
    if (id) setProcedures((await attempt(() => call<Procedure[]>('procedures:list', { botId: id }))) ?? [])
  }, [id])
  useEffect(() => {
    void call<SkillInfo[]>('skills:installed').then(setSkills).catch(() => setSkills([]))
    void call<string[]>('connectors:list').then(setConnectors).catch(() => setConnectors([]))
  }, [])
  useEffect(() => {
    void loadProcedures()
    if (id) void call<AuditEntry[]>('bots:audit', { id }).then(setAudit).catch(() => setAudit([]))
  }, [id, pending, loadProcedures])

  const set = (patch: Partial<BotDraftInput>) => setB((x) => ({ ...x, ...patch }))
  const nameOk = b.name.trim().length > 0
  const promptOk = b.basePrompt.trim().length > 0
  const mode = b.suggested ?? (settings.newTaskModel === 'fixed' ? settings.defaultModel : settings.lastModel)
  const toggle = (key: 'skills' | 'connectors', v: string) => set({ [key]: b[key].includes(v) ? b[key].filter((x) => x !== v) : [...b[key], v] } as Partial<BotDraftInput>)

  const save = async (): Promise<string | null> => {
    setTried(true)
    if (!nameOk || !promptOk) return null
    setBusy(true)
    const botId = id ?? newId()
    const saved = await attempt(() => call<Bot>('bots:save', { ...b, id: botId, name: b.name.trim() }), { retry: false })
    setBusy(false)
    if (!saved) return null
    setId(saved.id)
    toast({ kind: 'success', text: t('bots.editor.saved') })
    await onSaved()
    return saved.id
  }

  const exportBot = async () => {
    const botId = id ?? (await save())
    if (!botId) return
    const r = await attempt(() => call<{ path: string; redactions: number } | null>('bots:export', { id: botId }), { retry: false })
    if (r) toast({ kind: 'success', text: t('bots.exported', { path: r.path }), detail: r.redactions ? t('bots.exportedRedacted', { count: r.redactions }) : undefined })
  }

  if (editing && id) {
    return <ProcedureEditor procedure={editing.procedure} isNew={editing.isNew} botMode={b.suggested} onClose={() => setEditing(null)} onSaved={loadProcedures} />
  }

  const provider = mode.provider
  const policy = agentPolicy({ autonomy: b.autonomy, skills: b.skills, connectors: b.connectors, expert: b.expert }, provider)
  const modeHint = provider === 'claude' || provider === 'google' ? 'bots.editor.modeHintSubscription' : provider === 'codex' ? 'bots.editor.modeHintCodex' : 'bots.editor.modeHintApi'

  return (
    <div className="screen-frame">
      <Toolbar
        title={b.name.trim() || t('bots.editor.newTitle')}
        leading={
          <button type="button" className="tool-btn" aria-label={t('common.back')} title={t('common.back')} onClick={onClose}>
            <ArrowLeft size={17} strokeWidth={1.75} aria-hidden />
          </button>
        }
      >
        <Button variant="ghost" icon={<Download size={14} aria-hidden />} onClick={() => void exportBot()}>
          {t('bots.export')}
        </Button>
        <Button variant="primary" busy={busy} onClick={() => void save()}>
          {t('common.save')}
        </Button>
      </Toolbar>
      <div className="screen bot-editor">
        {pending && (
          <div className="callout callout-warning" role="note">
            <div>
              <strong>{t('bots.pending.title')}</strong>
              <p>{t('bots.pending.body')}</p>
            </div>
            <Button variant="primary" onClick={() => setApproving(true)}>
              {t('bots.pending.review')}
            </Button>
          </div>
        )}

        <label className="stack">
          <span>{t('bots.editor.name')}</span>
          <input className="input" value={b.name} maxLength={60} aria-invalid={tried && !nameOk} aria-describedby="bot-name-err" onChange={(e) => set({ name: e.target.value })} />
          {tried && !nameOk && (
            <span id="bot-name-err" className="field-error" role="alert">
              {t('bots.editor.nameRequired')}
            </span>
          )}
          {guide !== 'guided' && <span className="muted small">{t('bots.editor.nameHint')}</span>}
        </label>

        <div className="stack" role="radiogroup" aria-label={t('bots.editor.icon')}>
          <span aria-hidden>{t('bots.editor.icon')}</span>
          <div
            className="row"
            onKeyDown={(e) => {
              // Radio accesible: una sola parada de tabulación y flechas para cambiar (como un grupo de radios nativo).
              const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
              if (!d) return
              e.preventDefault()
              const next = BOT_ICONS[(BOT_ICONS.indexOf(b.icon as (typeof BOT_ICONS)[number]) + d + BOT_ICONS.length) % BOT_ICONS.length]!
              set({ icon: next })
              requestAnimationFrame(() => e.currentTarget.querySelector<HTMLElement>('[aria-checked="true"]')?.focus())
            }}
          >
            {BOT_ICONS.map((i) => (
              <button key={i} type="button" role="radio" aria-checked={b.icon === i} tabIndex={b.icon === i ? 0 : -1} aria-label={t(`bots.icons.${i}`)} title={t(`bots.icons.${i}`)} className={`day-btn ${b.icon === i ? 'on' : ''}`} onClick={() => set({ icon: i })}>
                <BotIcon name={i} />
              </button>
            ))}
          </div>
        </div>

        <label className="stack">
          <span>{t('bots.editor.description')}</span>
          <input className="input" value={b.description} maxLength={400} onChange={(e) => set({ description: e.target.value })} />
        </label>

        <div className="field-inline">
          <span>{t('bots.editor.scope')}</span>
          <PopUp
            label={t('bots.editor.scope')}
            value={b.projectId ?? ''}
            onChange={(v) => set({ projectId: v || null })}
            options={[{ value: '', label: t('bots.scopeGlobal') }, ...projects.map((p) => ({ value: p.id, label: t('bots.scopeProject', { name: p.name }) }))]}
          />
        </div>

        <label className="stack">
          <span>{t('bots.editor.prompt')}</span>
          <textarea className="input" rows={8} value={b.basePrompt} aria-invalid={tried && !promptOk} aria-describedby="bot-prompt-hint" onChange={(e) => set({ basePrompt: e.target.value })} />
          {tried && !promptOk ? (
            <span id="bot-prompt-hint" className="field-error" role="alert">
              {t('bots.editor.promptRequired')}
            </span>
          ) : (
            <span id="bot-prompt-hint" className="muted small">
              {t('bots.editor.promptHint')}
            </span>
          )}
        </label>

        <fieldset className="stack">
          <legend>{t('bots.editor.mode')}</legend>
          <div className="step-model">
            <PopUp
              label={t('bots.editor.mode')}
              value={b.suggested ? 'custom' : 'default'}
              onChange={(v) => set({ suggested: v === 'default' ? null : (mode as ModelChoice) })}
              options={[
                { value: 'default', label: t('bots.editor.modeNone') },
                { value: 'custom', label: t('bots.editor.modeCustom') }
              ]}
            />
            {b.suggested && <ModelPicker value={b.suggested} onChange={(m) => set({ suggested: m })} label={t('bots.editor.mode')} />}
          </div>
          <span className="muted small">{t(modeHint)}</span>
        </fieldset>

        <fieldset className="stack" role="radiogroup" aria-label={t('bots.editor.autonomy')}>
          <legend>{t('bots.editor.autonomy')}</legend>
          {AUTONOMY_LEVELS.map((a: Autonomy) => (
            <label key={a} className="choice-radio">
              <input type="radio" name="autonomy" checked={b.autonomy === a} onChange={() => set({ autonomy: a })} />
              <span>
                <strong>{t(`bots.autonomy.${a}`)}</strong>
                <span className="muted small">{t(`bots.autonomy.${a}Hint`)}</span>
              </span>
            </label>
          ))}
          <p className="muted small">{t('bots.received.alwaysAsk')}</p>
          <DegradeList keys={policy.degraded} />
          {guide === 'expert' && <code className="small mono">{[...policy.args, provider === 'codex' ? `-s ${policy.sandbox}` : ''].join(' ')}</code>}
        </fieldset>

        {guide !== 'guided' && (
          <>
            <fieldset className="stack">
              <legend>{t('bots.editor.skills')}</legend>
              {skills.length === 0 ? <span className="muted small">{t('bots.editor.skillsNone')}</span> : skills.filter((s) => s.enabled).map((s) => (
                <label key={s.name} className="check">
                  <input type="checkbox" checked={b.skills.includes(s.name)} onChange={() => toggle('skills', s.name)} />
                  {s.name}
                </label>
              ))}
            </fieldset>
            <fieldset className="stack">
              <legend>{t('bots.editor.connectors')}</legend>
              {connectors.length === 0 ? <span className="muted small">{t('bots.editor.connectorsNone')}</span> : connectors.map((c) => (
                <label key={c} className="check">
                  <input type="checkbox" checked={b.connectors.includes(c)} onChange={() => toggle('connectors', c)} />
                  {c}
                </label>
              ))}
              <span className="muted small">{t('bots.editor.connectorsHint')}</span>
            </fieldset>
            <label className="stack">
              <span>{t('bots.editor.cap')}</span>
              <input
                className="input narrow"
                type="number"
                min={0}
                step={0.5}
                value={b.monthlyCapUsd ?? ''}
                onChange={(e) => set({ monthlyCapUsd: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) })}
              />
              <span className="muted small">{t('bots.editor.capHint')}</span>
            </label>
          </>
        )}

        {guide === 'expert' && (
          <>
            <label className="check">
              <input type="checkbox" checked={b.expert.web} onChange={(e) => set({ expert: { ...b.expert, web: e.target.checked } })} />
              {t('bots.editor.web')}
            </label>
            <label className="stack">
              <span>{t('bots.editor.codexCap')}</span>
              <input
                className="input narrow"
                type="number"
                min={0}
                max={1000}
                value={b.codexRunsCap ?? ''}
                placeholder="10"
                onChange={(e) => set({ codexRunsCap: e.target.value === '' ? null : Math.max(0, Math.round(Number(e.target.value))) })}
              />
            </label>
          </>
        )}

        <section className="stack" aria-labelledby="bot-procedures">
          <div className="row-between">
            <h2 id="bot-procedures" className="section-title">{t('bots.editor.procedures')}</h2>
            <Button
              variant="ghost"
              icon={<Plus size={14} aria-hidden />}
              disabled={!id}
              onClick={() => id && setEditing({ isNew: true, procedure: { id: newId(), botId: id, name: t('procedures.newName'), steps: [blankStep(t('procedures.newStep'))] } })}
            >
              {t('bots.editor.addProcedure')}
            </Button>
          </div>
          <p className="muted small">{id ? t('bots.editor.proceduresHint') : t('bots.editor.saveFirst')}</p>
          {id && procedures.length === 0 && <p className="muted small">{t('bots.editor.noProcedures')}</p>}
          <ul className="plain-list">
            {procedures.map((r) => (
              <li key={r.id} className="row-between">
                <span>
                  {r.name} <span className="muted small">· {t('procedures.stepsCount', { count: r.steps.length })}</span>
                </span>
                <Button variant="ghost" onClick={() => setEditing({ isNew: false, procedure: structuredClone(r) })}>
                  {t('procedures.edit')}
                </Button>
              </li>
            ))}
          </ul>
        </section>

        {id && (
          <BotTrigger
            key={`${routine?.id ?? 'none'}-${procedures.length}`}
            botId={id}
            projectId={b.projectId}
            procedures={procedures}
            routine={routine}
            mode={mode}
            onChanged={async () => {
              setRoutine(((await attempt(() => call<Bot[]>('bots:list'))) ?? []).find((x) => x.id === id)?.routine ?? null)
              await onSaved()
            }}
          />
        )}

        {id && <BotHistory botId={id} />}

        {audit.length > 0 && (
          <details>
            <summary>{t('bots.audit.title')}</summary>
            <ul className="plain-list small">
              {audit.map((e) => (
                <li key={e.id}>
                  {new Date(e.ts).toLocaleString()} · {t(`bots.audit.${e.action}`, { defaultValue: e.action })} · {e.source} {e.detail && `· ${e.detail}`}
                </li>
              ))}
            </ul>
          </details>
        )}
        {busy && <Spinner />}
      </div>
      {approving && id && pending && (
        <BotApproveDialog
          botId={id}
          name={b.name}
          pending={pending}
          connectorsAvailable={connectors}
          onClose={() => setApproving(false)}
          onApproved={async (nb) => {
            setApproving(false)
            setPending(null)
            setB((x) => ({ ...x, autonomy: nb.autonomy, connectors: nb.connectors, skills: nb.skills }))
            await onSaved()
          }}
        />
      )}
    </div>
  )
}
