import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { call } from '../api'
import { errorText } from '../lib'
import { setState } from '../store'
import type { IssueSummary } from '../../../shared/types'
import { Button, Dialog, EmptyState, Spinner } from './ui'

/** "Desde un issue de GitHub": lista de issues abiertos; el cuerpo se trata como no confiable (lo arma el principal). */
export function IssuePicker({ projectId, onClose, onPick }: { projectId: string; onClose: () => void; onPick: (i: IssueSummary) => void }) {
  const { t } = useTranslation()
  const [issues, setIssues] = useState<IssueSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const load = () => {
    setError(null)
    setIssues(null)
    call<IssueSummary[]>('gh:issues', { projectId })
      .then(setIssues)
      .catch((e) => setError(errorText(e).text))
  }
  useEffect(load, [projectId])
  const shown = useMemo(() => (issues ?? []).filter((i) => `#${i.number} ${i.title}`.toLowerCase().includes(q.toLowerCase())), [issues, q])
  return (
    <Dialog title={t('issues.title')} onClose={onClose} wide>
      {error ? (
        <EmptyState
          title={t('issues.errorTitle')}
          body={error}
          action={
            <div className="row">
              <Button onClick={load}>{t('common.retry')}</Button>
              <Button variant="ghost" onClick={() => setState({ view: 'settings', settingsTab: 'accounts' })}>
                {t('issues.configure')}
              </Button>
            </div>
          }
        />
      ) : !issues ? (
        <Spinner label={t('issues.loading')} />
      ) : issues.length === 0 ? (
        <EmptyState title={t('issues.emptyTitle')} body={t('issues.emptyBody')} />
      ) : (
        <>
          <input className="input" placeholder={t('issues.search')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('issues.search')} data-autofocus />
          <ul className="pick-list">
            {shown.map((i) => (
              <li key={i.number}>
                <button type="button" className="pick-item" onClick={() => onPick(i)}>
                  <span className="muted mono">#{i.number}</span>
                  <span className="truncate">{i.title}</span>
                  {i.labels.slice(0, 3).map((l) => (
                    <span key={l} className="chip">
                      {l}
                    </span>
                  ))}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  )
}
