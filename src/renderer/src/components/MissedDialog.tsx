import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { call, on } from '../api'
import { attempt } from '../lib'
import type { MissedRun } from '../../../shared/bots'
import { Button, Dialog } from './ui'

/** Ejecuciones programadas que cayeron con la app cerrada: "¿correr ahora o saltear?". Nunca se ponen al día en silencio. */
export function MissedDialog() {
  const { t, i18n } = useTranslation()
  const [list, setList] = useState<MissedRun[]>([])
  const [dismissed, setDismissed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    void call<MissedRun[]>('routines:missed').then(setList).catch(() => setList([]))
    return on<MissedRun[]>('routines:missed', (l) => {
      setList(l)
      setDismissed(false)
    })
  }, [])

  if (!list.length || dismissed) return null
  const when = (ts: number) => new Date(ts).toLocaleString(i18n.language, { weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const answer = async (m: MissedRun, action: 'run' | 'skip') => {
    setBusy(`${m.routineId}:${action}`)
    await attempt(() => call('routines:resolveMissed', { routineId: m.routineId, action }), { retry: false })
    setBusy(null)
  }

  return (
    <Dialog
      title={t('bots.missed.title')}
      onClose={() => setDismissed(true)}
      footer={
        <Button
          variant="ghost"
          onClick={async () => {
            for (const m of list) await answer(m, 'skip')
          }}
        >
          {t('bots.missed.skipAll')}
        </Button>
      }
    >
      <p>{t('bots.missed.body')}</p>
      <ul className="plain-list missed-list">
        {list.map((m) => (
          <li key={m.routineId} className="row-between">
            <span>
              <strong>{m.botName || '—'}</strong>
              <span className="muted small"> · {t('bots.missed.was', { when: when(m.at) })}</span>
            </span>
            <span className="row">
              <Button variant="primary" busy={busy === `${m.routineId}:run`} onClick={() => void answer(m, 'run')}>
                {t('bots.missed.run')}
              </Button>
              <Button busy={busy === `${m.routineId}:skip`} onClick={() => void answer(m, 'skip')}>
                {t('bots.missed.skip')}
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
