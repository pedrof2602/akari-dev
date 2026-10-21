import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { dismissToast, useStore } from '../store'

export function Toasts() {
  const { t } = useTranslation()
  const toasts = useStore((s) => s.toasts)
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((x) => (
        <div key={x.id} className={`toast toast-${x.kind}`} role={x.kind === 'error' ? 'alert' : 'status'}>
          <div className="toast-text">
            <span>{x.text}</span>
            {x.detail && <code className="toast-detail">{x.detail}</code>}
          </div>
          {x.actions?.map((a) => (
            <button
              key={a.label}
              type="button"
              className="btn btn-ghost small"
              onClick={() => {
                dismissToast(x.id)
                a.run()
              }}
            >
              {a.label}
            </button>
          ))}
          <button type="button" className="icon-btn small" aria-label={t('common.close')} onClick={() => dismissToast(x.id)}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}
