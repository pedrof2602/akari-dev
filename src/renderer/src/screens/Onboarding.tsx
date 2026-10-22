import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, FolderOpen } from 'lucide-react'
import { updateSettings } from '../lib'
import { setState, useStore } from '../store'
import { AccountsList, OpenRouterKey, ToolsList, useTools } from '../components/Accounts'
import { Button } from '../components/ui'
import { GuidePicker } from './SettingsScreen'
import { useAddProject } from '../components/AddProject'

// Primer uso en menos de un minuto: agentes → cuentas → económico (opcional) → guía → carpeta.
export function Onboarding() {
  const { t } = useTranslation()
  const [step, setStep] = useState(0)
  const { tools, checking, refresh } = useTools()
  const hasKey = useStore((s) => s.secrets.openrouter)
  const projects = useStore((s) => s.projects)
  const finish = () => {
    void updateSettings({ onboarded: true })
    setState((s) => ({ view: 'active', composerFocus: s.composerFocus + 1 }))
  }
  const add = useAddProject(finish)

  const agentsOk = !!tools && ['claude', 'git'].every((id) => tools.find((x) => x.id === id)?.found)
  const accountsOk = !!tools && tools.find((x) => x.id === 'claude')?.loggedIn === true
  const steps = [
    { title: t('onboarding.agents.title'), done: agentsOk },
    { title: t('onboarding.accounts.title'), done: accountsOk },
    { title: t('onboarding.economic.title'), done: hasKey },
    { title: t('onboarding.guide.title'), done: false },
    { title: t('onboarding.folder.title'), done: projects.length > 0 }
  ]

  return (
    <div className="onboarding">
      <div className="onboarding-card">
        <div className="onboarding-brand">
          <span className="brand-mark" aria-hidden>
            明
          </span>
          <span>Akari Dev</span>
        </div>
        <ol className="stepper" aria-label={t('onboarding.progress')}>
          {steps.map((s, i) => (
            <li key={s.title}>
              <button type="button" className={`step ${i === step ? 'current' : ''} ${s.done ? 'done' : ''}`} aria-current={i === step ? 'step' : undefined} onClick={() => setStep(i)}>
                <span className="step-num">{s.done ? <Check size={12} aria-hidden /> : i + 1}</span>
                <span className="step-title">{s.title}</span>
              </button>
            </li>
          ))}
        </ol>

        <section className="onboarding-body" aria-live="polite">
          <h1>{steps[step]!.title}</h1>
          {step === 0 && (
            <>
              <p className="muted">{t('onboarding.agents.body')}</p>
              {tools ? <ToolsList tools={tools} ids={['claude', 'codex', 'agy', 'git', 'gh']} /> : null}
              <Button variant="ghost" busy={checking} onClick={() => void refresh()}>
                {t('accounts.recheck')}
              </Button>
            </>
          )}
          {step === 1 && (
            <>
              <p className="muted">{t('onboarding.accounts.body')}</p>
              <AccountsList tools={tools} refresh={refresh} checking={checking} />
            </>
          )}
          {step === 2 && (
            <>
              <p className="muted">{t('onboarding.economic.body')}</p>
              <OpenRouterKey onSaved={() => setStep(3)} />
              <p className="muted small">{t('onboarding.economic.models')}</p>
            </>
          )}
          {step === 3 && (
            <>
              <p className="muted">{t('onboarding.guide.body')}</p>
              <GuidePicker />
              <p className="muted small">{t('onboarding.guide.note')}</p>
            </>
          )}
          {step === 4 && (
            <>
              <p className="muted">{t('onboarding.folder.body')}</p>
              <Button variant="primary" icon={<FolderOpen size={16} aria-hidden />} onClick={() => void add.start()}>
                {t('main.pickFolder')}
              </Button>
              {projects.length > 0 && (
                <Button variant="ghost" onClick={finish}>
                  {t('onboarding.useExisting')}
                </Button>
              )}
            </>
          )}
        </section>

        <footer className="onboarding-foot">
          {step > 0 ? (
            <Button variant="ghost" onClick={() => setStep(step - 1)}>
              {t('common.back')}
            </Button>
          ) : (
            <span />
          )}
          {step < 4 && (
            <div className="row">
              {step === 2 && !hasKey && (
                <Button variant="ghost" onClick={() => setStep(3)}>
                  {t('onboarding.skip')}
                </Button>
              )}
              <Button variant={step === 2 && !hasKey ? 'secondary' : 'primary'} onClick={() => setStep(step + 1)}>
                {t('common.next')}
              </Button>
            </div>
          )}
        </footer>
      </div>
      {add.dialog}
    </div>
  )
}
