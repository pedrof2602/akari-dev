import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot as BotGlyph, Pause, Play, Trash2 } from 'lucide-react'
import { call } from '../api'
import { attempt } from '../lib'
import { useStore } from '../store'
import type { Bot } from '../../../shared/bots'
import { Button, Confirm, EmptyState, Spinner } from '../components/ui'
import { Toolbar } from '../components/chrome'
import { BotIcon, useBots } from '../components/botParts'

export function BotsScreen() {
  const { t } = useTranslation()
  const { bots, error, reload } = useBots()
  const projects = useStore((s) => s.projects)
  const [removing, setRemoving] = useState<Bot | null>(null)

  const setPaused = async (b: Bot, paused: boolean) => {
    await attempt(() => call('bots:setPaused', { id: b.id, paused }))
    await reload()
  }

  return (
    <div className="screen-frame">
      <Toolbar title={t('nav.bots')} />
      <div className="screen bots">
        {error && !bots ? (
          <EmptyState title={t('bots.errorTitle')} body={t('bots.errorBody')} action={<Button onClick={() => void reload()}>{t('common.retry')}</Button>} />
        ) : !bots ? (
          <Spinner label={t('common.loading')} />
        ) : bots.length === 0 ? (
          <EmptyState icon={<BotGlyph size={22} />} title={t('bots.emptyTitle')} body={t('bots.emptyBody')} />
        ) : (
          <ul className="cards" aria-label={t('nav.bots')}>
            {bots.map((b) => (
              <li key={b.id} className="card">
                <h3 className="row">
                  <BotIcon name={b.icon} size={16} /> {b.name}
                  {b.paused && <span className="chip chip-warning">{t(b.pausedReason === 'budget' ? 'bots.status.pausedBudget' : 'bots.status.paused')}</span>}
                </h3>
                <p>{b.description}</p>
                <p className="muted small">
                  {t(`bots.autonomy.${b.autonomy}`)} · {b.projectId ? (projects.find((p) => p.id === b.projectId)?.name ?? '—') : t('bots.scopeGlobal')}
                </p>
                <div className="card-foot">
                  <Button variant="ghost" icon={<Trash2 size={14} aria-hidden />} onClick={() => setRemoving(b)}>
                    {t('bots.delete')}
                  </Button>
                  <Button icon={b.paused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />} onClick={() => void setPaused(b, !b.paused)}>
                    {t(b.paused ? 'bots.resume' : 'bots.pause')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {removing && (
        <Confirm
          title={t('bots.deleteTitle', { name: removing.name })}
          body={<p>{t('bots.deleteBody')}</p>}
          confirmLabel={t('bots.delete')}
          danger
          onConfirm={async () => {
            await attempt(() => call('bots:delete', { id: removing.id }))
            setRemoving(null)
            await reload()
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  )
}
