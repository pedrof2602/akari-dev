import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FINAL_STATUSES } from '../../../shared/types'
import { updateSettings } from '../lib'
import { openTask, setState, useStore } from '../store'
import { ProviderDot } from './ui'

interface Cmd {
  id: string
  label: string
  group: string
  run: () => void
  dot?: React.ReactNode
}

export function CommandPalette() {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const [i, setI] = useState(0)
  const projects = useStore((s) => s.projects)
  const tasks = useStore((s) => s.tasks)
  const close = () => setState({ paletteOpen: false })

  const cmds = useMemo<Cmd[]>(() => {
    const g = { actions: t('palette.actions'), go: t('palette.go'), tasks: t('palette.tasks'), projects: t('palette.projects') }
    const list: Cmd[] = [
      { id: 'new', group: g.actions, label: t('palette.newTask'), run: () => setState((s) => ({ view: 'active', selectedTaskId: null, composerFocus: s.composerFocus + 1 })) },
      { id: 'theme', group: g.actions, label: t('palette.toggleTheme'), run: () => void updateSettings({ theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' }) },
      ...(['guided', 'standard', 'expert'] as const).map((lvl) => ({ id: `guide-${lvl}`, group: g.actions, label: t('palette.guide', { level: t(`guide.${lvl}.name`) }), run: () => void updateSettings({ guide: lvl }) })),
      ...(['active', 'review', 'history', 'bots', 'recipes', 'skills', 'settings'] as const).map((v) => ({ id: `go-${v}`, group: g.go, label: t(`nav.${v}`), run: () => setState({ view: v, selectedTaskId: null }) })),
      ...projects.map((p) => ({ id: `p-${p.id}`, group: g.projects, label: p.name, run: () => setState({ projectId: p.id, view: 'active', selectedTaskId: null }) })),
      ...Object.values(tasks)
        .filter((x) => !FINAL_STATUSES.includes(x.status))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((x) => ({ id: `t-${x.id}`, group: g.tasks, label: `${x.title} · ${t(`status.${x.status}`)}`, dot: <ProviderDot provider={x.provider} />, run: () => openTask(x.id) }))
    ]
    const needle = q.trim().toLowerCase()
    return needle ? list.filter((c) => c.label.toLowerCase().includes(needle)) : list
  }, [q, projects, tasks, t])

  const runAt = (k: number) => {
    const c = cmds[k]
    if (!c) return
    close()
    c.run()
  }

  return (
    <div className="scrim palette-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label={t('palette.label')}>
        <input
          className="palette-input"
          autoFocus
          placeholder={t('palette.placeholder')}
          value={q}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={cmds[i] ? `cmd-${cmds[i]!.id}` : undefined}
          onChange={(e) => {
            setQ(e.target.value)
            setI(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close()
            else if (e.key === 'ArrowDown') {
              e.preventDefault()
              setI((n) => Math.min(cmds.length - 1, n + 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setI((n) => Math.max(0, n - 1))
            } else if (e.key === 'Enter') runAt(i)
          }}
        />
        <ul id="palette-list" className="palette-list" role="listbox">
          {cmds.slice(0, 50).map((c, k) => (
            <li
              key={c.id}
              id={`cmd-${c.id}`}
              role="option"
              aria-selected={k === i}
              className={`palette-item ${k === i ? 'active' : ''}`}
              onMouseEnter={() => setI(k)}
              onMouseDown={(e) => {
                e.preventDefault()
                runAt(k)
              }}
            >
              {c.dot}
              <span className="truncate">{c.label}</span>
              <span className="muted small">{c.group}</span>
            </li>
          ))}
          {cmds.length === 0 && <li className="palette-empty muted">{t('palette.empty')}</li>}
        </ul>
      </div>
    </div>
  )
}
