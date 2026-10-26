import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Brain } from 'lucide-react'
import { call, on } from '../api'
import { attempt } from '../lib'
import type { MemoryChange, MemoryOp } from '../../../shared/memory'
import type { Task } from '../../../shared/types'
import { Button } from './ui'

const editable = (op: MemoryOp) => (op.kind === 'add' ? op.text : op.kind === 'replace' ? op.newText : null)

/** "Memoria" de la Revisión: lo que el bot cambió (se deshace) o propuso (se acepta, edita o descarta). */
export function MemoryChanges({ task }: { task: Task }) {
  const { t } = useTranslation()
  const [items, setItems] = useState<MemoryChange[]>([])
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null)
  const [busy, setBusy] = useState<number | null>(null)

  const load = useCallback(async () => setItems((await attempt(() => call<MemoryChange[]>('memory:changes', { taskId: task.id }), { retry: false })) ?? []), [task.id])
  useEffect(() => {
    void load()
    return on('memory:changed', () => void load())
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
    <section className="summary learnings" aria-labelledby={`memory-${task.id}`}>
      <h2 id={`memory-${task.id}`} className="section-title">
        <Brain size={15} aria-hidden /> {t('memory.title')}
      </h2>
      <p className="muted small">{t('memory.intro', { name: task.botSnapshot.name })}</p>
      <ul className="plain-list">
        {items.map((c) => {
          const op = c.op
          const text = op ? editable(op) : null
          return (
            <li key={c.id} className="learning">
              <div className="row">
                {c.target && <span className="chip">{t(`memory.target.${c.target}`)}</span>}
                {op && <span className="muted small">{t(`memory.op.${op.kind}`)}</span>}
              </div>
              {op && (
                <div className="learning-diff">
                  {op.kind !== 'add' && (
                    <div>
                      <span className="muted small">{t('memory.old')}</span>
                      <pre className="code-block diff-del">{op.oldText}</pre>
                    </div>
                  )}
                  {text !== null && (
                    <div>
                      <span className="muted small">{t('memory.new')}</span>
                      {editing?.id === c.id ? (
                        <textarea className="input" rows={4} value={editing.text} aria-label={t('memory.new')} onChange={(e) => setEditing({ id: c.id, text: e.target.value })} />
                      ) : (
                        <pre className="code-block diff-add">{text}</pre>
                      )}
                    </div>
                  )}
                </div>
              )}
              {c.status === 'pending' ? (
                <div className="row">
                  {c.reason && <span className="muted small">{t(`memory.reason.${c.reason}`)}</span>}
                  <Button variant="primary" busy={busy === c.id} onClick={() => void run(c.id, () => call('memory:accept', { id: c.id, newText: editing?.id === c.id ? editing.text : undefined }))}>
                    {editing?.id === c.id ? t('memory.saveAccept') : t('memory.accept')}
                  </Button>
                  {text !== null && editing?.id !== c.id && <Button onClick={() => setEditing({ id: c.id, text })}>{t('memory.edit')}</Button>}
                  <Button variant="ghost" busy={busy === c.id} onClick={() => void run(c.id, () => call('memory:dismiss', { id: c.id }))}>
                    {t('memory.dismiss')}
                  </Button>
                </div>
              ) : (
                <div className="row">
                  <span className="chip">{t(`memory.status.${c.status}`)}</span>
                  {c.status === 'rejected' && c.reason && <span className="muted small">{t(`memory.reason.${c.reason}`)}</span>}
                  {(c.status === 'applied' || c.status === 'accepted') &&
                    // Sin el texto de después, el historial ya se podó: no hay con qué deshacer.
                    (c.afterText === null ? (
                      <span className="muted small">{t('memory.pruned')}</span>
                    ) : (
                      <Button variant="ghost" busy={busy === c.id} onClick={() => void run(c.id, () => call('memory:undo', { id: c.id }))}>
                        {t('memory.undo')}
                      </Button>
                    ))}
                  {/* Se aplicó solo en el proyecto: a los bots con más permisos les llega recién cuando la persona lo ve (spec D13). */}
                  {c.status === 'applied' && c.target === 'project' && c.seenAt === null && c.projectId && (
                    <>
                      <span className="muted small">{t('memory.unseen')}</span>
                      <Button variant="ghost" busy={busy === c.id} onClick={() => void run(c.id, () => call('memory:seen', { projectId: c.projectId, ids: [c.id] }))}>
                        {t('memory.seen')}
                      </Button>
                    </>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
