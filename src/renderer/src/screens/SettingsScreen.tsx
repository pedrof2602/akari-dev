import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import { call } from '../api'
import { attempt, updateSettings } from '../lib'
import { setState, toast, useStore, type AppState } from '../store'
import type { Settings } from '../../../shared/settings'
import type { UsageData } from '../../../shared/types'
import { AccountsList, OpenRouterKey, useTools } from '../components/Accounts'
import { Button, Confirm, Help, ProviderDot, Spinner, useGuide } from '../components/ui'
import { ModelPicker, useModels } from '../components/ModelPicker'
import { RunField, StepModelField, recipeName, stepName, useRecipes } from '../components/recipeParts'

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
    <select aria-label={label} value={value} onChange={(e) => void updateSettings({ [k]: e.target.value } as Partial<Settings>)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

function Toggle({ k, label }: { k: 'sound' | 'notifications' | 'apiModeEnabled' | 'shareMcpWithApi'; label: string }) {
  const v = useStore((s) => s.settings[k])
  return (
    <label className="switch">
      <input type="checkbox" role="switch" checked={v} onChange={(e) => void updateSettings({ [k]: e.target.checked })} />
      <span className="switch-track" aria-hidden />
      <span className="sr-only">{label}</span>
    </label>
  )
}

function General() {
  const { t } = useTranslation()
  const editor = useStore((s) => s.settings.editor)
  const [editors, setEditors] = useState<string[]>([])
  useEffect(() => void call<string[]>('tools:editors').then(setEditors).catch(() => undefined), [])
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
      <Field label={t('settings.notifications')} hint={t('settings.notificationsHint')}>
        <Toggle k="notifications" label={t('settings.notifications')} />
      </Field>
      <Field label={t('settings.sound')}>
        <Toggle k="sound" label={t('settings.sound')} />
      </Field>
      <Field label={t('settings.editor')} hint={editors.includes(editor) ? t('settings.editorFound') : t('settings.editorMissing', { editor })}>
        <div className="row">
          <select aria-label={t('settings.editor')} value={editor} onChange={(e) => void updateSettings({ editor: e.target.value })}>
            {options.map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
          </select>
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
      <AccountsList tools={tools} refresh={refresh} checking={checking} />
      <Field label={t('accounts.openrouter.name')} hint={t('accounts.openrouter.what')}>
        <OpenRouterKey />
      </Field>
    </>
  )
}

/** El modelo y la forma de correr de cada paso de cada receta. Nombres, textos y pasos se editan en Recetas. */
function RecipeSettings() {
  const { t } = useTranslation()
  const { recipes, save, reload } = useRecipes()
  if (!recipes) return <Spinner />
  return (
    <>
      <p className="muted">{t('recipes.settingsIntro')}</p>
      {recipes.map((r) => (
        <section key={r.id} className="recipe-settings" aria-labelledby={`rs-${r.id}`}>
          <div className="row-between">
            <h2 id={`rs-${r.id}`} className="section-title">
              {recipeName(t, r)}
            </h2>
            {r.builtin && (
              <button
                type="button"
                className="link small"
                onClick={async () => {
                  await attempt(() => call('recipes:delete', { id: r.id }))
                  await reload()
                }}
              >
                {t('recipes.restore')}
              </button>
            )}
          </div>
          <table className="usage-table">
            <thead>
              <tr>
                <th scope="col">{t('recipes.step')}</th>
                <th scope="col">{t('recipes.model')}</th>
                <th scope="col">{t('recipes.when')}</th>
              </tr>
            </thead>
            <tbody>
              {r.nodes.map((n, i) => {
                const set = (patch: Partial<typeof n>) => void save({ ...r, nodes: r.nodes.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
                return (
                  <tr key={n.id}>
                    <td>{stepName(t, r.id, n)}</td>
                    <td>
                      <StepModelField value={n.model} onChange={(model) => set({ model })} label={t('recipes.modelOf', { step: stepName(t, r.id, n) })} />
                    </td>
                    <td>
                      <RunField value={n.run} onChange={(run) => set({ run })} label={t('recipes.whenOf', { step: stepName(t, r.id, n) })} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      ))}
      <p className="muted small">{t('recipes.subscriptionNote')}</p>
    </>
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
              {s.fallbackModel && (s.fallbackModel.provider === 'claude' || s.fallbackModel.provider === 'codex') && (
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

function Budget() {
  const { t } = useTranslation()
  const budget = useStore((s) => s.settings.monthlyBudgetUsd)
  const [usage, setUsage] = useState<UsageData | null>(null)
  useEffect(() => void call<UsageData>('usage:get').then(setUsage).catch(() => setUsage(null)), [])
  const pct = usage?.monthSpendUsd != null && budget > 0 ? Math.min(100, (usage.monthSpendUsd / budget) * 100) : 0
  return (
    <>
      <Field label={t('budget.limit')} hint={t('budget.limitHint')}>
        <div className="row">
          <span>US$</span>
          <input className="input narrow" type="number" min={0} step={1} defaultValue={budget} onBlur={(e) => void updateSettings({ monthlyBudgetUsd: Math.max(0, Number(e.target.value) || 0) })} aria-label={t('budget.limit')} />
        </div>
      </Field>
      <h2 className="section-title">{t('budget.usage')}</h2>
      {!usage ? (
        <Spinner />
      ) : (
        <>
          <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={budget} aria-valuenow={usage.monthSpendUsd ?? 0} aria-label={t('budget.month')}>
            <div className={`meter-fill ${pct >= 80 ? 'warn' : ''}`} style={{ width: `${pct}%` }} />
          </div>
          <p>
            {usage.monthSpendUsd != null ? t('budget.spent', { spent: usage.monthSpendUsd.toFixed(2), budget: budget.toFixed(0) }) : t('budget.noKey')}
            {usage.remainingUsd != null && <span className="muted"> · {t('budget.remaining', { value: usage.remainingUsd.toFixed(2) })}</span>}
          </p>
          {usage.error && <p className="muted small">{t('budget.apiError')}</p>}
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
              {usage.byProvider.map((m) => (
                <tr key={m.provider}>
                  <td>
                    <ProviderDot provider={m.provider} /> {t(`models.section.${m.provider}`)}
                  </td>
                  <td>{m.tasks}</td>
                  <td>{t('budget.minutes', { count: m.minutes })}</td>
                  <td>{m.provider === 'claude' || m.provider === 'codex' ? t('budget.subscription') : `US$ ${m.costUsd.toFixed(2)}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">{t('budget.subscriptionNote')}</p>
        </>
      )}
    </>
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

export function SettingsScreen() {
  const { t } = useTranslation()
  const tab = useStore((s) => s.settingsTab)
  const recovered = useStore((s) => s.settingsRecovered)
  const version = useStore((s) => s.version)
  const tabs: AppState['settingsTab'][] = ['general', 'accounts', 'models', 'recipes', 'budget', 'advanced']
  return (
    <div className="screen settings">
      <header className="screen-head">
        <h1>{t('nav.settings')}</h1>
        <Help term="guide" />
      </header>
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
        {tab === 'recipes' && <RecipeSettings />}
        {tab === 'budget' && <Budget />}
        {tab === 'advanced' && <Advanced />}
      </div>
      <p className="about muted small">
        Akari Dev {version} · <span lang="ja">明かり</span> · {t('settings.about')}
      </p>
    </div>
  )
}
