import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { call, on } from '../api'
import { attempt } from '../lib'
import { openTask, useStore } from '../store'
import type { BotLearning } from '../../../shared/bots'
import type { Task } from '../../../shared/types'
import { Button, ModelName, StatusLabel, relativeTime } from './ui'
import { BotReceivedDialog } from './botParts'

const monthOf = (ts: number) => new Date(ts).toISOString().slice(0, 7)

/** Historial de un bot: sus tareas con costo, qué recibió en cada una y qué aprendió. */
export function BotHistory({ botId }: { botId: string }) {
  const { t, i18n } = useTranslation()
  const allTasks = useStore((s) => s.tasks)
  const [learnings, setLearnings] = useState<BotLearning[]>([])
  const [received, setReceived] = useState<Task | null>(null)
  const tasks = Object.values(allTasks)
    .filter((x) => x.botId === botId)
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const month = monthOf(Date.now())
  const monthCost = tasks.filter((x) => monthOf(x.createdAt) === month).reduce((n, x) => n + x.costUsd, 0)

  useEffect(() => {
    const load = () => void attempt(() => call<BotLearning[]>('learnings:list', { botId }), { retry: false }).then((r) => setLearnings(r ?? []))
    load()
    const offs = [on('learnings:changed', load), on('bots:changed', load)]
    return () => offs.forEach((f) => f())
  }, [botId])

  return (
    <section className="stack" aria-label={t('bots.history.title')}>
      <div className="row-between">
        <h2 className="section-title">{t('bots.history.title')}</h2>
        <span className="muted small">{t('bots.history.month', { cost: monthCost.toFixed(2), count: tasks.length })}</span>
      </div>
      {tasks.length === 0 ? (
        <p className="muted small">{t('bots.history.empty')}</p>
      ) : (
        <ul className="plain-list history-list">
          {tasks.slice(0, 20).map((x) => (
            <li key={x.id} className="history-row">
              <div className="stack tight">
                <strong className="truncate">{x.title}</strong>
                <span className="row small muted">
                  <StatusLabel status={x.status} />
                  <ModelName model={{ provider: x.provider, model: x.model, effort: x.effort }} />
                  <span>{x.costUsd > 0 ? `US$ ${x.costUsd.toFixed(3)}` : t('bots.history.noCost')}</span>
                  <time dateTime={new Date(x.updatedAt).toISOString()}>{relativeTime(x.updatedAt, i18n.language)}</time>
                </span>
              </div>
              <span className="row">
                {x.botSnapshot && (
                  <Button variant="ghost" onClick={() => setReceived(x)}>
                    {t('bots.receivedButton')}
                  </Button>
                )}
                <Button variant="ghost" onClick={() => openTask(x.id)}>
                  {t('bots.history.open')}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <h3 className="section-title">{t('bots.history.learned')}</h3>
      {learnings.length === 0 ? (
        <p className="muted small">{t('bots.history.noLearnings')}</p>
      ) : (
        <ul className="plain-list">
          {learnings.map((l) => (
            <li key={l.id} className="small">
              <span className="chip">{t(`bots.learnings.status.${l.status}`, { defaultValue: t('bots.history.pending') })}</span> <del>{l.oldText || t('bots.learnings.append')}</del> → <ins>{l.newText}</ins>
            </li>
          ))}
        </ul>
      )}
      {received?.botSnapshot && <BotReceivedDialog snapshot={received.botSnapshot} provider={received.provider} onClose={() => setReceived(null)} />}
    </section>
  )
}
