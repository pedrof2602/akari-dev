import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Lightbulb } from 'lucide-react'
import { call, on } from '../api'
import { attempt } from '../lib'
import type { BotLearning } from '../../../shared/bots'
import type { Task } from '../../../shared/types'
import { Button, useGuide } from './ui'

/** "Aprendizajes" de la Revisión: ajustes que el bot propone a su prompt base. Aceptar, editar o descartar. */
export function Learnings({ task }: { task: Task }) {
  const { t } = useTranslation()
  const guide = useGuide()
  const [items, setItems] = useState<BotLearning[]>([])
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null)
  const [busy, setBusy] = useState<number | null>(null)

  const load = useCallback(async () => setItems((await attempt(() => call<BotLearning[]>('learnings:list', { taskId: task.id }), { retry: false })) ?? []), [task.id])
  useEffect(() => {
    void load()
    const offs = [on('learnings:changed', () => void load()), on('bots:changed', () => void load())]
    return () => offs.forEach((f) => f())
  }, [load])

  if (!task.botSnapshot || items.length === 0) return null
  const run = async (id: number, fn: () => Promise<unknown>) => {
    setBusy(id)
    await attempt(fn, { retry: false })
    setBusy(null)
    setEditing(null)
    await load()
  }

  return (
    <section className="summary learnings" aria-labelledby={`learn-${task.id}`}>
      <h2 id={`learn-${task.id}`} className="section-title">
        <Lightbulb size={15} aria-hidden /> {t('bots.learnings.title')}
      </h2>
      <p className="muted small">{t('bots.learnings.intro', { name: task.botSnapshot.name })}</p>
      {guide === 'expert' && <p className="muted small">{t('bots.learnings.introExpert')}</p>}
      <ul className="plain-list">
        {items.map((l) => (
          <li key={l.id} className="learning">
            <div className="learning-diff">
              <div>
                <span className="muted small">{t('bots.learnings.old')}</span>
                <pre className="code-block diff-del">{l.oldText || t('bots.learnings.append')}</pre>
              </div>
              <div>
                <span className="muted small">{t('bots.learnings.new')}</span>
                {editing?.id === l.id ? (
                  <textarea className="input" rows={4} value={editing.text} aria-label={t('bots.learnings.new')} onChange={(e) => setEditing({ id: l.id, text: e.target.value })} />
                ) : (
                  <pre className="code-block diff-add">{l.newText}</pre>
                )}
              </div>
            </div>
            {l.status === 'pending' ? (
              <div className="row">
                <Button variant="primary" busy={busy === l.id} onClick={() => void run(l.id, () => call('learnings:accept', { id: l.id, newText: editing?.id === l.id ? editing.text : undefined }))}>
                  {editing?.id === l.id ? t('bots.learnings.saveAccept') : t('bots.learnings.accept')}
                </Button>
                {editing?.id !== l.id && <Button onClick={() => setEditing({ id: l.id, text: l.newText })}>{t('bots.learnings.edit')}</Button>}
                <Button variant="ghost" busy={busy === l.id} onClick={() => void run(l.id, () => call('learnings:dismiss', { id: l.id }))}>
                  {t('bots.learnings.dismiss')}
                </Button>
              </div>
            ) : (
              <div className="row">
                <span className="chip">{t(`bots.learnings.status.${l.status}`)}</span>
                {(l.status === 'applied' || l.status === 'accepted') && (
                  <Button variant="ghost" busy={busy === l.id} onClick={() => void run(l.id, () => call('learnings:undo', { id: l.id }))}>
                    {t('bots.learnings.undo')}
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
