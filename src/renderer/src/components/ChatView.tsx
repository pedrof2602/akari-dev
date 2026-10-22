import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Brain, Image as ImageIcon, Check, ChevronRight, FileEdit, FileText, Globe, ListTodo, Search, Terminal as TermIcon, Wrench, X } from 'lucide-react'
import { call, on } from '../api'
import { attempt } from '../lib'
import type { ChatEntry, Provider, Task, ToolAction } from '../../../shared/types'
import { Button, RiskBadge, Spinner, useGuide } from './ui'
import { useSlashCommands, useSlashMenu } from './SlashMenu'
import { modelLabel } from './ModelPicker'
import { AttachButton, AttachmentStrip, splitImagesNote, useAttachments } from './Attachments'

const ICONS: Record<ToolAction, typeof FileText> = { read: FileText, edit: FileEdit, command: TermIcon, search: Search, web: Globe, todo: ListTodo, other: Wrench }

type Group = { type: 'entry'; entry: ChatEntry } | { type: 'tools'; action: ToolAction; entries: ChatEntry[] }

/** Agrupa pasos consecutivos del mismo tipo: "Leyó 3 archivos". */
function group(entries: ChatEntry[]): Group[] {
  const out: Group[] = []
  for (const e of entries) {
    const last = out[out.length - 1]
    if (e.kind === 'tool' && e.tool) {
      if (last?.type === 'tools' && last.action === e.tool.action && e.tool.action !== 'command' && e.tool.state !== 'pending') last.entries.push(e)
      else out.push({ type: 'tools', action: e.tool.action, entries: [e] })
    } else out.push({ type: 'entry', entry: e })
  }
  return out
}

function basename(p: string) {
  return p.split('/').filter(Boolean).pop() ?? p
}

function ToolGroup({ g }: { g: Extract<Group, { type: 'tools' }> }) {
  const { t } = useTranslation()
  const guide = useGuide()
  const [open, setOpen] = useState(false)
  const Icon = ICONS[g.action]
  const running = g.entries.some((e) => e.tool?.state === 'running' || e.tool?.state === 'pending')
  const failed = g.entries.some((e) => e.tool?.state === 'failed' || e.tool?.state === 'denied')
  const first = g.entries[0]!.tool!
  const label =
    g.entries.length > 1
      ? t(`chat.tool.${g.action}.many`, { count: g.entries.length })
      : t(`chat.tool.${g.action}.one`, { target: g.action === 'command' ? first.target : basename(first.target), name: first.name })
  return (
    <div className={`tool-row ${failed ? 'tool-failed' : ''}`}>
      <button type="button" className="tool-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <ChevronRight size={14} className={`chev ${open ? 'open' : ''}`} aria-hidden />
        <Icon size={14} aria-hidden />
        <span className={`truncate ${g.action === 'command' ? 'mono' : ''}`}>{label}</span>
        {running ? <Spinner /> : failed ? <X size={14} className="danger" aria-label={t('chat.failed')} /> : <Check size={14} className="ok" aria-label={t('chat.done')} />}
      </button>
      {open && (
        <div className="tool-body">
          {g.entries.map((e) => (
            <div key={e.id}>
              <div className="mono small">{guide === 'expert' ? `${e.tool!.name} · ${e.tool!.target}` : e.tool!.target}</div>
              {e.tool!.output && <pre className="tool-output">{e.tool!.output}</pre>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function ApprovalCard({ task }: { task: Task }) {
  const { t } = useTranslation()
  const guide = useGuide()
  const a = task.pendingApproval
  const [busy, setBusy] = useState<string | null>(null)
  if (!a) return null
  const respond = async (decision: 'allow' | 'allow_always' | 'deny') => {
    setBusy(decision)
    await attempt(() => call('task:respond', { taskId: task.id, requestId: a.requestId, decision }))
    setBusy(null)
  }
  const explain = a.explanationKey ? t(`risk.explain.${a.explanationKey}`, { defaultValue: '' }) : ''
  return (
    <div className={`approval approval-${a.risk}`} role="alert" aria-live="assertive">
      <div className="approval-head">
        <strong>{t('chat.approvalTitle')}</strong>
        <RiskBadge risk={a.risk} />
      </div>
      <code className="approval-action">{a.action || a.tool}</code>
      {guide !== 'expert' && <p className="small">{explain || t('risk.explain.neutral')}</p>}
      <div className="row">
        <Button variant="primary" busy={busy === 'allow'} onClick={() => void respond('allow')} data-autofocus>
          {t('chat.allow')}
        </Button>
        {/* Un bot pregunta cada vez: sin "permitir siempre". */}
        {!task.botSnapshot && (
          <Button busy={busy === 'allow_always'} onClick={() => void respond('allow_always')}>
            {t('chat.allowAlways')}
          </Button>
        )}
        <Button variant="ghost" busy={busy === 'deny'} onClick={() => void respond('deny')}>
          {t('chat.deny')}
        </Button>
      </div>
    </div>
  )
}

export function ChatView({ task, inputFocusTick, draft }: { task: Task; inputFocusTick: number; draft?: string }) {
  const { t } = useTranslation()
  const [entries, setEntries] = useState<ChatEntry[]>([])
  const [text, setText] = useState(draft ?? '')
  const [sending, setSending] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const stick = useRef(true)

  useEffect(() => {
    let alive = true
    void call<ChatEntry[]>('task:messages', { taskId: task.id }).then((list) => alive && setEntries(list))
    const off = on<{ taskId: string; entry: ChatEntry }>('task:entry', ({ taskId, entry }) => {
      if (taskId !== task.id) return
      setEntries((prev) => {
        const i = prev.findIndex((e) => e.id === entry.id)
        if (i < 0) return [...prev, entry]
        const next = prev.slice()
        next[i] = entry
        return next
      })
    })
    return () => {
      alive = false
      off()
    }
  }, [task.id])

  useEffect(() => {
    if (inputFocusTick) inputRef.current?.focus()
  }, [inputFocusTick])
  useEffect(() => {
    if (draft !== undefined) setText(draft)
  }, [draft])

  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [entries, task.pendingApproval])

  const groups = useMemo(() => group(entries), [entries])
  const commands = useSlashCommands(task.projectId, task.provider !== 'codex' && task.provider !== 'google')
  const slash = useSlashMenu({ text, setText, inputRef, commands, placement: 'above' })
  const att = useAttachments()
  const working = task.status === 'working' || task.status === 'preparing'
  const blockSend = task.provider === 'codex' && working
  const final = ['merged', 'pr_open', 'discarded', 'closing', 'integrating'].includes(task.status)

  const send = async () => {
    const msg = text.trim()
    if (!msg || blockSend) return
    setSending(true)
    setText('')
    const images = att.items.map((a) => a.path)
    const ok = await attempt(() => call('task:send', { taskId: task.id, text: msg, images }))
    if (ok === undefined) setText(msg)
    else att.clear()
    setSending(false)
  }

  return (
    <div className="chat">
      <div
        className="chat-scroll"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
        }}
        role="log"
        aria-label={t('detail.conversation')}
      >
        {groups.map((g, i) =>
          g.type === 'tools' ? (
            <ToolGroup key={g.entries[0]!.id + i} g={g} />
          ) : g.entry.kind === 'user' ? (
            <UserMessage key={g.entry.id} text={g.entry.text} />
          ) : g.entry.kind === 'assistant' ? (
            <div key={g.entry.id} className="msg msg-assistant">
              {g.entry.text}
            </div>
          ) : g.entry.kind === 'thinking' ? (
            <details key={g.entry.id} className="msg-thinking">
              <summary>
                <Brain size={14} aria-hidden /> {t('chat.thinking')}
              </summary>
              <p>{g.entry.text}</p>
            </details>
          ) : (
            <div key={g.entry.id} className={`msg msg-${g.entry.kind}`}>
              {systemText(g.entry.text, t)}
            </div>
          )
        )}
        {working && !task.pendingApproval && (
          <div className="msg-working">
            <Spinner label={t('status.working')} />
          </div>
        )}
        <ApprovalCard task={task} />
      </div>
      {!final && (
        <div className="chat-input" onDragOver={att.handlers.onDragOver} onDrop={att.handlers.onDrop}>
          <AttachButton onFiles={(f) => void att.add(f)} disabled={blockSend} />
          <label htmlFor={`msg-${task.id}`} className="sr-only">
            {t('chat.placeholder')}
          </label>
          <div className="slash-anchor grow">
            <textarea
              id={`msg-${task.id}`}
              ref={inputRef}
              rows={text.includes('\n') ? 4 : 1}
              value={text}
              placeholder={blockSend ? t('chat.waitTurn') : commands.length ? t('chat.placeholderSlash') : t('chat.placeholder')}
              {...slash.inputProps}
              onPaste={att.handlers.onPaste}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (slash.onKeyDown(e)) return
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void send()
                }
              }}
            />
            {slash.menu}
            <AttachmentStrip items={att.items} onRemove={att.remove} />
          </div>
          <Button variant="primary" onClick={() => void send()} busy={sending} disabled={!text.trim() || blockSend}>
            {t('chat.send')}
          </Button>
        </div>
      )}
    </div>
  )
}

/** Avisos del sistema con formato propio (`fallback:<proveedor>:<modelo>`); el resto se muestra tal cual. */
function systemText(text: string, t: (k: string, o?: Record<string, string>) => string): string {
  const m = /^fallback:(\w+):(.*)$/.exec(text)
  if (!m) return text
  return t('chat.fallback', { model: modelLabel(t, { provider: m[1] as Provider, model: m[2] || null }) })
}

/** Mensaje propio: el texto y, aparte, las imágenes que se adjuntaron (no la lista de rutas que ve el agente). */
function UserMessage({ text }: { text: string }) {
  const parts = splitImagesNote(text)
  return (
    <div className="msg msg-user">
      {parts.text}
      {parts.images.length > 0 && (
        <span className="msg-images">
          {parts.images.map((p) => (
            <span key={p} className="chip">
              <ImageIcon size={12} aria-hidden /> {p.split('/').pop()}
            </span>
          ))}
        </span>
      )}
    </div>
  )
}

