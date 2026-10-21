import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Paperclip, X } from 'lucide-react'
import { call } from '../api'
import { errorText } from '../lib'
import { toast } from '../store'

// Imágenes adjuntas (por ejemplo, la captura de un bug): botón, pegar con Ctrl+V o arrastrar el archivo.
// La interfaz manda los bytes; el principal los guarda y devuelve una ruta que solo él puede validar.

export interface Attached {
  path: string
  name: string
  url: string
}

const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
const MAX = 10 * 1024 * 1024
export const MAX_IMAGES = 6

const readDataUrl = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(f)
  })

/** Valida y guarda una imagen; null (con aviso) si no sirve. */
export async function saveImage(f: File, t: (k: string, o?: Record<string, unknown>) => string): Promise<Attached | null> {
  if (!TYPES.includes(f.type)) {
    toast({ kind: 'error', text: t('attach.type', { name: f.name }) })
    return null
  }
  if (f.size > MAX) {
    toast({ kind: 'error', text: t('attach.size', { name: f.name }) })
    return null
  }
  try {
    const url = await readDataUrl(f)
    const saved = await call<{ path: string; name: string }>('attachments:save', { name: f.name || 'captura.png', mime: f.type, data: url.slice(url.indexOf(',') + 1) })
    return { path: saved.path, name: saved.name, url }
  } catch (e) {
    toast({ kind: 'error', text: errorText(e).text })
    return null
  }
}

/** Archivos de imagen de un evento de pegar o soltar. */
export const imageFiles = (list: FileList) => [...list].filter((f) => f.type.startsWith('image/'))

export function useAttachments() {
  const { t } = useTranslation()
  const [items, setItems] = useState<Attached[]>([])
  const count = useRef(0)
  count.current = items.length

  const add = useCallback(
    async (files: Iterable<File>) => {
      for (const f of files) {
        if (count.current >= MAX_IMAGES) {
          toast({ kind: 'error', text: t('attach.max', { count: MAX_IMAGES }) })
          break
        }
        count.current++
        const a = await saveImage(f, t)
        if (a) setItems((xs) => [...xs, a])
        else count.current--
      }
    },
    [t]
  )
  const remove = (path: string) => setItems((xs) => xs.filter((x) => x.path !== path))
  const clear = () => setItems([])

  /** Para el campo de texto y la zona de arrastre: pegar o soltar imágenes. */
  const handlers = {
    onPaste: (e: React.ClipboardEvent) => {
      const imgs = imageFiles(e.clipboardData.files)
      if (!imgs.length) return
      e.preventDefault()
      void add(imgs)
    },
    onDragOver: (e: React.DragEvent) => {
      if ([...e.dataTransfer.items].some((i) => i.kind === 'file')) e.preventDefault()
    },
    onDrop: (e: React.DragEvent) => {
      const imgs = imageFiles(e.dataTransfer.files)
      if (!imgs.length) return
      e.preventDefault()
      void add(imgs)
    }
  }
  return { items, add, remove, clear, handlers }
}

export function AttachButton({ onFiles, disabled }: { onFiles: (f: File[]) => void; disabled?: boolean }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button type="button" className="tool-btn" aria-label={t('attach.button')} title={`${t('attach.button')} (Ctrl+V)`} disabled={disabled} onClick={() => input.current?.click()}>
        <Paperclip size={16} strokeWidth={1.75} aria-hidden />
      </button>
      <input
        ref={input}
        type="file"
        accept={TYPES.join(',')}
        multiple
        hidden
        aria-hidden
        tabIndex={-1}
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
    </>
  )
}

export function AttachmentStrip({ items, onRemove }: { items: Attached[]; onRemove: (path: string) => void }) {
  const { t } = useTranslation()
  if (!items.length) return null
  return (
    <ul className="attach-strip" aria-label={t('attach.list')}>
      {items.map((a) => (
        <li key={a.path} className="attach-thumb" title={a.name}>
          <img src={a.url} alt={a.name} />
          <button type="button" className="attach-remove" aria-label={t('attach.remove', { name: a.name })} onClick={() => onRemove(a.path)}>
            <X size={11} strokeWidth={2.5} aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  )
}

/** Separa la lista de imágenes que la app agrega al mensaje, para mostrarla como adjuntos y no como texto. */
export function splitImagesNote(text: string): { text: string; images: string[] } {
  const m = /\n\n(?:Imágenes adjuntas|Attached images) \([^)]*\):\n((?:- .+\n?)+)$/.exec(text)
  if (!m) return { text, images: [] }
  return { text: text.slice(0, m.index), images: m[1]!.trim().split('\n').map((l) => l.replace(/^- /, '')) }
}
