import { useEffect, useId, useState, type KeyboardEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { call } from '../api'
import type { SlashCommand } from '../../../shared/types'

// Menú "/" para invocar habilidades a mano, como en Claude Code: se escribe `/nombre` al principio del
// mensaje (también varias seguidas: `/a /b texto`) y Claude Code las carga en ese turno.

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

export function useSlashMenu({
  text,
  setText,
  inputRef,
  commands,
  placement
}: {
  text: string
  setText: (t: string) => void
  inputRef: RefObject<HTMLTextAreaElement | null>
  commands: SlashCommand[]
  placement: 'above' | 'below'
}) {
  const { t } = useTranslation()
  const id = useId()
  const [caret, setCaret] = useState(0)
  const [active, setActive] = useState(0)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const before = text.slice(0, caret)
  const query = slashQuery(before)
  const matches = query == null ? [] : commands.filter((c) => c.name.toLowerCase().includes(query.toLowerCase())).slice(0, 8)
  const open = matches.length > 0 && dismissed !== before

  useEffect(() => setActive(0), [query])

  const pick = (c: SlashCommand) => {
    const start = before.length - (query?.length ?? 0) - 1
    const next = `${text.slice(0, start)}/${c.name} ${text.slice(caret).replace(/^\S*\s?/, '')}`
    setText(next)
    const pos = start + c.name.length + 2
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
    <ul id={id} role="listbox" aria-label={t('slash.label')} className={`slash-menu slash-${placement}`}>
      {matches.map((c, i) => (
        <li
          key={c.name}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === active}
          className={`slash-item ${i === active ? 'active' : ''}`}
          onMouseDown={(e) => {
            e.preventDefault()
            pick(c)
          }}
          onMouseEnter={() => setActive(i)}
        >
          <span className="mono">/{c.name}</span>
          {c.argumentHint && <span className="mono muted small">{c.argumentHint}</span>}
          <span className="muted small truncate">{c.description}</span>
          {c.scope === 'project' && <span className="chip">{t('slash.project')}</span>}
        </li>
      ))}
    </ul>
  ) : null

  return { menu, onKeyDown, inputProps }
}
