import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { CircleCheck, FileCode, FolderGit2, OctagonAlert, Plus, Search, Sparkles, Star, TriangleAlert } from 'lucide-react'
import { call } from '../api'
import { attempt, errorText } from '../lib'
import { toast } from '../store'
import type { SkillBundle, SkillCatalog, SkillFinding, SkillInfo, SkillPreview } from '../../../shared/types'
import { Button, Confirm, Dialog, EmptyState, Help, Spinner } from '../components/ui'
import { Toolbar } from '../components/chrome'

type Tab = 'explore' | 'installed'

export function SkillsScreen() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<Tab>('explore')
  const [installed, setInstalled] = useState<SkillInfo[] | null>(null)
  const [preview, setPreview] = useState<{ source: string; path?: string } | null>(null)
  const [bundle, setBundle] = useState<string | null>(null)
  const [fromGitHub, setFromGitHub] = useState(false)
  // null: cerrado; '': crear; un nombre: editar esa habilidad.
  const [editing, setEditing] = useState<string | null>(null)
  const [catalogTick, setCatalogTick] = useState(0)

  const loadInstalled = useCallback(async () => setInstalled((await attempt(() => call<SkillInfo[]>('skills:installed'))) ?? []), [])
  useEffect(() => void loadInstalled(), [loadInstalled])

  const done = () => {
    setPreview(null)
    setBundle(null)
    void loadInstalled()
    setCatalogTick((n) => n + 1)
  }

  return (
    <div className="screen-frame">
      <Toolbar title={t('nav.skills')}>
        <Help term="skill" />
        <Button icon={<Plus size={15} aria-hidden />} onClick={() => setEditing('')}>
          {t('skills.create')}…
        </Button>
        <Button icon={<FolderGit2 size={15} aria-hidden />} onClick={() => setFromGitHub(true)}>
          {t('skills.fromGitHub')}…
        </Button>
      </Toolbar>
      <div className="screen skills">
      <div className="tabs" role="tablist" aria-label={t('nav.skills')}>
        {(['explore', 'installed'] as const).map((x) => (
          <button key={x} type="button" role="tab" id={`tab-${x}`} aria-selected={tab === x} aria-controls={`panel-${x}`} className={`tab ${tab === x ? 'selected' : ''}`} onClick={() => setTab(x)}>
            {x === 'installed' && installed ? t('skills.tabs.installedCount', { count: installed.length }) : t(`skills.tabs.${x}`)}
          </button>
        ))}
      </div>
      <div className="tab-panel" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'explore' ? (
          <Explore key={catalogTick} onAdd={(s) => setPreview({ source: s.source! })} onGitHub={() => setFromGitHub(true)} />
        ) : (
          <Installed items={installed} reload={loadInstalled} onExplore={() => setTab('explore')} onEdit={setEditing} />
        )}
      </div>
      {fromGitHub && (
        <FromGitHub
          onClose={() => setFromGitHub(false)}
          onSubmit={(url) => {
            setFromGitHub(false)
            setPreview({ source: url })
          }}
        />
      )}
      {preview && (
        <PreviewDialog
          key={`${preview.source}|${preview.path ?? ''}`}
          {...preview}
          onPick={(path) => setPreview({ ...preview, path })}
          onBundle={(source) => {
            setPreview(null)
            setBundle(source)
          }}
          onClose={() => setPreview(null)}
          onInstalled={done}
        />
      )}
      {editing !== null && (
        <SkillEditor
          name={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            void loadInstalled()
          }}
        />
      )}
      {bundle && <BundleDialog source={bundle} onClose={() => setBundle(null)} onInstalled={done} />}
      </div>
    </div>
  )
}

function Explore({ onAdd, onGitHub }: { onAdd: (s: SkillInfo) => void; onGitHub: () => void }) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [catalog, setCatalog] = useState<SkillCatalog | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    const h = setTimeout(async () => {
      const c = await attempt(() => call<SkillCatalog>('skills:catalog', { query }))
      setCatalog(c ?? { items: [], fallback: true })
      setLoading(false)
    }, 300)
    return () => clearTimeout(h)
  }, [query])

  return (
    <>
      <div className="search">
        <label className="input-icon grow">
          <Search size={15} aria-hidden />
          <span className="sr-only">{t('skills.search')}</span>
          <input className="input" type="search" value={query} placeholder={t('skills.search')} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>
      {catalog?.fallback && (
        <p className="callout callout-warning" role="status">
          <TriangleAlert size={16} aria-hidden /> {t('skills.catalogDown')}
        </p>
      )}
      {loading && !catalog ? (
        <Spinner label={t('skills.searching')} />
      ) : catalog && catalog.items.length === 0 ? (
        <EmptyState icon={<Search size={22} />} title={t('skills.noResults')} body={t('skills.noResultsBody')} action={<Button onClick={onGitHub}>{t('skills.fromGitHub')}</Button>} />
      ) : (
        <div className="cards" aria-busy={loading}>
          {catalog?.items.map((s) => (
            <article key={`${s.origin}/${s.name}`} className="card">
              <h3>{s.name}</h3>
              <p className="clamp-3">{s.description}</p>
              <div className="card-foot">
                <span className="muted small truncate" title={s.source ?? undefined}>
                  {s.origin}
                  {s.stars ? (
                    <>
                      {' '}
                      · <Star size={11} aria-hidden /> {compact(s.stars)}
                    </>
                  ) : null}
                </span>
                {s.installed ? (
                  <span className="chip">
                    <CircleCheck size={12} aria-hidden /> {t('skills.installedChip')}
                  </span>
                ) : (
                  <Button variant="secondary" onClick={() => onAdd(s)} aria-label={t('skills.addNamed', { name: s.name })}>
                    {t('skills.add')}
                  </Button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  )
}

function Installed({ items, reload, onExplore, onEdit }: { items: SkillInfo[] | null; reload: () => Promise<void>; onExplore: () => void; onEdit: (name: string) => void }) {
  const { t } = useTranslation()
  const [removing, setRemoving] = useState<SkillInfo | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  if (!items) return <Spinner />
  if (!items.length) return <EmptyState icon={<Sparkles size={22} />} title={t('skills.emptyTitle')} body={t('skills.emptyBody')} action={<Button variant="primary" onClick={onExplore}>{t('skills.explore')}</Button>} />
  const toggle = async (s: SkillInfo, enabled: boolean) => {
    setBusy(s.name)
    await attempt(() => call('skills:toggle', { name: s.name, enabled }))
    await reload()
    setBusy(null)
  }
  return (
    <>
      <ul className="skill-list">
        {items.map((s) => (
          <li key={s.name} className="skill-row">
            <div className="truncate">
              <strong>{s.name}</strong>
              <p className="muted small clamp-2">{s.description || t('skills.noDescription')}</p>
              <span className="muted small">{s.mine ? t('skills.mine') : s.managed ? s.origin : t('skills.manual')}</span>
            </div>
            {s.managed ? (
              <div className="skill-actions">
                <span className="muted small" aria-hidden>
                  {s.enabled ? t('skills.enabled') : t('skills.disabled')}
                </span>
                <label className="switch" title={s.enabled ? t('skills.enabled') : t('skills.disabled')}>
                  <input type="checkbox" role="switch" checked={s.enabled} disabled={busy === s.name} onChange={(e) => void toggle(s, e.target.checked)} />
                  <span className="switch-track" aria-hidden />
                  <span className="sr-only">{t('skills.enabledNamed', { name: s.name })}</span>
                </label>
                {s.mine && (
                  <Button variant="ghost" onClick={() => onEdit(s.name)} aria-label={t('skills.editTitle', { name: s.name })}>
                    {t('skills.edit')}
                  </Button>
                )}
                <Button variant="ghost" onClick={() => setRemoving(s)}>
                  {t('skills.uninstall')}
                </Button>
              </div>
            ) : (
              <span className="chip" title={t('skills.manualHint')}>
                {t('skills.manualChip')}
              </span>
            )}
          </li>
        ))}
      </ul>
      <p className="muted small">{t('skills.whereNote')}</p>
      {removing && (
        <Confirm
          title={t('skills.uninstallTitle', { name: removing.name })}
          body={<p>{t('skills.uninstallBody')}</p>}
          confirmLabel={t('skills.uninstall')}
          danger
          busy={busy === removing.name}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            setBusy(removing.name)
            const ok = await attempt(() => call<{ undo: { ok: boolean; log: string } | null }>('skills:uninstall', { name: removing.name }), { retry: false })
            setBusy(null)
            setRemoving(null)
            await reload()
            if (ok !== undefined) toast({ kind: 'success', text: t('skills.uninstalled', { name: removing.name }) })
            if (ok?.undo && !ok.undo.ok) toast({ kind: 'error', text: t('skills.undoFailed', { name: removing.name }), detail: ok.undo.log.split('\n').slice(-3).join('\n') })
          }}
        />
      )}
    </>
  )
}

/** Crea (name = '') o edita una habilidad propia; al editar, el nombre queda fijo. */
function SkillEditor({ name: initial, onClose, onSaved }: { name: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation()
  const editing = initial !== ''
  const [name, setName] = useState(initial)
  const [description, setDescription] = useState('')
  const [body, setBody] = useState('')
  const [loaded, setLoaded] = useState(!editing)
  const [busy, setBusy] = useState(false)
  const valid = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name) && description.trim() !== '' && body.trim() !== ''

  useEffect(() => {
    if (!editing) return
    void attempt(() => call<{ description: string; body: string }>('skills:own', { name: initial })).then((r) => {
      if (!r) return onClose()
      setDescription(r.description)
      setBody(r.body)
      setLoaded(true)
    })
    // Solo al abrir: onClose cambia en cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial])

  const save = async () => {
    setBusy(true)
    const ok = await attempt(() => call(editing ? 'skills:edit' : 'skills:create', { name, description, body }).then(() => true), { retry: false })
    setBusy(false)
    if (!ok) return
    toast({ kind: 'success', text: t(editing ? 'skills.saved' : 'skills.created', { name }) })
    onSaved()
  }

  return (
    <Dialog
      title={editing ? t('skills.editTitle', { name: initial }) : t('skills.create')}
      onClose={onClose}
      wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={!valid || !loaded || busy} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      {!loaded ? (
        <Spinner />
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            if (valid && !busy) void save()
          }}
        >
          <label className="field">
            <span className="field-label">{t('skills.nameLabel')}</span>
            <input className="input mono" data-autofocus={!editing || undefined} value={name} readOnly={editing} maxLength={64} onChange={(e) => setName(e.target.value)} />
            {!editing && <span className="muted small">{t('skills.nameHint')}</span>}
          </label>
          <label className="field">
            <span className="field-label">{t('skills.descriptionLabel')}</span>
            <input className="input" data-autofocus={editing || undefined} value={description} maxLength={400} onChange={(e) => setDescription(e.target.value)} />
            <span className="muted small">{t('skills.descriptionHint')}</span>
          </label>
          <label className="field">
            <span className="field-label">{t('skills.bodyLabel')}</span>
            <textarea className="input mono" rows={12} value={body} onChange={(e) => setBody(e.target.value)} />
            <span className="muted small">{t('skills.bodyHint')}</span>
          </label>
        </form>
      )}
    </Dialog>
  )
}

function FromGitHub({ onClose, onSubmit }: { onClose: () => void; onSubmit: (url: string) => void }) {
  const { t } = useTranslation()
  const [url, setUrl] = useState('')
  const valid = /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+/.test(url.trim())
  return (
    <Dialog
      title={t('skills.fromGitHub')}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={!valid} onClick={() => onSubmit(url.trim())}>
            {t('skills.seePreview')}
          </Button>
        </>
      }
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) onSubmit(url.trim())
        }}
      >
        <label className="field">
          <span className="field-label">{t('skills.urlLabel')}</span>
          <input className="input mono" data-autofocus value={url} placeholder="https://github.com/dueño/repo" onChange={(e) => setUrl(e.target.value)} />
        </label>
        <p className="muted small">{t('skills.urlHint')}</p>
      </form>
    </Dialog>
  )
}

/** Vista previa con el chequeo de seguridad antes de instalar. Sin `onBundle` no ofrece instalar el repo entero. */
export function PreviewDialog({
  source,
  path,
  onPick,
  onBundle,
  onClose,
  onInstalled
}: {
  source: string
  path?: string
  onPick: (path: string) => void
  onBundle?: (source: string) => void
  onClose: () => void
  onInstalled: () => void
}) {
  const { t } = useTranslation()
  const [p, setP] = useState<SkillPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [accept, setAccept] = useState(false)
  const [setup, setSetup] = useState(false)
  const [busy, setBusy] = useState(false)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let live = true
    setError(null)
    setP(null)
    call<SkillPreview>('skills:preview', { source, path })
      .then((r) => live && setP(r))
      .catch((e) => live && setError(errorText(e).text))
    return () => {
      live = false
    }
  }, [source, path, tick])

  const danger = !!p?.findings.some((f) => f.severity === 'danger')
  const blocked = p?.exists === 'unmanaged'
  const install = async () => {
    if (!p) return
    setBusy(true)
    const r = await attempt(() => call<InstallResult>('skills:install', { previewId: p.id, setup }), { retry: false })
    setBusy(false)
    if (r) {
      toast({ kind: 'success', text: t('skills.installed', { name: r.installed[0] }) })
      toastSetup(r, t)
      onInstalled()
    }
  }

  return (
    <Dialog
      wide
      title={p?.name ? t('skills.previewTitle', { name: p.name }) : t('skills.previewLoadingTitle')}
      onClose={onClose}
      footer={
        p && !p.candidates ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button variant={danger ? 'danger' : 'primary'} busy={busy} disabled={blocked || (danger && !accept)} onClick={() => void install()}>
              {p.exists === 'managed' ? t('skills.update') : t('skills.install')}
            </Button>
          </>
        ) : undefined
      }
    >
      {error ? (
        <div className="stack">
          <p className="callout callout-warning" role="alert">
            <TriangleAlert size={16} aria-hidden /> {error}
          </p>
          <div>
            <Button onClick={() => setTick((n) => n + 1)}>{t('common.retry')}</Button>
          </div>
        </div>
      ) : !p ? (
        <Spinner label={t('skills.downloading')} />
      ) : p.candidates ? (
        <div className="stack">
          <div className="row-between">
            <p>{t('skills.pickOne', { count: p.candidates.length, origin: p.origin })}</p>
            {onBundle && (
              <Button variant="primary" onClick={() => onBundle(repoRoot(source))}>
                {t('skills.installAll', { count: p.candidates.length })}
              </Button>
            )}
          </div>
          <ul className="plain-list candidate-list">
            {p.candidates.map((c) => (
              <li key={c}>
                <button type="button" className="menu-item mono" onClick={() => onPick(c)}>
                  {c || '/'}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="stack">
          {p.description && <p>{p.description}</p>}
          <p className="muted small mono">
            {p.origin}
            {p.revision && ` · ${p.revision.slice(0, 7)}`}
            {onBundle && (
              <>
                {' · '}
                <button type="button" className="link small" onClick={() => onBundle(repoRoot(source))}>
                  {t('skills.seeBundle', { origin: p.origin })}
                </button>
              </>
            )}
          </p>
          {p.exists === 'unmanaged' && (
            <p className="callout callout-warning" role="alert">
              <TriangleAlert size={16} aria-hidden /> {t('skills.existsUnmanaged', { name: p.name })}
            </p>
          )}
          {p.exists === 'managed' && <p className="callout callout-info">{t('skills.existsManaged')}</p>}

          <section aria-labelledby="skill-check">
            <h3 id="skill-check" className="section-title">
              {t('skills.checkTitle')}
            </h3>
            <Findings findings={p.findings} />
            <p className="muted small">{t('skills.checkNote')}</p>
          </section>

          <section aria-labelledby="skill-files">
            <h3 id="skill-files" className="section-title">
              {t('skills.filesTitle', { count: p.files.length })}
            </h3>
            <ul className="plain-list small mono">
              {p.files.map((f) => (
                <li key={f.path}>
                  {f.script && <FileCode size={12} aria-label={t('skills.script')} />} {f.path} <span className="muted">· {kb(f.size)}</span>
                </li>
              ))}
            </ul>
            {p.files.some((f) => f.script) && <p className="muted small">{t('skills.scriptsNote')}</p>}
          </section>

          <section aria-labelledby="skill-md">
            <h3 id="skill-md" className="section-title">
              SKILL.md
            </h3>
            <pre className="skill-md">{p.skillMd}</pre>
          </section>

          <p className="muted small">{t('skills.installNote')}</p>
          <SetupCheck commands={p.setup ? [p.setup] : []} missing={p.setupMissing ? [p.setupMissing] : []} checked={setup} onChange={setSetup} onToolInstalled={() => setTick((n) => n + 1)} />
          {danger && !blocked && (
            <label className="check">
              <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} /> {t('skills.acceptRisk')}
            </label>
          )}
        </div>
      )}
    </Dialog>
  )
}

type InstallResult = { installed: string[]; skipped: { name: string; code: string }[]; setup: { name: string; ok: boolean; log: string }[] }

/** Avisa cómo salió el paso de dependencias; si falla, la habilidad queda instalada igual. */
function toastSetup(r: InstallResult, t: TFunction) {
  for (const x of r.setup) toast({ kind: x.ok ? 'success' : 'error', text: t(x.ok ? 'skills.setupOk' : 'skills.setupFailed', { name: x.name }), detail: x.ok ? undefined : x.log.split('\n').slice(-3).join('\n') })
}

type Missing = NonNullable<SkillPreview['setupMissing']>

function SetupCheck({ commands, missing, checked, onChange, onToolInstalled }: { commands: string[]; missing: Missing[]; checked: boolean; onChange: (v: boolean) => void; onToolInstalled: () => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  if (!commands.length) return null
  const need = missing[0]
  const installTool = async () => {
    if (!need) return
    setBusy(true)
    const r = await attempt(() => call<{ ok: boolean; log: string }>('skills:installTool', { tool: need.tool }), { retry: false })
    setBusy(false)
    if (!r) return
    toast({ kind: r.ok ? 'success' : 'error', text: t(r.ok ? 'skills.toolOk' : 'skills.toolFailed', { tool: need.tool }), detail: r.ok ? undefined : r.log.split('\n').slice(-3).join('\n') })
    if (r.ok) onToolInstalled()
  }
  return (
    <div className="stack">
      <p className="muted small">{t('skills.setupNote')}</p>
      <ul className="plain-list small mono">
        {commands.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      {need && (
        <div className="callout callout-warning">
          <TriangleAlert size={16} aria-hidden /> {t('skills.toolMissing', { tool: need.tool })}
          {need.command ? (
            <>
              <p className="small mono">{need.command}</p>
              <Button busy={busy} onClick={() => void installTool()}>
                {t('skills.toolInstall', { tool: need.tool })}
              </Button>
              <p className="muted small">{t('skills.toolNote')}</p>
            </>
          ) : (
            <p className="small">{t('skills.toolManual', { tool: need.tool })}</p>
          )}
        </div>
      )}
      <label className="check">
        <input type="checkbox" checked={checked && !need} disabled={!!need} onChange={(e) => onChange(e.target.checked)} /> {t('skills.runSetup')}
      </label>
    </div>
  )
}

/** URL del repo, sin carpeta: el paquete completo. */
const repoRoot = (source: string) => source.replace(/^(https:\/\/github\.com\/[^/]+\/[^/]+).*$/, '$1')

function Findings({ findings }: { findings: SkillFinding[] }) {
  const { t } = useTranslation()
  if (!findings.length)
    return (
      <p className="callout callout-success">
        <CircleCheck size={16} aria-hidden /> {t('skills.checkClean')}
      </p>
    )
  return (
    <ul className="findings">
      {findings.map((f) => (
        <li key={`${f.file}-${f.key}`} className={`finding finding-${f.severity}`}>
          {f.severity === 'danger' ? <OctagonAlert size={16} aria-hidden /> : <TriangleAlert size={16} aria-hidden />}
          <div>
            <strong>{t(`skills.finding.${f.key}`)}</strong>
            <code className="finding-line">
              {f.file}:{f.lineNo} · {f.line}
            </code>
          </div>
        </li>
      ))}
    </ul>
  )
}

/** Todo el paquete: cada habilidad con su chequeo y su SKILL.md, y una sola confirmación. */
function BundleDialog({ source, onClose, onInstalled }: { source: string; onClose: () => void; onInstalled: () => void }) {
  const { t } = useTranslation()
  const [b, setB] = useState<SkillBundle | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [accept, setAccept] = useState(false)
  const [setup, setSetup] = useState(false)
  const [busy, setBusy] = useState(false)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let live = true
    setError(null)
    setB(null)
    call<SkillBundle>('skills:previewBundle', { source })
      .then((r) => live && setB(r))
      .catch((e) => live && setError(errorText(e).text))
    return () => {
      live = false
    }
  }, [source, tick])

  const ok = b?.items.filter((i) => !i.error && i.exists !== 'unmanaged') ?? []
  const danger = ok.some((i) => i.findings.some((f) => f.severity === 'danger'))
  const flagged = ok.filter((i) => i.findings.length).length
  const install = async () => {
    if (!b) return
    setBusy(true)
    const r = await attempt(() => call<InstallResult>('skills:install', { previewId: b.id, setup }), { retry: false })
    setBusy(false)
    if (r) {
      toast({ kind: 'success', text: t('skills.installedMany', { count: r.installed.length }), detail: r.skipped.length ? t('skills.skipped', { names: r.skipped.map((x) => x.name).join(', ') }) : undefined })
      toastSetup(r, t)
      onInstalled()
    }
  }

  return (
    <Dialog
      wide
      title={b ? t('skills.bundleTitle', { origin: b.origin }) : t('skills.previewLoadingTitle')}
      onClose={onClose}
      footer={
        b ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button variant={danger ? 'danger' : 'primary'} busy={busy} disabled={!ok.length || (danger && !accept)} onClick={() => void install()}>
              {t('skills.installAll', { count: ok.length })}
            </Button>
          </>
        ) : undefined
      }
    >
      {error ? (
        <div className="stack">
          <p className="callout callout-warning" role="alert">
            <TriangleAlert size={16} aria-hidden /> {error}
          </p>
          <div>
            <Button onClick={() => setTick((n) => n + 1)}>{t('common.retry')}</Button>
          </div>
        </div>
      ) : !b ? (
        <Spinner label={t('skills.downloadingAll')} />
      ) : (
        <div className="stack">
          <p className="muted small mono">
            {b.origin}
            {b.revision && ` · ${b.revision.slice(0, 7)}`}
          </p>
          <p>{flagged ? t('skills.bundleFlagged', { count: ok.length, flagged }) : t('skills.bundleClean', { count: ok.length })}</p>
          {b.truncated && <p className="muted small">{t('skills.truncated')}</p>}
          <ul className="bundle-list">
            {b.items.map((i) => {
              const worst = i.findings.some((f) => f.severity === 'danger') ? 'danger' : i.findings.length ? 'warn' : null
              return (
                <li key={i.folder}>
                  <details className="bundle-item">
                    <summary>
                      {worst === 'danger' ? (
                        <OctagonAlert size={15} className="tone-danger" aria-label={t('skills.hasDanger')} />
                      ) : worst ? (
                        <TriangleAlert size={15} className="tone-warning" aria-label={t('skills.hasWarn')} />
                      ) : (
                        <CircleCheck size={15} className="tone-success" aria-label={t('skills.checkClean')} />
                      )}
                      <strong>{i.name}</strong>
                      <span className="muted small truncate">{i.error ? t(`errors.${i.error}`, { detail: i.name }) : i.description}</span>
                      {i.exists === 'unmanaged' && <span className="chip">{t('skills.keepsYours')}</span>}
                      {i.exists === 'managed' && <span className="chip">{t('skills.update')}</span>}
                    </summary>
                    {!i.error && (
                      <div className="stack bundle-body">
                        <Findings findings={i.findings} />
                        <p className="muted small mono">
                          {i.files.map((f) => f.path).join(' · ')}
                        </p>
                        <pre className="skill-md">{i.skillMd}</pre>
                      </div>
                    )}
                  </details>
                </li>
              )
            })}
          </ul>
          <p className="muted small">{t('skills.checkNote')}</p>
          <p className="muted small">{t('skills.installNote')}</p>
          <SetupCheck commands={ok.flatMap((i) => (i.setup ? [i.setup] : []))} missing={[...new Map(ok.flatMap((i) => (i.setupMissing ? [[i.setupMissing.tool, i.setupMissing] as const] : []))).values()]} checked={setup} onChange={setSetup} onToolInstalled={() => setTick((n) => n + 1)} />
          {danger && (
            <label className="check">
              <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} /> {t('skills.acceptRiskAll')}
            </label>
          )}
        </div>
      )}
    </Dialog>
  )
}

const compact = (n: number) => new Intl.NumberFormat(undefined, { notation: 'compact' }).format(n)
const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`)
