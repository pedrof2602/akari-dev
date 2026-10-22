import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle } from 'lucide-react'
import { call } from '../api'
import { attempt, updateSettings } from '../lib'
import { setState } from '../store'
import type { Project } from '../../../shared/types'
import { Button, Dialog } from './ui'

interface Preview {
  files: number
  big: string[]
  secrets: string[]
  createsGitignore: boolean
}

/** Elegir carpeta → si no es repo (o no tiene commits) ofrecer inicializarlo con confirmación clara (FR-013). */
export function useAddProject(onAdded?: (p: Project) => void) {
  const { t } = useTranslation()
  const [pending, setPending] = useState<{ path: string; repo: boolean; preview: Preview } | null>(null)
  const [busy, setBusy] = useState(false)

  const added = (p: Project) => {
    setState((s) => ({ projects: s.projects.some((x) => x.id === p.id) ? s.projects : [...s.projects, p], projectId: p.id, view: 'active', selectedTaskId: null }))
    void updateSettings({ lastProjectId: p.id })
    onAdded?.(p)
  }

  const start = async () => {
    const path = await attempt(() => call<string | null>('project:pick'))
    if (!path) return
    const info = await attempt(() => call<{ repo: boolean; commits: boolean; preview: Preview | null }>('project:inspect', { path }))
    if (!info) return
    if (info.commits) {
      const p = await attempt(() => call<Project>('project:add', { path }))
      if (p) added(p)
    } else setPending({ path, repo: info.repo, preview: info.preview! })
  }

  const confirmInit = async () => {
    if (!pending) return
    setBusy(true)
    const p = await attempt(() => call<Project>('project:init', { path: pending.path }))
    setBusy(false)
    if (p) {
      setPending(null)
      added(p)
    }
  }

  /** Carpeta sin git: solo la usan bots, que trabajan sobre una copia. */
  const useWithoutGit = async () => {
    if (!pending) return
    setBusy(true)
    const p = await attempt(() => call<Project>('project:addFolder', { path: pending.path }))
    setBusy(false)
    if (p) {
      setPending(null)
      added(p)
    }
  }

  const dialog = pending && (
    <Dialog
      title={t('project.init.title')}
      onClose={() => setPending(null)}
      footer={
        <>
          <Button variant="ghost" onClick={() => setPending(null)}>
            {t('common.cancel')}
          </Button>
          {!pending.repo && (
            <Button busy={busy} onClick={useWithoutGit} title={t('project.init.noGitNote')}>
              {t('project.init.noGit')}
            </Button>
          )}
          <Button variant="primary" busy={busy} onClick={confirmInit}>
            {t('project.init.confirm')}
          </Button>
        </>
      }
    >
      <p>{pending.repo ? t('project.init.noCommits') : t('project.init.notRepo')}</p>
      <p className="mono small">{pending.path}</p>
      {!pending.repo && <p className="muted small">{t('project.init.noGitNote')}</p>}
      <ul className="plain-list">
        <li>{t('project.init.files', { count: pending.preview.files })}</li>
        {pending.preview.createsGitignore && <li>{t('project.init.gitignore')}</li>}
      </ul>
      {pending.preview.secrets.length > 0 && (
        <div className="callout callout-warning" role="alert">
          <AlertTriangle size={16} aria-hidden />
          <div>
            <strong>{t('project.init.secretsTitle')}</strong>
            <p className="mono small">{pending.preview.secrets.slice(0, 8).join(', ')}</p>
          </div>
        </div>
      )}
      {pending.preview.big.length > 0 && (
        <div className="callout callout-warning" role="alert">
          <AlertTriangle size={16} aria-hidden />
          <div>
            <strong>{t('project.init.bigTitle')}</strong>
            <p className="mono small">{pending.preview.big.slice(0, 8).join(', ')}</p>
          </div>
        </div>
      )}
    </Dialog>
  )

  return { start, dialog }
}
