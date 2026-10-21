import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileMinus, FilePen, FilePlus, FileSymlink } from 'lucide-react'
import { call, on } from '../api'
import type { FileChange, FileChangeKind } from '../../../shared/types'

const KIND_ICON: Record<FileChangeKind, typeof FilePen> = { added: FilePlus, modified: FilePen, deleted: FileMinus, renamed: FileSymlink }

export function useChanges(taskId: string): FileChange[] {
  const [files, setFiles] = useState<FileChange[]>([])
  useEffect(() => {
    void call<FileChange[]>('task:changes', { taskId }).then(setFiles).catch(() => setFiles([]))
    return on<{ taskId: string; files: FileChange[] }>('task:changes', (m) => m.taskId === taskId && setFiles(m.files))
  }, [taskId])
  return files
}

export function ChangesPanel({ files, onOpenFile }: { files: FileChange[]; onOpenFile: (path: string) => void }) {
  const { t } = useTranslation()
  return (
    <aside className="changes" aria-label={t('detail.changes')}>
      <h2 className="section-title">
        {t('detail.changes')} <span className="muted">{files.length || ''}</span>
      </h2>
      {files.length === 0 ? (
        <p className="muted small">{t('detail.noChanges')}</p>
      ) : (
        <ul className="file-list">
          {files.map((f) => {
            const Icon = KIND_ICON[f.kind]
            return (
              <li key={f.path}>
                <button type="button" className="file-row" onClick={() => onOpenFile(f.path)} title={f.path}>
                  <Icon size={14} className={`kind-${f.kind}`} aria-label={t(`diff.kind.${f.kind}`)} />
                  <span className="truncate">{f.path}</span>
                  {f.binary ? (
                    <span className="muted small">{t('diff.binaryShort')}</span>
                  ) : (
                    <span className="numstat">
                      <span className="add">+{f.additions}</span> <span className="del">−{f.deletions}</span>
                    </span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </aside>
  )
}
