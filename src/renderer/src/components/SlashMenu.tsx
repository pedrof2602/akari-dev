import { useEffect, useId, useState, type KeyboardEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { call } from '../api'
import { botSlug, type Bot } from '../../../shared/bots'
import type { SlashCommand } from '../../../shared/types'
import { BotIcon } from './botParts'

// Menú "/" para invocar habilidades a mano, como en Claude Code: se escribe `/nombre` al principio del
// mensaje (también varias seguidas: `/a /b texto`) y Claude Code las carga en ese turno. Con `bots`, escribir `@`
// ofrece los bots (se asigna uno por tarea).

export function useSlashCommands(projectId: string | null, enabled: boolean): SlashCommand[] {
  const [list, setList] = useState<SlashCommand[]>([])
  useEffect(() => {
    if (!enabled) return setList([])
    void call<SlashCommand[]>('skills:commands', { projectId: projectId ?? undefined })
      .then(setList)
      .catch(() => setList([]))
  }, [projectId, enabled])
  return list
}

/** El "/algo" que se está escribiendo, si el cursor está en un comando al principio del texto. */
export function slashQuery(before: string): string | null {
  const m = /^(?:\/\S+\s+)*\/([\w.:-]*)$/.exec(before)
  return m ? m[1]! : null
}

/** El "@algo" que se está escribiendo, si el cursor está en una mención. */
export function mentionQuery(before: string): string | null {
  const m = /(?:^|\s)@([\p{L}\p{N}_-]*)$/u.exec(before)
  return m ? m[1]! : null
}

type Item = { kind: 'cmd'; c: SlashCommand } | { kind: 'bot'; b: Bot }

export function useSlashMenu({
  text,
  setText,
  inputRef,
  commands,
  bots = [],
  placement
}: {
  text: string
  setText: (t: string) => void
  inputRef: RefObject<HTMLTextAreaElement | null>
  commands: SlashCommand[]
  bots?: Bot[]
  placement: 'above' | 'below'
}) {
  const { t } = useTranslation()
  const id = useId()
  const [caret, setCaret] = useState(0)
  const [active, setActive] = useState(0)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const before = text.slice(0, caret)
  const query = slashQuery(before)
  const mention = query == null ? mentionQuery(before) : null
  const matches: Item[] =
    query != null
      ? commands.filter((c) => c.name.toLowerCase().includes(query.toLowerCase())).slice(0, 8).map((c) => ({ kind: 'cmd', c }))
      : mention != null
        ? bots.filter((b) => !b.paused && botSlug(b.name).includes(botSlug(mention))).slice(0, 8).map((b) => ({ kind: 'bot', b }))
        : []
  const open = matches.length > 0 && dismissed !== before

  useEffect(() => setActive(0), [query, mention])

  const pick = (item: Item) => {
    const word = item.kind === 'cmd' ? item.c.name : botSlug(item.b.name)
    const start = before.length - (query ?? mention ?? '').length - 1
    const next = `${text.slice(0, start)}${item.kind === 'cmd' ? '/' : '@'}${word} ${text.slice(caret).replace(/^\S*\s?/, '')}`
    setText(next)
    const pos = start + word.length + 2
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.setSelectionRange(pos, pos)
      setCaret(pos)
    })
  }

  /** true si la tecla era para el menú (el campo no debe procesarla). */
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length)
      return true
    }
    if ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey) || e.key === 'Tab') {
      e.preventDefault()
      pick(matches[active]!)
      return true
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setDismissed(before)
      return true
    }
    return false
  }

  const track = (el: HTMLTextAreaElement) => setCaret(el.selectionStart ?? el.value.length)

  const inputProps = {
    role: 'combobox' as const,
    'aria-expanded': open,
    'aria-controls': open ? id : undefined,
    'aria-activedescendant': open ? `${id}-${active}` : undefined,
    'aria-autocomplete': 'list' as const,
    onSelect: (e: React.SyntheticEvent<HTMLTextAreaElement>) => track(e.currentTarget),
    onInput: (e: React.FormEvent<HTMLTextAreaElement>) => track(e.currentTarget)
  }

  const menu = open ? (
    <ul id={id} role="listbox" aria-label={t(query != null ? 'slash.label' : 'bots.mentionLabel')} className={`slash-menu slash-${placement}`}>
      {matches.map((item, i) => (
        <li
          key={item.kind === 'cmd' ? item.c.name : item.b.id}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === active}
          className={`slash-item ${i === active ? 'active' : ''}`}
          onMouseDown={(e) => {
            e.preventDefault()
            pick(item)
          }}
          onMouseEnter={() => setActive(i)}
        >
          {item.kind === 'cmd' ? (
            <>
              <span className="mono">/{item.c.name}</span>
              {item.c.argumentHint && <span className="mono muted small">{item.c.argumentHint}</span>}
              <span className="muted small truncate">{item.c.description}</span>
              {item.c.scope === 'project' && <span className="chip">{t('slash.project')}</span>}
            </>
          ) : (
            <>
              <BotIcon name={item.b.icon} />
              <span className="mono">@{botSlug(item.b.name)}</span>
              <span className="muted small truncate">{item.b.description}</span>
            </>
          )}
        </li>
      ))}
    </ul>
  ) : null

  return { menu, onKeyDown, inputProps }
}
