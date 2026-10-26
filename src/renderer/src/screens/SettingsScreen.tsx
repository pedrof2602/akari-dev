import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import { call, on } from '../api'
import { attempt, updateSettings } from '../lib'
import { setState, toast, useStore, type AppState } from '../store'
import type { Settings } from '../../../shared/settings'
import type { BudgetStatus, Provider } from '../../../shared/types'
import { MEMORY_CAPS, sendsUserProfile, type MemoryTarget, type MemoryView } from '../../../shared/memory'
import { resetText, useProviderUsage, windowName } from '../components/UsageBadge'
import { AccountsList, OpenRouterKey, useTools } from '../components/Accounts'
import { Button, Confirm, Help, ProviderDot, Spinner, useGuide } from '../components/ui'
import { ModelPicker, useModels } from '../components/ModelPicker'
import { Toolbar } from '../components/chrome'
import { PopUp } from '../components/PopUp'

export function GuidePicker() {
  const { t } = useTranslation()
  const guide = useGuide()
  return (
    <div className="radio-cards" role="radiogroup" aria-label={t('settings.guide')}>
      {(['guided', 'standard', 'expert'] as const).map((g) => (
        <button key={g} type="button" role="radio" aria-checked={guide === g} className={`radio-card ${guide === g ? 'selected' : ''}`} onClick={() => void updateSettings({ guide: g })}>
          <strong>
            {t(`guide.${g}.name`)}
            {g === 'standard' && <span className="muted small"> · {t('guide.default')}</span>}
          </strong>
          <span className="muted small">{t(`guide.${g}.body`)}</span>
        </button>
      ))}
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="field">
      <div className="field-label">
        <span>{label}</span>
        {hint && <span className="muted small">{hint}</span>}
      </div>
      <div className="field-control">{children}</div>
    </div>
  )
}

function Select<K extends keyof Settings>({ k, options, label }: { k: K; options: { value: Settings[K] & string; label: string }[]; label: string }) {
  const value = useStore((s) => s.settings[k]) as string
  return (
    <PopUp label={label} value={value} options={options} onChange={(v) => void updateSettings({ [k]: v } as Partial<Settings>)} />
  )
}

function Toggle({ k, label }: { k: 'sound' | 'notifications' | 'apiModeEnabled' | 'shareMcpWithApi' | 'trayEnabled' | 'googleSkipPermissions'; label: string }) {
  const v = useStore((s) => s.settings[k])
  return (
    <label className="switch">
      <input type="checkbox" role="switch" checked={v} onChange={(e) => void updateSettings({ [k]: e.target.checked })} />
      <span className="switch-track" aria-hidden />
      <span className="sr-only">{label}</span>
    </label>
  )
}

const ACCENTS = ['blue', 'purple', 'pink', 'red', 'orange', 'yellow', 'green', 'graphite'] as const

/** Los colores de acento de macOS, como en Ajustes del Sistema > Apariencia. */
function AccentPicker() {
  const { t } = useTranslation()
  const accent = useStore((s) => s.settings.accent)
  return (
    <div className="accent-picker" role="radiogroup" aria-label={t('settings.accent')}>
      {ACCENTS.map((a) => (
        <button
          key={a}
          type="button"
          role="radio"
          aria-checked={accent === a}
          aria-label={t(`settings.accents.${a}`)}
          title={t(`settings.accents.${a}`)}
          className={`accent-swatch accent-${a}`}
          onClick={() => void updateSettings({ accent: a })}
        />
      ))}
      <span className="muted small">{t(`settings.accents.${accent}`)}</span>
    </div>
  )
}

/** Liquid Glass: de más transparente a opaco. Se guarda al soltar. */
function GlassSlider() {
  const { t } = useTranslation()
  const glass = useStore((s) => s.settings.glass)
  const [v, setV] = useState(glass)
  useEffect(() => setV(glass), [glass])
  return (
    <div className="glass-slider">
      <span className="muted small">{t('settings.glassClear')}</span>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={v}
        aria-label={t('settings.glass')}
        onChange={(e) => {
          const n = Number(e.target.value)
          setV(n)
          document.documentElement.style.setProperty('--glass-t', String(n / 100))
        }}
        onPointerUp={() => void updateSettings({ glass: v })}
        onKeyUp={() => void updateSettings({ glass: v })}
      />
      <span className="muted small">{t('settings.glassTinted')}</span>
    </div>
  )
}

function General() {
  const { t } = useTranslation()
  const editor = useStore((s) => s.settings.editor)
  const [editors, setEditors] = useState<string[]>([])
  const trayOn = useStore((s) => s.settings.trayEnabled)
  const [trayHost, setTrayHost] = useState<boolean | null>(null)
  useEffect(() => void call<string[]>('tools:editors').then(setEditors).catch(() => undefined), [])
  // ¿El escritorio muestra íconos de bandeja? Sin eso, cerrar la ventana sigue cerrando la app.
  useEffect(() => void call<{ host: boolean }>('app:trayStatus').then((r) => setTrayHost(r.host)).catch(() => setTrayHost(null)), [trayOn])
  const options = [...new Set([editor, ...editors])]
  return (
    <>
      <Field label={t('settings.guide')} hint={t('settings.guideHint')}>
        <GuidePicker />
      </Field>
      <Field label={t('settings.language')}>
        <Select k="language" label={t('settings.language')} options={[{ value: 'system', label: t('settings.system') }, { value: 'es', label: 'Español' }, { value: 'en', label: 'English' }]} />
      </Field>
      <Field label={t('settings.theme')}>
        <Select k="theme" label={t('settings.theme')} options={[{ value: 'system', label: t('settings.themeAuto') }, { value: 'light', label: t('settings.themeLight') }, { value: 'dark', label: t('settings.themeDark') }]} />
      </Field>
      <Field label={t('settings.accent')}>
        <AccentPicker />
      </Field>
      <Field label={t('settings.glass')} hint={t('settings.glassHint')}>
        <GlassSlider />
      </Field>
      <Field label={t('settings.notifications')} hint={t('settings.notificationsHint')}>
        <Toggle k="notifications" label={t('settings.notifications')} />
      </Field>
      <Field label={t('settings.sound')}>
        <Toggle k="sound" label={t('settings.sound')} />
      </Field>
      <Field label={t('settings.tray')} hint={t('settings.trayHint')}>
        <Toggle k="trayEnabled" label={t('settings.tray')} />
        {trayOn && trayHost === false && (
          <p className="callout callout-warning" role="alert">
            {t('settings.trayNoHost')}
          </p>
        )}
      </Field>
      <Field label={t('settings.editor')} hint={editors.includes(editor) ? t('settings.editorFound') : t('settings.editorMissing', { editor })}>
        <div className="row">
          <PopUp label={t('settings.editor')} value={editor} options={options.map((e) => ({ value: e, label: e }))} onChange={(v) => void updateSettings({ editor: v })} />
          <input className="input mono" aria-label={t('settings.editorCustom')} placeholder={t('settings.editorCustom')} defaultValue="" onBlur={(e) => e.target.value.trim() && void updateSettings({ editor: e.target.value.trim() })} />
        </div>
      </Field>
    </>
  )
}

function Accounts() {
  const { t } = useTranslation()
  const { tools, checking, refresh } = useTools()
  return (
    <>
      <AccountsList
        tools={tools}
        refresh={refresh}
        checking={checking}
        googleExtra={
          <span className="account-opt" title={t('models.googleSkipHint')}>
            <Toggle k="googleSkipPermissions" label={t('models.googleSkip')} />
            <span className="small">{t('models.googleSkip')}</span>
          </span>
        }
      />
      <Field label={t('accounts.openrouter.name')} hint={t('accounts.openrouter.what')}>
        <OpenRouterKey />
      </Field>
    </>
  )
}

/** Lo que pasó con los pasos guardados de la versión anterior (migración v10): se muestra mientras exista el reporte. */
function MigrationReport() {
  const { t } = useTranslation()
  const [r, setR] = useState<{ generalBotId: string | null; moved: { name: string }[]; kept: { name: string }[]; skipped: { name: string; reason: string }[] } | null>(null)
  useEffect(() => void call<typeof r>('migration:report').then(setR).catch(() => setR(null)), [])
  if (!r || !(r.moved.length + r.kept.length + r.skipped.length)) return null
  return (
    <Field label={t('settings.migration.title')} hint={t('settings.migration.hint')}>
      <ul className="plain-list small">
        {r.moved.length > 0 && <li>{t('settings.migration.moved', { names: r.moved.map((x) => x.name).join(', ') })}</li>}
        {r.kept.length > 0 && <li>{t('settings.migration.kept', { names: r.kept.map((x) => x.name).join(', ') })}</li>}
        {r.skipped.map((x) => (
          <li key={x.name} className="muted">
            {t(`settings.migration.${x.reason}`, { name: x.name })}
          </li>
        ))}
      </ul>
    </Field>
  )
}

function Models() {
  const { t } = useTranslation()
  const summary = useStore((s) => s.settings.summaryModel)
  const s = useStore((x) => x.settings)
  const { catalog } = useModels()
  const fallback = s.fallbackModel ?? { provider: 'openrouter' as const, model: null, effort: null }
  return (
    <>
      <p className="muted">{t('models.intro')}</p>
      <Field label={t('models.newTask')} hint={t('models.newTaskHint')}>
        <div className="stack">
          <Select
            k="newTaskModel"
            label={t('models.newTask')}
            options={[
              { value: 'last', label: t('models.newTaskLast') },
              { value: 'fixed', label: t('models.newTaskFixed') }
            ]}
          />
          {s.newTaskModel === 'fixed' && <ModelPicker value={s.defaultModel} onChange={(m) => void updateSettings({ defaultModel: m })} label={t('models.newTaskFixed')} />}
        </div>
      </Field>
      <Field label={t('models.noQuota')} hint={t('models.noQuotaHint')}>
        <div className="stack">
          <Select
            k="onNoQuota"
            label={t('models.noQuota')}
            options={[
              { value: 'ask', label: t('models.noQuotaAsk') },
              { value: 'switch', label: t('models.noQuotaSwitch') }
            ]}
          />
          {s.onNoQuota === 'switch' && (
            <>
              <ModelPicker value={fallback} onChange={(m) => void updateSettings({ fallbackModel: m })} label={t('models.noQuotaSwitch')} />
              {(!s.fallbackModel || (s.fallbackModel.provider === 'openrouter' && !s.fallbackModel.model)) && (
                <p className="callout callout-warning" role="alert">
                  <TriangleAlert size={16} aria-hidden /> {t('models.noQuotaPick')}
                </p>
              )}
              {s.fallbackModel && s.fallbackModel.provider !== 'openrouter' && s.fallbackModel.provider !== 'anthropic' && (
                <p className="muted small">{t('models.noQuotaSubscription')}</p>
              )}
            </>
          )}
        </div>
      </Field>
      <Field label={t('models.summary')} hint={t('models.summaryHint')}>
        <input
          className="input mono"
          list="openrouter-models"
          defaultValue={summary}
          onBlur={(e) => e.target.value.trim() && void updateSettings({ summaryModel: e.target.value.trim() })}
        />
        <datalist id="openrouter-models">
          {catalog?.openrouter
            .filter((m) => m.tier === 'cheap')
            .map((m) => (
              <option key={m.id} value={m.id ?? ''}>
                {m.name}
              </option>
            ))}
        </datalist>
      </Field>
      <button type="button" className="link small" onClick={() => void call('app:openExternal', { url: 'https://openrouter.ai/models' })}>
        {t('models.browse')}
      </button>
      <h2 className="section-title">{t('models.apiTitle')}</h2>
      <p className="muted small">{t('models.apiSkills')}</p>
      <Field label={t('models.shareMcp')} hint={t('models.shareMcpHint')}>
        <Toggle k="shareMcpWithApi" label={t('models.shareMcp')} />
      </Field>
    </>
  )
}

type BudgetInfo = BudgetStatus & { byProvider: { provider: Provider; tasks: number; minutes: number; costUsd: number }[] }

function Budget() {
  const { t } = useTranslation()
  const budget = useStore((s) => s.settings.monthlyBudgetUsd)
  const [info, setInfo] = useState<BudgetInfo | null>(null)
  const load = () => void call<BudgetInfo>('usage:budget').then(setInfo).catch(() => setInfo(null))
  useEffect(load, [budget])
  const pct = info && budget > 0 ? Math.min(100, (info.monthUsd / budget) * 100) : 0
  return (
    <>
      <Field label={t('budget.limit')} hint={t('budget.limitHint')}>
        <div className="row">
          <span>US$</span>
          <input className="input narrow" type="number" min={0} step={1} defaultValue={budget} onBlur={(e) => void updateSettings({ monthlyBudgetUsd: Math.max(0, Number(e.target.value) || 0) })} aria-label={t('budget.limit')} />
        </div>
      </Field>
      <h2 className="section-title">{t('budget.apiTitle')}</h2>
      {!info ? (
        <Spinner />
      ) : (
        <>
          {budget > 0 && (
            <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={budget} aria-valuenow={info.monthUsd} aria-label={t('budget.month')}>
              <div className={`meter-fill ${pct >= 80 ? 'warn' : ''}`} style={{ width: `${pct}%` }} />
            </div>
          )}
          <p>
            {budget > 0 ? t('budget.spent', { spent: info.monthUsd.toFixed(2), budget: budget.toFixed(0) }) : t('budget.spentNoLimit', { spent: info.monthUsd.toFixed(2) })}
            {info.overridden && <span className="muted"> · {t('budget.overridden')}</span>}
          </p>
          <ApiUsage provider="openrouter" />
        </>
      )}
      <h2 className="section-title">{t('budget.subsTitle')}</h2>
      <SubscriptionUsageRow provider="claude" />
      <SubscriptionUsageRow provider="codex" />
      <p className="muted small">{t('budget.subscriptionNote')}</p>
      {info && (
        <>
          <h2 className="section-title">{t('budget.usage')}</h2>
          <table className="usage-table">
            <thead>
              <tr>
                <th scope="col">{t('budget.provider')}</th>
                <th scope="col">{t('budget.tasks')}</th>
                <th scope="col">{t('budget.time')}</th>
                <th scope="col">{t('budget.cost')}</th>
              </tr>
            </thead>
            <tbody>
              {info.byProvider.map((m) => (
                <tr key={m.provider}>
                  <td>
                    <ProviderDot provider={m.provider} /> {t(`models.section.${m.provider}`)}
                  </td>
                  <td>{m.tasks}</td>
                  <td>{t('budget.minutes', { count: m.minutes })}</td>
                  <td>{m.provider !== 'openrouter' && m.provider !== 'anthropic' ? t('budget.subscription') : `US$ ${m.costUsd.toFixed(2)}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">{t('budget.costNote')}</p>
        </>
      )}
    </>
  )
}

function ApiUsage({ provider }: { provider: 'openrouter' }) {
  const { t } = useTranslation()
  const u = useProviderUsage(provider)
  if (!u) return null
  if (u.error === 'no_key') return <p className="muted small">{t('budget.noKey')}</p>
  const s = u.spend
  return (
    <p className="muted small">
      {s && s.dayUsd != null && t('budget.today', { value: s.dayUsd.toFixed(2) })}
      {s?.keyRemainingUsd != null && ` · ${t('budget.remaining', { value: s.keyRemainingUsd.toFixed(2) })}`}
      {u.error && ` ${t('budget.apiError')}`}
    </p>
  )
}

function SubscriptionUsageRow({ provider }: { provider: 'claude' | 'codex' }) {
  const { t, i18n } = useTranslation()
  const u = useProviderUsage(provider)
  return (
    <div className="sub-usage">
      <div className="row">
        <ProviderDot provider={provider} /> <strong>{t(`models.section.${provider}`)}</strong>
        {u?.subscription?.plan && <span className="chip">{u.subscription.plan}</span>}
      </div>
      {!u ? (
        <Spinner />
      ) : u.subscription ? (
        <>
          {u.subscription.windows.map((w, i) => (
            <div key={i} className="sub-window">
              <span className="sub-name">{windowName(t, w)}</span>
              <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={w.usedPercent} aria-label={windowName(t, w)}>
                <div className={`meter-fill ${w.usedPercent >= 80 ? 'warn' : ''}`} style={{ width: `${Math.min(100, w.usedPercent)}%` }} />
              </div>
              <span className="small">{t('usage.used', { pct: Math.round(w.usedPercent) })}</span>
              <span className="muted small">{resetText(t, w.resetsAt, i18n.language)}</span>
            </div>
          ))}
          <p className="muted small">{t('usage.asOf', { time: new Date(u.subscription.at).toLocaleString(i18n.language, { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) })}</p>
        </>
      ) : (
        <p className="muted small">{u.error === 'no_session' ? t('usage.claudeLater') : u.error === 'not_logged_in' ? t('usage.codexLogin') : u.error === 'not_installed' ? t('usage.notInstalled') : t('usage.unavailable')}</p>
      )}
    </div>
  )
}

function Advanced() {
  const { t } = useTranslation()
  const s = useStore((x) => x.settings)
  const stray = useStore((x) => x.strayWorktrees)
  const shellOk = useStore((x) => x.shellEnvOk)
  const dataDir = useStore((x) => x.dataDir)
  const hasApi = useStore((x) => x.secrets.anthropic)
  const [wipe, setWipe] = useState(false)
  const [typed, setTyped] = useState('')
  const [apiKey, setApiKey] = useState('')
  return (
    <>
      {shellOk === false && (
        <div className="callout callout-warning" role="alert">
          <TriangleAlert size={16} aria-hidden />
          <div>
            <p>{t('advanced.shellWarning')}</p>
            <Button
              variant="ghost"
              onClick={async () => {
                const r = await attempt(() => call<{ ok: boolean }>('app:retryShellEnv'))
                if (r) setState({ shellEnvOk: r.ok })
              }}
            >
              {t('advanced.retryShell')}
            </Button>
          </div>
        </div>
      )}
      <Field label={t('advanced.merge')} hint={t('advanced.mergeHint')}>
        <Select k="mergeStrategy" label={t('advanced.merge')} options={[{ value: 'merge', label: t('advanced.mergeNoFf') }, { value: 'squash', label: t('advanced.mergeSquash') }]} />
      </Field>
      <Field label={t('advanced.inactivity')} hint={t('advanced.inactivityHint')}>
        <input className="input narrow" type="number" min={1} defaultValue={s.inactivityMinutes} onBlur={(e) => void updateSettings({ inactivityMinutes: Math.max(1, Math.round(Number(e.target.value) || 10)) })} aria-label={t('advanced.inactivity')} />
      </Field>
      <Field label={t('advanced.shellTimeout')}>
        <input className="input narrow" type="number" min={1} defaultValue={s.shellTimeoutSec} onBlur={(e) => void updateSettings({ shellTimeoutSec: Math.max(1, Math.round(Number(e.target.value) || 10)) })} aria-label={t('advanced.shellTimeout')} />
      </Field>
      <Field label={t('advanced.envAllow')} hint={t('advanced.envAllowHint')}>
        <input
          className="input mono"
          defaultValue={s.extraEnvAllow.join(' ')}
          aria-label={t('advanced.envAllow')}
          onBlur={(e) => {
            const names = e.target.value.split(/[\s,]+/).filter(Boolean)
            if (names.every((n) => /^[A-Z_][A-Z0-9_]*$/.test(n))) void updateSettings({ extraEnvAllow: names })
            else toast({ kind: 'error', text: t('advanced.envAllowInvalid') })
          }}
        />
      </Field>
      <Field label={t('advanced.profiles')} hint={t('advanced.profilesHint')}>
        <ul className="plain-list mono small">
          <li>{t('models.section.claude')}: claude · ~/.claude</li>
          <li>{t('models.section.openrouter')}: claude -p · {dataDir}/profiles/economico</li>
          <li>{t('models.section.codex')}: codex exec · ~/.codex</li>
          <li>{t('models.section.google')}: agy · ~/.gemini</li>
          <li>{t('models.section.anthropic')}: claude -p · {dataDir}/profiles/api</li>
        </ul>
      </Field>
      <Field label={t('advanced.apiMode')} hint={t('advanced.apiModeHint')}>
        <div className="stack">
          <Toggle k="apiModeEnabled" label={t('advanced.apiMode')} />
          {s.apiModeEnabled && (
            <form
              className="row"
              onSubmit={async (e) => {
                e.preventDefault()
                const r = await attempt(() => call<{ where: string }>('secrets:set', { name: 'anthropic', value: apiKey }))
                if (r) {
                  setApiKey('')
                  setState((x) => ({ secrets: { ...x.secrets, anthropic: true } }))
                  toast({ kind: 'success', text: r.where === 'saved' ? t('accounts.keySaved') : t('accounts.keySession') })
                }
              }}
            >
              <input className="input mono grow" type="password" autoComplete="off" placeholder={hasApi ? t('accounts.keyConfigured') : 'sk-ant-…'} value={apiKey} onChange={(e) => setApiKey(e.target.value)} aria-label={t('advanced.apiKey')} />
              <Button type="submit" disabled={apiKey.length < 8}>
                {t('common.save')}
              </Button>
            </form>
          )}
        </div>
      </Field>
      {stray.length > 0 && (
        <Field label={t('advanced.stray')} hint={t('advanced.strayHint')}>
          <ul className="plain-list">
            {stray.map((p) => (
              <li key={p} className="row">
                <span className="mono small truncate grow">{p}</span>
                <Button
                  variant="ghost"
                  onClick={async () => {
                    if ((await attempt(() => call('worktree:removeStray', { path: p }))) !== undefined) setState((x) => ({ strayWorktrees: x.strayWorktrees.filter((y) => y !== p) }))
                  }}
                >
                  {t('advanced.clean')}
                </Button>
              </li>
            ))}
          </ul>
        </Field>
      )}
      <MigrationReport />
      <Field label={t('advanced.data')} hint={dataDir}>
        <div className="row">
          <Button onClick={() => void call('app:openDataDir')}>{t('advanced.openData')}</Button>
          <Button variant="danger" onClick={() => setWipe(true)}>
            {t('advanced.wipe')}
          </Button>
        </div>
      </Field>
      {wipe && (
        <Confirm
          title={t('advanced.wipeTitle')}
          danger
          confirmLabel={t('advanced.wipeConfirm')}
          onClose={() => setWipe(false)}
          onConfirm={() => typed === 'BORRAR' && void call('app:wipeData', { confirm: 'BORRAR' })}
          body={
            <>
              <p>{t('advanced.wipeBody')}</p>
              <label className="field-inline">
                <span>{t('advanced.wipeType')}</span>
                <input className="input mono" value={typed} onChange={(e) => setTyped(e.target.value)} data-autofocus />
              </label>
            </>
          }
        />
      )}
    </>
  )
}

/** Una memoria editable, con el tope a la vista. */
function MemoryField({ label, hint, target, value, unreadable, onSave }: { label: string; hint: string; target: MemoryTarget; value: string; unreadable?: boolean; onSave: (text: string) => Promise<void> }) {
  const { t } = useTranslation()
  const [text, setText] = useState(value)
  const [busy, setBusy] = useState(false)
  // Si cambia el archivo (un bot guardó algo), se ve; salvo que la persona esté a mitad de una edición.
  const shown = useRef(value)
  useEffect(() => {
    setText((cur) => (cur === shown.current ? value : cur))
    shown.current = value
  }, [value])
  const max = MEMORY_CAPS[target]
  return (
    <Field label={label} hint={hint}>
      {/* No se pudo leer: guardar pisaría lo que tenga (spec D11). Se arregla con "Abrir carpeta". */}
      {unreadable && (
        <p className="callout callout-warning" role="alert">
          <TriangleAlert size={16} aria-hidden /> {t('memory.settings.unreadable')}
        </p>
      )}
      <textarea className="input mono" rows={6} value={text} aria-label={label} readOnly={unreadable} onChange={(e) => setText(e.target.value)} />
      <div className="row">
        <span className={`small ${text.length > max ? 'danger' : 'muted'}`}>{t('memory.settings.chars', { n: text.length, max })}</span>
        <Button
          disabled={unreadable || text === value || text.length > max}
          busy={busy}
          onClick={async () => {
            setBusy(true)
            await onSave(text)
            setBusy(false)
          }}
        >
          {t('memory.settings.save')}
        </Button>
      </div>
    </Field>
  )
}

const PROFILE_PROVIDERS = ['claude', 'codex', 'google', 'openrouter', 'anthropic'] as const

/** A qué proveedores se manda el perfil de la persona (spec D17): viaja en el prompt de cada bot aprobado. */
function ProfileProviders() {
  const { t } = useTranslation()
  const prefs = useStore((s) => s.settings.memoryUserProviders)
  return (
    <Field label={t('memory.settings.profileProviders')} hint={t('memory.settings.profileProvidersHint')}>
      <div className="row">
        {PROFILE_PROVIDERS.map((p) => (
          <label key={p} className="row small">
            <input type="checkbox" checked={sendsUserProfile(prefs, p)} onChange={(e) => void updateSettings({ memoryUserProviders: { ...prefs, [p]: e.target.checked } })} />
            {t(`memory.settings.providers.${p}`)}
          </label>
        ))}
      </div>
    </Field>
  )
}

/** Ajustes > Memoria: la del proyecto, la de cada bot en ese proyecto y el perfil de la persona (spec: docs/specs/memoria.md). */
function Memory() {
  const { t } = useTranslation()
  const projects = useStore((s) => s.projects)
  const current = useStore((s) => s.projectId)
  const [projectId, setProjectId] = useState(current ?? projects[0]?.id ?? null)
  const [view, setView] = useState<MemoryView | null>(null)
  const load = useCallback(async () => {
    if (projectId) setView((await attempt(() => call<MemoryView>('memory:view', { projectId }), { retry: false })) ?? null)
  }, [projectId])
  useEffect(() => {
    void load()
    return on('memory:changed', () => void load())
  }, [load])

  if (!projectId) return <p className="muted">{t('memory.settings.noProjects')}</p>
  const save = (target: MemoryTarget, botId: string | null = null) => async (text: string) => {
    const ok = await attempt(() => call<boolean>('memory:edit', { target, projectId: target === 'user' ? null : projectId, botId, text }), { retry: false })
    if (ok) toast({ kind: 'success', text: t('memory.settings.saved') })
    await load()
  }
  return (
    <>
      <p className="muted small">{t('memory.settings.intro')}</p>
      <p className="muted small">{t('memory.settings.codexReads')}</p>
      <Field label={t('memory.settings.project')}>
        <div className="row">
          <PopUp label={t('memory.settings.project')} value={projectId} options={projects.map((p) => ({ value: p.id, label: p.name }))} onChange={setProjectId} />
          <Button variant="ghost" onClick={() => void attempt(() => call('memory:openFolder', { projectId }))}>
            {t('memory.settings.openFolder')}
          </Button>
        </div>
      </Field>
      {view && (
        <>
          {view.unreviewed > 0 && (
            <div className="callout callout-warning row" role="status">
              <span>{t('memory.settings.unreviewed', { count: view.unreviewed })}</span>
              <Button variant="ghost" onClick={() => void attempt(() => call('memory:seen', { projectId }), { retry: false })}>
                {t('memory.settings.markAllSeen')}
              </Button>
            </div>
          )}
          <MemoryField label={t('memory.settings.projectMemory')} hint={t('memory.settings.projectHint')} target="project" value={view.project} unreadable={view.projectUnreadable} onSave={save('project')} />
          <MemoryField label={t('memory.settings.user')} hint={t('memory.settings.userHint')} target="user" value={view.user} unreadable={view.userUnreadable} onSave={save('user')} />
          <ProfileProviders />
          {view.bots.length === 0 && <p className="muted small">{t('memory.settings.noBots')}</p>}
          {view.bots.map((b) => (
            <MemoryField key={b.botId} label={t('memory.settings.bot', { name: b.name })} hint={t('memory.settings.botHint')} target="bot" value={b.text} unreadable={b.unreadable} onSave={save('bot', b.botId)} />
          ))}
        </>
      )}
    </>
  )
}

export function SettingsScreen() {
  const { t } = useTranslation()
  const tab = useStore((s) => s.settingsTab)
  const recovered = useStore((s) => s.settingsRecovered)
  const version = useStore((s) => s.version)
  const tabs: AppState['settingsTab'][] = ['general', 'accounts', 'models', 'budget', 'memory', 'advanced']
  return (
    <div className="screen-frame">
      <Toolbar title={t('nav.settings')}>
        <Help term="guide" />
      </Toolbar>
      <div className="screen settings">
      {recovered && (
        <p className="callout callout-warning" role="alert">
          <TriangleAlert size={16} aria-hidden /> {t('settings.recovered')}
        </p>
      )}
      <div className="tabs" role="tablist" aria-label={t('nav.settings')}>
        {tabs.map((x) => (
          <button key={x} type="button" role="tab" id={`tab-${x}`} aria-selected={tab === x} aria-controls={`panel-${x}`} className={`tab ${tab === x ? 'selected' : ''}`} onClick={() => setState({ settingsTab: x })}>
            {t(`settings.tabs.${x}`)}
          </button>
        ))}
      </div>
      <div className="tab-panel" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'general' && <General />}
        {tab === 'accounts' && <Accounts />}
        {tab === 'models' && <Models />}
        {tab === 'budget' && <Budget />}
        {tab === 'memory' && <Memory />}
        {tab === 'advanced' && <Advanced />}
      </div>
      <p className="about muted small">
        Akari Dev {version} · <span lang="ja">明かり</span> · {t('settings.about')}
      </p>
      </div>
    </div>
  )
}
