import { Fragment, useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot as BotGlyph, Code2, FileText, GitPullRequest, Inbox, Search, Server, ShieldCheck, TestTube, type LucideIcon } from 'lucide-react'
import { call, on } from '../api'
import { attempt } from '../lib'
import { agentPolicy, type Bot, type BotSnapshot } from '../../../shared/bots'
import type { Provider, Routine } from '../../../shared/types'
import { Dialog } from './ui'

const ICONS: Record<string, LucideIcon> = {
  bot: BotGlyph, code: Code2, 'test-tube': TestTube, 'git-pull-request': GitPullRequest, inbox: Inbox, server: Server, 'file-text': FileText, search: Search, shield: ShieldCheck
}

export function BotIcon({ name, size = 15 }: { name: string; size?: number }) {
  const Icon = ICONS[name] ?? BotGlyph
  return <Icon size={size} aria-hidden />
}

/** Los bots (null mientras carga) y cómo recargarlos; se actualizan solos cuando el principal avisa. */
export function useBots(): { bots: Bot[] | null; error: boolean; reload: () => Promise<void> } {
  const [bots, setBots] = useState<Bot[] | null>(null)
  const [error, setError] = useState(false)
  const reload = useCallback(async () => {
    const r = await attempt(() => call<Bot[]>('bots:list'), { retry: false })
    setError(r === undefined)
    if (r) setBots(r)
  }, [])
  useEffect(() => {
    void reload()
    const offs = [on('bots:changed', () => void reload()), on('routines:changed', () => void reload())]
    return () => offs.forEach((f) => f())
  }, [reload])
  return { bots, error, reload }
}

/** Lo que este agente no puede cumplir del bot, como claves `bots.degrade.*`. */
export const degradations = (b: Pick<BotSnapshot, 'autonomy' | 'skills' | 'connectors' | 'expert'>, provider: Provider): string[] => agentPolicy(b, provider).degraded

export function DegradeList({ keys }: { keys: string[] }) {
  const { t } = useTranslation()
  if (!keys.length) return null
  return (
    <ul className="degrade-list" aria-label={t('bots.degradeLabel')}>
      {keys.map((k) => (
        <li key={k} className="small">
          {t(`bots.degrade.${k}`)}
        </li>
      ))}
    </ul>
  )
}

/** Detalle de la tarea: qué recibió el bot (prompt, habilidades, permisos, memoria, degradaciones). */
export function BotReceivedDialog({ snapshot, provider, onClose }: { snapshot: BotSnapshot; provider: Provider; onClose: () => void }) {
  const { t } = useTranslation()
  const none = <span className="muted">{t('bots.received.none')}</span>
  return (
    <Dialog title={t('bots.received.title', { name: snapshot.name })} onClose={onClose} wide>
      <dl className="received">
        <dt>{t('bots.received.prompt')}</dt>
        <dd>
          <pre className="code-block">{snapshot.basePrompt}</pre>
        </dd>
        <dt>{t('bots.received.permissions')}</dt>
        <dd>
          <strong>{t(`bots.autonomy.${snapshot.autonomy}`)}</strong>
          <p className="muted small">{t(`bots.autonomy.${snapshot.autonomy}Hint`)}</p>
          <p className="muted small">{t('bots.received.alwaysAsk')}</p>
          <DegradeList keys={degradations(snapshot, provider)} />
        </dd>
        <dt>{t('bots.received.skills')}</dt>
        <dd>{snapshot.skills.length ? snapshot.skills.join(', ') : none}</dd>
        <dt>{t('bots.received.connectors')}</dt>
        <dd>{snapshot.connectors.length ? snapshot.connectors.join(', ') : none}</dd>
        {([
          ['projectMemory', 'project', snapshot.projectMemory],
          ['memory', 'bot', snapshot.memory],
          ['userMemory', 'user', snapshot.userMemory]
        ] as const).map(([label, target, text]) => {
          // Avisos de esa memoria: `truncated:project` → "truncated".
          const notes = (snapshot.memoryNotes ?? []).filter((n) => n.endsWith(`:${target}`)).map((n) => n.split(':')[0]!)
          return (
            <Fragment key={label}>
              <dt>{t(`bots.received.${label}`)}</dt>
              <dd>
                {text ? <pre className="code-block">{text}</pre> : none}
                {notes.map((n) => {
                  // Las fotos nuevas traen el largo real de lo recortado; las viejas, solo el aviso.
                  const size = n === 'truncated' ? snapshot.memorySizes?.[target] : undefined
                  return (
                    <p key={n} className="muted small">
                      {size ? t('bots.received.notes.truncatedSize', { n: size }) : n === 'filtered' ? t('bots.received.notes.filtered', { count: snapshot.memoryFiltered ?? 0 }) : t(`bots.received.notes.${n}`)}
                    </p>
                  )
                })}
              </dd>
            </Fragment>
          )
        })}
      </dl>
    </Dialog>
  )
}

// Lunes primero; los números son los de `Date.getDay` (0 = domingo).
export const WEEK = [1, 2, 3, 4, 5, 6, 0]

/** Resumen corto de un disparador: "lun mar mié · 09:00", "Cada 6 h", "Issue con la etiqueta «bug»"… */
export function useTriggerSummary(procedureName?: (id: string) => string) {
  const { t, i18n } = useTranslation()
  return (g: Routine['trigger']): string => {
    if (g.kind === 'every') return t('routines.everyN', { n: g.hours })
    if (g.kind === 'after') return t('routines.afterName', { name: procedureName?.(g.procedureId) ?? '—' })
    if (g.kind === 'github') return t(`bots.trigger.github.${g.event}`, { label: g.label ?? '' })
    const day = (d: number) => new Date(2024, 0, 7 + d).toLocaleDateString(i18n.language, { weekday: 'short' })
    return `${g.days.length === 7 ? t('routines.everyDay') : WEEK.filter((d) => g.days.includes(d)).map(day).join(' ')} · ${g.at}`
  }
}
