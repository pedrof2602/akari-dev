import { useTranslation } from 'react-i18next'
import type { ModeId } from '../../../shared/types'
import { setState, useStore } from '../store'
import { ModeDot } from './ui'

/** Selector de un clic. Económico sin key aparece deshabilitado con "Configurar" al lado. */
export function ModePicker({ value, onChange, label }: { value: ModeId; onChange: (m: ModeId) => void; label: string }) {
  const { t } = useTranslation()
  const hasKey = useStore((s) => s.secrets.openrouter)
  const hasApi = useStore((s) => s.secrets.anthropic && s.settings.apiModeEnabled)
  const modes: ModeId[] = ['quality', 'economic', 'second', ...(hasApi ? (['api'] as const) : [])]
  return (
    <div className="mode-picker">
      <div className="segmented" role="radiogroup" aria-label={label}>
        {modes.map((m) => {
          const disabled = m === 'economic' && !hasKey
          return (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={value === m}
              disabled={disabled}
              className={`segment ${value === m ? 'selected' : ''}`}
              onClick={() => onChange(m)}
              title={t(`modes.${m}.short`)}
            >
              <ModeDot mode={m} />
              {t(`modes.${m}.name`)}
            </button>
          )
        })}
      </div>
      {!hasKey && (
        <button type="button" className="link" onClick={() => setState({ view: 'settings', settingsTab: 'accounts' })}>
          {t('composer.configureEconomic')}
        </button>
      )}
    </div>
  )
}
