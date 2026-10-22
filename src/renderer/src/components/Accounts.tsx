import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy, KeyRound, RefreshCw, TriangleAlert, X } from 'lucide-react'
import { call } from '../api'
import { attempt } from '../lib'
import { setState, toast, useStore } from '../store'
import type { ToolCheck } from '../../../shared/types'
import { Button, Dialog, Spinner, useGuide } from './ui'
import { TerminalView } from './TerminalView'

export function useTools() {
  const [tools, setTools] = useState<ToolCheck[] | null>(null)
  const [checking, setChecking] = useState(false)
  const refresh = useCallback(async () => {
    setChecking(true)
    const r = await attempt(() => call<ToolCheck[]>('tools:check'))
    if (r) setTools(r)
    setChecking(false)
  }, [])
  useEffect(() => void refresh(), [refresh])
  return { tools, checking, refresh }
}

/** Paso 1 del onboarding: qué hay instalado y el comando exacto para lo que falta. */
export function ToolsList({ tools, ids }: { tools: ToolCheck[]; ids: ToolCheck['id'][] }) {
  const { t } = useTranslation()
  const guide = useGuide()
  return (
    <ul className="check-list">
      {ids.map((id) => {
        const x = tools.find((y) => y.id === id)!
        return (
          <li key={id} className="check-item">
            {x.found ? <Check size={16} className="ok" aria-hidden /> : <X size={16} className="danger" aria-hidden />}
            <div className="grow">
              <div>
                <strong>{t(`tools.${id}.name`)}</strong> <span className="muted small">{t(`tools.${id}.what`)}</span>
              </div>
              {x.found ? (
                <span className="muted small mono">
                  {x.version ?? ''} {guide === 'expert' && x.path}
                  {guide === 'expert' && x.others.length > 0 && ` · ${t('tools.others', { list: x.others.join(', ') })}`}
                </span>
              ) : (
                <div className="install">
                  <span className="small">{t('tools.install')}</span>
                  <code className="mono small">{x.installHint}</code>
                  <button type="button" className="icon-btn small" aria-label={t('common.copy')} title={t('common.copy')} onClick={() => void call('app:copyText', { text: x.installHint })}>
                    <Copy size={13} />
                  </button>
                </div>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

export function LoginDialog({ tool, onClose }: { tool: 'claude' | 'codex' | 'agy' | 'gh'; onClose: () => void }) {
  const { t } = useTranslation()
  const [id, setId] = useState<string | null>(null)
  useEffect(() => {
    void attempt(() => call<string>('login:open', { tool })).then((x) => (x ? setId(x) : onClose()))
    return () => void call('login:close', { tool })
  }, [tool, onClose])
  return (
    <Dialog title={t(`accounts.loginTitle.${tool}`)} onClose={onClose} wide footer={<Button variant="primary" onClick={onClose}>{t('accounts.loginDone')}</Button>}>
      <p className="small">{t(`accounts.loginHint.${tool}`)}</p>
      <div className="login-term">{id ? <TerminalView id={id} focusTick={1} /> : <Spinner />}</div>
    </Dialog>
  )
}

export function OpenRouterKey({ onSaved }: { onSaved?: () => void }) {
  const { t } = useTranslation()
  const has = useStore((s) => s.secrets.openrouter)
  const canPersist = useStore((s) => s.secrets.canPersist)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(!has)
  const save = async () => {
    setBusy(true)
    const r = await attempt(() => call<{ where: 'saved' | 'session'; valid: boolean | null }>('secrets:set', { name: 'openrouter', value }))
    setBusy(false)
    if (!r) return
    if (r.valid === false) {
      toast({ kind: 'error', text: t('accounts.keyInvalid') })
      await call('secrets:delete', { name: 'openrouter' })
      return
    }
    setState((s) => ({ secrets: { ...s.secrets, openrouter: true } }))
    setValue('')
    setEditing(false)
    toast({ kind: r.where === 'saved' ? 'success' : 'info', text: r.where === 'saved' ? t('accounts.keySaved') : t('accounts.keySession') })
    onSaved?.()
  }
  const remove = async () => {
    await attempt(() => call('secrets:delete', { name: 'openrouter' }))
    setState((s) => ({ secrets: { ...s.secrets, openrouter: false } }))
    setEditing(true)
  }
  return (
    <div className="key-form">
      {!canPersist && (
        <p className="callout callout-warning" role="alert">
          <TriangleAlert size={16} aria-hidden /> {t('accounts.noKeyring')}
        </p>
      )}
      {editing ? (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <label className="sr-only" htmlFor="or-key">
            {t('accounts.openrouterKey')}
          </label>
          <input id="or-key" className="input mono grow" type="password" autoComplete="off" spellCheck={false} placeholder="sk-or-v1-…" value={value} onChange={(e) => setValue(e.target.value)} />
          <Button variant="primary" type="submit" busy={busy} disabled={value.trim().length < 8} icon={<KeyRound size={15} aria-hidden />}>
            {t('common.save')}
          </Button>
        </form>
      ) : (
        <div className="row">
          <span className="ok-text">
            <Check size={15} aria-hidden /> {t('accounts.keyConfigured')}
          </span>
          <Button variant="ghost" onClick={() => setEditing(true)}>
            {t('accounts.replaceKey')}
          </Button>
          <Button variant="ghost" onClick={() => void remove()}>
            {t('accounts.removeKey')}
          </Button>
        </div>
      )}
      <button type="button" className="link small" onClick={() => void call('app:openExternal', { url: 'https://openrouter.ai/settings/keys' })}>
        {t('accounts.getKey')}
      </button>
    </div>
  )
}

/** Cuentas: Claude, Codex, Google, GitHub (estado sin leer tokens) + OpenRouter. */
export function AccountsList({ tools, refresh, checking, googleExtra }: { tools: ToolCheck[] | null; refresh: () => Promise<void>; checking: boolean; googleExtra?: ReactNode }) {
  const { t } = useTranslation()
  const [login, setLogin] = useState<'claude' | 'codex' | 'agy' | 'gh' | null>(null)
  const closeLogin = useCallback(() => {
    setLogin(null)
    void refresh()
  }, [refresh])
  if (!tools) return <Spinner label={t('accounts.checking')} />
  const row = (id: 'claude' | 'codex' | 'agy' | 'gh') => {
    const x = tools.find((y) => y.id === id)!
    return (
      <li className="account" key={id}>
        <div className="grow">
          <strong>{t(`accounts.${id}.name`)}</strong>
          <span className="muted small">{t(`accounts.${id}.what`)}</span>
          {id === 'agy' && x.found && googleExtra}
        </div>
        {!x.found ? (
          <span className="muted small">{t('accounts.notInstalled')}</span>
        ) : x.loggedIn ? (
          <span className="ok-text">
            <Check size={15} aria-hidden /> {t('accounts.connected')}
          </span>
        ) : (
          <Button variant="primary" onClick={() => setLogin(id)}>
            {t('accounts.connect')}
          </Button>
        )}
      </li>
    )
  }
  return (
    <>
      <ul className="accounts">
        {row('claude')}
        {row('codex')}
        {row('agy')}
        {row('gh')}
      </ul>
      <Button variant="ghost" icon={<RefreshCw size={15} aria-hidden />} busy={checking} onClick={() => void refresh()}>
        {t('accounts.recheck')}
      </Button>
      {login && <LoginDialog tool={login} onClose={closeLogin} />}
    </>
  )
}
