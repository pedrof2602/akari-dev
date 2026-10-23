import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle } from 'lucide-react'
import { call } from '../api'
import { attempt, errorText } from '../lib'
import { toast, useStore } from '../store'
import { AUTONOMY_LEVELS, type Autonomy, type Bot, type BotDraft, type BotPending, type BotTemplateInfo, type ImportPreview, type LibrarySkill } from '../../../shared/bots'
import type { SkillInfo } from '../../../shared/types'
import { PreviewDialog } from '../screens/SkillsScreen'
import { Button, Dialog, Spinner } from './ui'
import { PopUp } from './PopUp'
import { BotIcon } from './botParts'

/** Dónde se usa el bot: todos los proyectos o uno. */
export function ScopeField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation()
  const projects = useStore((s) => s.projects)
  return (
    <div className="field-inline">
      <span>{t('bots.editor.scope')}</span>
      <PopUp label={t('bots.editor.scope')} value={value} onChange={onChange} options={[{ value: '', label: t('bots.scopeGlobal') }, ...projects.map((p) => ({ value: p.id, label: t('bots.scopeProject', { name: p.name }) }))]} />
    </div>
  )
}

/** Nuevo bot: desde una plantilla (un clic), describiéndolo, o en blanco. */
export function BotCreateDialog({ templates, onCreated, onDraft, onBlank, onClose }: { templates: BotTemplateInfo[]; onCreated: (b: Bot) => void; onDraft: (d: BotDraft, projectId: string | null) => void; onBlank: (projectId: string | null) => void; onClose: () => void }) {
  const { t } = useTranslation()
  const current = useStore((s) => s.projectId)
  const [scope, setScope] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const projectId = scope || null

  const fromTemplate = async (id: string) => {
    setBusy(id)
    const b = await attempt(() => call<Bot>('bots:fromTemplate', { templateId: id, projectId }), { retry: false })
    setBusy(null)
    if (b) {
      toast({ kind: 'success', text: t('bots.created', { name: b.name }) })
      onCreated(b)
    }
  }
  const propose = async () => {
    setBusy('draft')
    const d = await attempt(() => call<BotDraft>('bots:draft', { description: text }), { retry: false })
    setBusy(null)
    if (d) onDraft(d, projectId)
  }

  return (
    <Dialog title={t('bots.create.title')} onClose={onClose} wide>
      <div className="stack">
        <ScopeField value={scope} onChange={setScope} />
        {current && <p className="muted small">{t('bots.create.scopeHint')}</p>}
        <h3 className="section-title">{t('bots.create.fromTemplate')}</h3>
        <p className="muted small">{t('bots.create.templateHint')}</p>
        <ul className="template-grid" aria-label={t('bots.create.fromTemplate')}>
          {templates.map((x) => (
            <li key={x.id}>
              <button type="button" className="choice" disabled={!!busy} onClick={() => void fromTemplate(x.id)}>
                <BotIcon name={x.icon} size={20} />
                <span>
                  <strong>{x.name}</strong>
                  <span className="muted small">{x.description}</span>
                  <span className="muted small">{t(`bots.autonomy.${x.autonomy}`)}</span>
                </span>
                {busy === x.id && <Spinner />}
              </button>
            </li>
          ))}
        </ul>
        <h3 className="section-title">{t('bots.create.describe')}</h3>
        <label className="stack">
          <span className="sr-only">{t('bots.create.describe')}</span>
          <textarea className="input" rows={3} value={text} placeholder={t('bots.create.describePlaceholder')} onChange={(e) => setText(e.target.value)} />
        </label>
        <div className="row">
          <Button busy={busy === 'draft'} disabled={text.trim().length < 3 || !!busy} onClick={() => void propose()}>
            {t('bots.create.propose')}
          </Button>
          <Button variant="ghost" onClick={() => onBlank(projectId)}>
            {t('bots.create.blank')}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

/** Importar: se muestra TODO el contenido del archivo antes de instalar. */
export function BotImportDialog({ preview, onInstalled, onClose }: { preview: ImportPreview; onInstalled: (b: Bot) => void; onClose: () => void }) {
  const { t } = useTranslation()
  const [scope, setScope] = useState('')
  const [busy, setBusy] = useState(false)
  const danger = preview.warnings.some((w) => w.severity === 'danger')

  const install = async () => {
    setBusy(true)
    const b = await attempt(() => call<Bot>('bots:importInstall', { previewId: preview.previewId, projectId: scope || null }), { retry: false })
    setBusy(false)
    if (b) {
      toast({ kind: 'success', text: t('bots.import.installed', { name: b.name }) })
      onInstalled(b)
    }
  }

  return (
    <Dialog
      title={t('bots.import.title')}
      onClose={onClose}
      wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} busy={busy} onClick={() => void install()}>
            {t('bots.import.install')}
          </Button>
        </>
      }
    >
      <div className="stack">
        <p>{t('bots.import.intro')}</p>
        <p className="muted small">{t('bots.import.source', { source: preview.source })}</p>
        <BotPreviewContent preview={preview} scope={<ScopeField value={scope} onChange={setScope} />} />
      </div>
    </Dialog>
  )
}

/** Aprobar lo que pide un bot importado: nivel, conectores y habilidades propias. */
export function BotApproveDialog({
  botId, name, pending, connectorsAvailable, onClose, onApproved
}: {
  botId: string
  name: string
  pending: BotPending
  connectorsAvailable: string[]
  onClose: () => void
  onApproved: (b: Bot) => Promise<void>
}) {
  const { t } = useTranslation()
  const [autonomy, setAutonomy] = useState<Autonomy>(pending.autonomy)
  const [connectors, setConnectors] = useState<string[]>([])
  const [installSkills, setInstallSkills] = useState(false)
  const [busy, setBusy] = useState(false)

  const approve = async () => {
    setBusy(true)
    try {
      const b = await call<Bot>('bots:approve', { id: botId, autonomy, connectors, installSkills })
      toast({ kind: 'success', text: t('bots.approve.done', { name }) })
      await onApproved(b)
    } catch (e) {
      toast({ kind: 'error', text: errorText(e).text })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={t('bots.approve.title', { name })}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void approve()}>
            {t('bots.approve.approve')}
          </Button>
        </>
      }
    >
      <div className="stack">
        <p>{t('bots.approve.intro')}</p>
        <fieldset className="stack" role="radiogroup" aria-label={t('bots.editor.autonomy')}>
          <legend>{t('bots.editor.autonomy')}</legend>
          {AUTONOMY_LEVELS.map((a) => (
            <label key={a} className="choice-radio">
              <input type="radio" name="approve-autonomy" checked={autonomy === a} onChange={() => setAutonomy(a)} />
              <span>
                <strong>{t(`bots.autonomy.${a}`)}</strong>
                <span className="muted small">{t(`bots.autonomy.${a}Hint`)}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <fieldset className="stack">
          <legend>{t('bots.approve.connectors')}</legend>
          {pending.connectors.length === 0 && <span className="muted small">{t('bots.received.none')}</span>}
          {pending.connectors.map((c) => (
            <label key={c} className="check">
              <input type="checkbox" checked={connectors.includes(c)} onChange={() => setConnectors((x) => (x.includes(c) ? x.filter((y) => y !== c) : [...x, c]))} />
              {c} {!connectorsAvailable.includes(c) && <span className="muted small">({t('bots.approve.connectorMissing')})</span>}
            </label>
          ))}
        </fieldset>
        <LibrarySkills items={pending.skills ?? []} note={t('bots.skills.approveNote')} />
        {pending.ownSkills.length > 0 && (
          <label className="check">
            <input type="checkbox" checked={installSkills} onChange={(e) => setInstallSkills(e.target.checked)} />
            {t('bots.approve.installSkills', { names: pending.ownSkills.map((s) => s.name).join(', ') })}
          </label>
        )}
      </div>
    </Dialog>
  )
}

/** "dueño/repo" de un enlace de GitHub, para mostrar de dónde sale una habilidad. */
const repoOf = (url: string) => new URL(url).pathname.split('/').slice(1, 3).join('/')

/**
 * Habilidades de biblioteca que usaba un bot importado: cuáles ya tenés y, de las que faltan, un botón para instalarla
 * viendo antes qué trae (la misma vista previa y el mismo chequeo que en Habilidades).
 */
function LibrarySkills({ items, note }: { items: Omit<LibrarySkill, 'installed'>[]; note?: string }) {
  const { t } = useTranslation()
  const [have, setHave] = useState<string[] | null>(null)
  const [open, setOpen] = useState<{ source: string; path?: string } | null>(null)
  const load = () =>
    void call<SkillInfo[]>('skills:installed')
      .then((x) => setHave(x.map((s) => s.name)))
      .catch(() => setHave([]))
  useEffect(load, [])
  if (!items.length) return null
  const missing = have ? items.filter((s) => !have.includes(s.name)) : []

  return (
    <section className="stack" aria-labelledby="bot-library-skills" aria-busy={!have}>
      <h3 id="bot-library-skills" className="section-title">
        {t('bots.skills.title')}
      </h3>
      {missing.length > 0 && <p className="callout callout-info">{t('bots.skills.recommend', { count: missing.length })}</p>}
      <ul className="plain-list stack">
        {items.map((s) => {
          const ok = !!have?.includes(s.name)
          return (
            <li key={s.name} className="row-between">
              <span>
                <strong>{s.name}</strong>{' '}
                <span className="muted small">
                  {!have
                    ? ''
                    : ok
                      ? t('bots.skills.have')
                      : !s.source
                        ? t('bots.skills.notFound')
                        : t(s.guessed ? 'bots.skills.guessed' : 'bots.skills.from', { origin: repoOf(s.source) })}
                </span>
              </span>
              {have && !ok && s.source && (
                <Button onClick={() => setOpen({ source: s.source! })} aria-label={t('bots.skills.installOne', { name: s.name })}>
                  {t('skills.install')}
                </Button>
              )}
            </li>
          )
        })}
      </ul>
      {note && <p className="muted small">{note}</p>}
      {open && (
        <PreviewDialog
          source={open.source}
          path={open.path}
          onPick={(path) => setOpen({ ...open, path })}
          onClose={() => setOpen(null)}
          onInstalled={() => {
            setOpen(null)
            load()
          }}
        />
      )}
    </section>
  )
}

/** Todo lo que trae un bot de terceros (avisos, prompt, permisos pedidos, habilidades y procedimientos), para verlo antes de instalar. */
export function BotPreviewContent({ preview, scope }: { preview: ImportPreview; scope?: React.ReactNode }) {
  const { t } = useTranslation()
  const danger = preview.warnings.some((w) => w.severity === 'danger')
  return (
    <>
      {preview.warnings.length > 0 && (
        <div className={`callout ${danger ? 'callout-danger' : 'callout-warning'}`} role="alert">
          <AlertTriangle size={16} aria-hidden />
          <div>
            <strong>{t('bots.import.warnTitle')}</strong>
            <p>{t('bots.import.warnBody')}</p>
            <ul className="plain-list small">
              {preview.warnings.map((w, i) => (
                <li key={i}>
                  <span className="chip">{t(`bots.import.severity.${w.severity}`)}</span> {t(`bots.import.finding.${w.key}`, { defaultValue: w.key })} — {w.where}: <code>{w.line}</code>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <p className="callout callout-info">{t('bots.import.installNote')}</p>
      <h3 className="section-title">
        <BotIcon name={preview.icon} /> {preview.name}
      </h3>
      <p>{preview.description}</p>
      {scope}
      <h3 className="section-title">{t('bots.received.prompt')}</h3>
      <pre className="code-block">{preview.basePrompt}</pre>
      <h3 className="section-title">{t('bots.import.requested')}</h3>
      <p>{t('bots.import.requestedLevel', { level: t(`bots.autonomy.${preview.autonomy}`) })}</p>
      <p>
        <strong>{t('bots.received.connectors')}:</strong> {preview.connectors.length ? preview.connectors.join(', ') : t('bots.received.none')}
      </p>
      {preview.ownSkills.length === 0 && preview.librarySkills.length === 0 && (
        <p>
          <strong>{t('bots.received.skills')}:</strong> {t('bots.received.none')}
        </p>
      )}
      <LibrarySkills items={preview.librarySkills} />
      {preview.ownSkills.map((s) => (
        <details key={s.name} open>
          <summary>{t('bots.import.ownSkill', { name: s.name })}</summary>
          <p className="muted small">{s.description}</p>
          <pre className="code-block">{s.body}</pre>
        </details>
      ))}
      <h3 className="section-title">{t('bots.editor.procedures')}</h3>
      {preview.procedures.map((r, ri) => (
        <details key={ri} open>
          <summary>{r.name}</summary>
          <ol>
            {r.steps.map((s, i) => (
              <li key={i}>
                <strong>{s.name}</strong> {s.pause && <span className="muted small">({t('procedures.pausesTag')})</span>}
                <pre className="code-block">{s.prompt}</pre>
              </li>
            ))}
          </ol>
        </details>
      ))}
    </>
  )
}
