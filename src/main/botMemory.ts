import { botsFor } from '../shared/bots'
import { MEMORY_CAPS, type MemoryChange, type MemoryOp, type MemoryReason, type MemoryTarget, type MemoryView } from '../shared/memory'
import type { Store } from './db'
import { hasThirdPartyData } from './github'
import { applyOp, invertOp, opKey, opText, parseMemory, wholeLines } from './memory'
import type { MemoryFiles, MemoryPlace } from './memoryFiles'
import { scanSkill } from './skills'
import { TaskError } from './tasks'

// Memoria de los bots (spec: docs/specs/memoria.md): la del proyecto (compartida por sus bots), la de cada bot en cada
// proyecto y el perfil de la persona. Lo que devuelve `read` entra congelado en la foto del bot y va al agente
// delimitado como contexto. Los cambios los propone el bot con un bloque `<memoria>`; proyecto y bot se aplican solos
// (con registro y "Deshacer") salvo texto de terceros, bot sin aprobar, bot con web o conectores (lo que agrega o cambia)
// o algo que marque el escáner; la persona, nunca. Un bot sin aprobar solo recibe su propia memoria.

/** Etiquetas con las que el prompt delimita datos e instrucciones: un texto que las trae podría cerrar el bloque de datos. */
const PROMPT_TAGS = /<\/?\s*(memoria\w*|perfil_de_la_persona|instrucciones_del_bot|aprendizaje|resultado_etapa)\b/i

export interface MemoryRead {
  bot: string | null
  project: string | null
  user: string | null
  /** Avisos para "Qué recibió": `truncated:project`, `unreadable:user`, `withheld:user`… */
  notes: string[]
  /** Largo real de las memorias que pasaban el tope y se recortaron (para que el bot sepa que tiene que consolidar). */
  sizes?: Partial<Record<MemoryTarget, number>>
}

export interface BotMemory {
  /** `approved: false` (bot sin aprobar): solo su propia memoria, ni la del proyecto ni la de la persona. */
  read(botId: string, projectId: string, opts?: { approved?: boolean }): MemoryRead
  /** Al borrar un bot. */
  forget?(botId: string): void
}

export const noMemory: BotMemory = { read: () => ({ bot: null, project: null, user: null, notes: [] }) }

export interface MemoryDeps {
  store: Store
  files: MemoryFiles
  changed?: () => void
}

export function createMemory(d: MemoryDeps) {
  const { store, files } = d

  function place(projectId: string, botId?: string | null): MemoryPlace {
    const p = store.getProject(projectId)
    if (!p) throw new TaskError('project_not_found')
    const b = botId ? store.getBot(botId) : undefined
    return { projectId, projectName: p.name, ...(b ? { botId: b.id, botName: b.name } : {}) }
  }

  function must(id: number): MemoryChange {
    const c = store.getMemoryChange(id)
    if (!c) throw new TaskError('memory_not_found')
    return c
  }

  /** Texto actual del archivo para escribir encima; uno que no se pudo leer no se pisa (spec D11). */
  function readable(target: MemoryTarget, p?: MemoryPlace): string {
    const r = files.read(target, p)
    if (r.unreadable) throw new TaskError('memory_unreadable')
    return r.text
  }

  const audit = (c: MemoryChange, action: 'memory_applied' | 'memory_undone', source: string) => {
    const op = c.op!
    store.addAudit({ botId: c.botId, action, source, detail: `${op.target}: ${(op.kind === 'add' ? op.text : op.oldText).slice(0, 80)}` })
  }

  /** Por qué un cambio válido espera a la persona (null = se aplica solo). `external`: el bot tenía web o conectores. */
  function hold(op: MemoryOp, f: { thirdParty: boolean; approved: boolean; external: boolean }): MemoryReason | null {
    const text = opText(op)
    if (PROMPT_TAGS.test(text) || scanSkill([{ path: 'memoria', text }]).length) return 'flagged'
    if (f.thirdParty) return 'third_party'
    if (!f.approved) return 'unapproved'
    // Lo que leyó de la web o de un conector pudo pedirle que guarde algo; quitar no mete texto nuevo.
    if (f.external && op.kind !== 'remove') return 'external'
    return op.target === 'user' ? 'user' : null
  }

  /** Lo resuelto de esa memoria más allá de los últimos 50 pierde el texto para deshacer (spec D10). */
  function prune(c: MemoryChange): void {
    if (c.target && c.status !== 'pending') store.pruneMemoryChanges({ target: c.target, projectId: c.projectId, botId: c.botId })
  }

  function record(c: Omit<MemoryChange, 'id' | 'createdAt'>): MemoryChange {
    const added = store.addMemoryChange(c)
    prune(added)
    return added
  }

  return {
    read(botId: string, projectId: string, opts: { approved?: boolean } = {}): MemoryRead {
      if (!store.getProject(projectId)) return noMemory.read(botId, projectId)
      const p = place(projectId, botId)
      const notes: string[] = []
      const sizes: Partial<Record<MemoryTarget, number>> = {}
      const get = (t: MemoryTarget): string | null => {
        // Un bot sin aprobar (p. ej. importado) no recibe lo del proyecto ni el perfil de la persona.
        if (t !== 'bot' && opts.approved === false) {
          if (files.read(t, p).text.trim()) notes.push(`withheld:${t}`)
          return null
        }
        const r = files.read(t, p)
        if (r.unreadable) notes.push(`unreadable:${t}`)
        let text = r.text.trim()
        if (text.length > MEMORY_CAPS[t]) {
          sizes[t] = text.length
          text = text.slice(0, MEMORY_CAPS[t])
          notes.push(`truncated:${t}`)
        }
        return text || null
      }
      const out: MemoryRead = { project: get('project'), bot: p.botId ? get('bot') : null, user: get('user'), notes }
      return Object.keys(sizes).length ? { ...out, sizes } : out
    },

    forget: (botId: string) => files.removeBot(botId),

    list: (f: { botId?: string; taskId?: string }) => store.listMemoryChanges(f),

    /** Al terminar un turno de un bot: aplica o deja pendiente cada operación del último bloque `<memoria>`. */
    propose(botId: string, taskId: string, lastAssistantText: string): MemoryChange[] {
      const ops = parseMemory(lastAssistantText)
      const task = store.getTask(taskId)
      const bot = store.getBot(botId)
      if (!ops.length || !task || !bot) return []
      // Otro turno de la misma tarea con el mismo bloque no repite nada (un rechazo se reintenta: el archivo pudo cambiar).
      // Por operación, el último cambio que no fue un rechazo (o, si todos lo fueron, el último rechazo).
      const prev = new Map<string, MemoryChange>()
      for (const c of store.listMemoryChanges({ taskId })) {
        const k = opKey(c.op)
        const cur = prev.get(k)
        if (!cur || (cur.status === 'rejected' && c.status !== 'rejected')) prev.set(k, c)
      }
      const seen = new Set<string>()
      const thirdParty = task.issueNumber != null || (task.origin === 'trigger' && hasThirdPartyData(task.goal))
      // Lo que el bot tenía al correr (la foto), no lo que tiene ahora. codex y agy cargan los MCP globales siempre.
      const snap = task.botSnapshot ?? bot
      const external = task.provider === 'codex' || task.provider === 'google' || snap.expert.web || snap.connectors.length > 0
      const p = place(task.projectId, botId)
      const out: MemoryChange[] = []
      try {
        for (const op of ops) {
          const key = opKey(op)
          const old = prev.get(key)
          if (seen.has(key) || (old && old.status !== 'rejected')) continue
          seen.add(key)
          const base = { botId, taskId, projectId: task.projectId, target: op?.target ?? null, op, beforeText: null, afterText: null }
          if (!op) {
            if (old?.reason !== 'invalid_target') out.push(record({ ...base, status: 'rejected', reason: 'invalid_target' }))
            continue
          }
          const cur = files.read(op.target, p)
          // Un archivo que no se pudo leer no es uno vacío: escribirlo pisaría lo que tenga (spec D11).
          if (cur.unreadable) {
            if (old?.reason !== 'unreadable') out.push(record({ ...base, status: 'rejected', reason: 'unreadable' }))
            continue
          }
          const before = cur.text
          const r = applyOp(before, op, MEMORY_CAPS[op.target])
          if (!r.ok) {
            if (old?.reason !== r.reason) out.push(record({ ...base, status: 'rejected', reason: r.reason }))
            continue
          }
          const why = hold(op, { thirdParty, approved: bot.approved, external })
          if (why) {
            out.push(record({ ...base, status: 'pending', reason: why }))
            continue
          }
          // Todo es sincrónico en el proceso principal: leer, validar y escribir no se intercala con otra tarea.
          try {
            files.write(op.target, p, r.text)
          } catch {
            // No es todo o nada: lo ya aplicado queda (con su "Deshacer") y las siguientes se intentan igual.
            if (old?.reason !== 'write_failed') out.push(record({ ...base, status: 'rejected', reason: 'write_failed' }))
            continue
          }
          const c = record({ ...base, beforeText: before, afterText: r.text, status: 'applied', reason: null })
          audit(c, 'memory_applied', 'automático')
          out.push(c)
        }
      } finally {
        if (out.length) d.changed?.()
      }
      return out
    },

    /** Aceptar un cambio pendiente (con el texto nuevo editado, si se quiere), validado contra el archivo actual. */
    accept(id: number, newText?: string): MemoryChange {
      const c = must(id)
      if (c.status !== 'pending' || !c.op || !c.projectId) throw new TaskError('memory_stale')
      const edited = newText?.trim()
      const op: MemoryOp = !edited ? c.op : c.op.kind === 'add' ? { ...c.op, text: edited } : c.op.kind === 'replace' ? { ...c.op, newText: edited } : c.op
      const p = place(c.projectId, c.botId)
      const before = readable(op.target, p)
      const r = applyOp(before, op, MEMORY_CAPS[op.target])
      if (!r.ok) {
        store.updateMemoryChange(id, { status: 'stale' })
        d.changed?.()
        throw new TaskError('memory_stale', r.reason)
      }
      files.write(op.target, p, r.text)
      store.updateMemoryChange(id, { status: 'accepted', op, beforeText: before, afterText: r.text })
      audit(must(id), 'memory_applied', 'persona')
      prune(must(id))
      d.changed?.()
      return must(id)
    },

    dismiss(id: number): void {
      if (must(id).status !== 'pending') return
      store.updateMemoryChange(id, { status: 'dismissed' })
      prune(must(id))
      d.changed?.()
    },

    /** Deshacer: si el archivo no cambió desde entonces vuelve al texto de antes; si cambió, se aplica la operación inversa. */
    undo(id: number): MemoryChange {
      const c = must(id)
      if ((c.status !== 'applied' && c.status !== 'accepted') || !c.op || !c.projectId) throw new TaskError('memory_stale')
      // Podado (spec D10): ya no guarda con qué volver atrás. Queda aplicado en el historial.
      if (c.afterText === null) throw new TaskError('memory_stale')
      const p = place(c.projectId, c.botId)
      const cur = readable(c.op.target, p)
      let back: string | null = cur === c.afterText ? c.beforeText : null
      // Lo agregado se quita solo si sigue siendo líneas enteras: si la persona lo editó, no se borra la mitad.
      if (back === null && (c.op.kind !== 'add' || wholeLines(cur, c.op.text))) {
        const r = applyOp(cur, invertOp(c.op), MEMORY_CAPS[c.op.target])
        back = r.ok ? r.text : null
      }
      if (back === null) {
        store.updateMemoryChange(id, { status: 'stale' })
        d.changed?.()
        throw new TaskError('memory_stale')
      }
      files.write(c.op.target, p, back)
      store.updateMemoryChange(id, { status: 'undone' })
      audit(c, 'memory_undone', 'persona')
      d.changed?.()
      return must(id)
    },

    /** Lo que se ve en Ajustes > Memoria para un proyecto. */
    view(projectId: string): MemoryView {
      const p = place(projectId)
      const project = files.read('project', p)
      const user = files.read('user')
      return {
        project: project.text,
        user: user.text,
        ...(project.unreadable ? { projectUnreadable: true } : {}),
        ...(user.unreadable ? { userUnreadable: true } : {}),
        bots: botsFor(store.listBots(), projectId).map((b) => {
          const r = files.read('bot', place(projectId, b.id))
          return { botId: b.id, name: b.name, text: r.text, ...(r.unreadable ? { unreadable: true } : {}) }
        })
      }
    },

    /** Edición a mano desde Ajustes (los mismos topes). */
    edit(target: MemoryTarget, projectId: string | null, botId: string | null, text: string): void {
      if (text.length > MEMORY_CAPS[target]) throw new TaskError('memory_full')
      // Un archivo con NUL después se lee como ilegible para siempre.
      if (text.includes('\u0000')) throw new TaskError('memory_invalid')
      if (target !== 'user' && !projectId) throw new TaskError('invalid_input')
      if (target === 'bot' && !botId) throw new TaskError('invalid_input')
      const p = target === 'user' ? undefined : place(projectId!, botId)
      // Un bot borrado mientras Ajustes estaba abierto (si no, la lectura lo daría como archivo ilegible).
      if (target === 'bot' && !p?.botId) throw new TaskError('bot_not_found')
      // Pudo volverse ilegible después de abrir Ajustes: se arregla desde la carpeta, no se pisa.
      readable(target, p)
      files.write(target, p, text)
      d.changed?.()
    },

    /** Carpeta para "Abrir carpeta": la del proyecto o la raíz (se crea si no existe). */
    folder(projectId: string | null): string {
      return files.ensureDir(projectId ? files.projectDir(place(projectId), true) : files.root)
    }
  }
}

export type Memory = ReturnType<typeof createMemory>
