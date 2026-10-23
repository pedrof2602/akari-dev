import { useTranslation } from 'react-i18next'
import { useStore } from '../store'
import type { ModelChoice } from '../../../shared/types'
import { ModelPicker, modelLabel } from './ModelPicker'
import { ProviderDot } from './ui'
import { PopUp } from './PopUp'

/** El modo con el que corre un paso: el suyo, el modo del bot dueño del procedimiento o el de tareas nuevas. */
export function useStepModel(m: ModelChoice | null, botMode: ModelChoice | null = null): ModelChoice {
  const s = useStore((x) => x.settings)
  return m ?? botMode ?? (s.newTaskModel === 'fixed' ? s.defaultModel : s.lastModel)
}

export function StepModelLabel({ model, botMode = null }: { model: ModelChoice | null; botMode?: ModelChoice | null }) {
  const { t } = useTranslation()
  const resolved = useStepModel(model, botMode)
  return (
    <span className="model-name" title={model ? undefined : t('procedures.usesDefault')}>
      <ProviderDot provider={resolved.provider} />
      {modelLabel(t, resolved)}
      {!model && <span className="muted"> · {t('procedures.default')}</span>}
    </span>
  )
}

/** Modo de un paso: "el del bot / el de tareas nuevas" o uno propio con el selector de siempre. */
export function StepModelField({ value, onChange, label, botMode = null }: { value: ModelChoice | null; onChange: (m: ModelChoice | null) => void; label: string; botMode?: ModelChoice | null }) {
  const { t } = useTranslation()
  const resolved = useStepModel(value, botMode)
  return (
    <div className="step-model">
      <PopUp
        label={label}
        value={value ? 'custom' : 'default'}
        onChange={(v) => onChange(v === 'default' ? null : resolved)}
        options={[
          { value: 'default', label: t(botMode ? 'procedures.modelBotDefault' : 'procedures.modelDefault', { model: modelLabel(t, resolved) }) },
          { value: 'custom', label: t('procedures.modelCustom') }
        ]}
      />
      {value && <ModelPicker value={value} onChange={onChange} label={label} />}
    </div>
  )
}
