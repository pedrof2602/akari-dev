import { botsFor } from '../shared/bots'
import { MEMORY_CAPS, sendsUserProfile, type MemoryChange, type MemoryOp, type MemoryReason, type MemoryTarget, type MemoryView } from '../shared/memory'
import type { Bot, BotSnapshot } from '../shared/bots'
import type { Provider, Task } from '../shared/types'
import type { Store } from './db'
import { hasThirdPartyData } from './github'
import { applyOp, hasSecretValue, invertOp, maskSecrets, opKey, opText, parseMemory, wholeLines } from './memory'
import type { MemoryFiles, MemoryPlace } from './memoryFiles'
import { scanSkill } from './skills'
import { TaskError } from './tasks'

// Memoria de los bots (spec: docs/specs/memoria.md): la del proyecto (compartida por sus bots), la de cada bot en cada
// proyecto y el perfil de la persona. Lo que devuelve `read` entra congelado en la foto del bot y va al agente
// delimitado como contexto. Los cambios los propone el bot con un bloque `<memoria>`; proyecto y bot se aplican solos
// (con registro y "Deshacer") salvo texto de terceros, bot sin aprobar, bot con web o conectores (en una etapa de un flujo,
// también si los tuvo una etapa anterior) o algo que marque el escáner; la persona, nunca. Un bot sin aprobar solo recibe
// su propia memoria; uno con más permisos recibe la del proyecto sin los cambios automáticos que la persona no vio.

/** Etiquetas con las que el prompt delimita datos e instrucciones: un texto que las trae podría cerrar el bloque de datos. */
const PROMPT_TAGS = /<\/?\s*(memoria\w*|perfil_de_la_persona|instrucciones_del_bot|aprendizaje|resultado_etapa)\b/i

export interface MemoryRead {
  bot: string | null
  project: string | null
  user: string | null
  /** Avisos para "Qué recibió": `truncated:project`, `unreadable:user`, `withheld:user`… */
  notes: string[]
  /** Largo real del archivo cuando no es lo que se mandó (recortado por el tope o filtrado): el espacio que le queda al bot. */
  sizes?: Partial<Record<MemoryTarget, number>>
  /** Cuántos cambios automáticos sin revisar se sacaron de la memoria del proyecto (`filtered:project`). */
  filtered?: number
}

export interface ReadOpts {
  /** `false` (bot sin aprobar): solo su propia memoria, ni la del proyecto ni la de la persona. */
  approved?: boolean
  /** Bot con más permisos (`elevatedBot`): la memoria del proyecto le llega sin lo no revisado (spec D13). */
  elevated?: boolean
  /** Proveedor que va a correr la tarea, para el perfil (spec D17). `null` = no se sabe: no se manda. Sin el campo no se filtra. */
  provider?: Provider | null
}

export interface BotMemory {
  read(botId: string, projectId: string, opts?: ReadOpts): MemoryRead
  /** Al borrar un bot. */
  forget?(botId: string): void
}

export const noMemory: BotMemory = { read: () => ({ bot: null, project: null, user: null, notes: [] }) }

export interface MemoryDeps {
  store: Store
  files: MemoryFiles
  changed?: () => void
  /** Ajustes > Memoria: a qué proveedores se manda el perfil (`memoryUserProviders`). */
  userProviders?: () => Partial<Record<Provider, boolean>>
}

/**
 * Más permisos (spec D13): corre comandos sin preguntar, lee la web o conectores, o usa un agente que carga los MCP globales
 * y puede leer la carpeta de memoria entera. A estos no les llega lo que se aplicó solo en el proyecto sin que la persona lo vea.
 */
export const elevatedBot = (b: Pick<Bot | BotSnapshot, 'autonomy' | 'expert' | 'connectors'>, provider?: Provider): boolean =>
  b.autonomy === 'auto' || b.expert.web || b.connectors.length > 0 || provider === 'codex' || provider === 'google'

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
    // Se enmascara antes de cortar: una clave cortada a la mitad ya no se reconocería (spec FR-049).
    store.addAudit({ botId: c.botId, action, source, detail: `${op.target}: ${maskSecrets(op.kind === 'add' ? op.text : op.oldText).slice(0, 80)}` })
  }

  /** Si la tarea recibió texto de terceros y si el bot tenía acceso externo (según la foto: lo que tenía al correr). */
  function marks(t: Task): { thirdParty: boolean; external: boolean } {
    const snap = t.botSnapshot ?? (t.botId ? store.getBot(t.botId) : undefined)
    return {
      thirdParty: t.issueNumber != null || (t.origin === 'trigger' && hasThirdPartyData(t.goal)),
      // codex y agy cargan los MCP globales siempre.
      external: t.provider === 'codex' || t.provider === 'google' || !!snap?.expert.web || (snap?.connectors.length ?? 0) > 0
    }
  }

  /** En una etapa de un flujo valen las marcas de cualquier tarea de esa corrida: la salida de una pasa a la siguiente (spec D14). */
  function runMarks(task: Task): { thirdParty: boolean; external: boolean } {
    const m = marks(task)
    const run = task.flowRunId ? store.getFlowRun(task.flowRunId) : undefined
    if (!run) return m
    for (const id of new Set([run.taskId, ...run.attempts.map((a) => a.taskId)])) {
      const t = id === task.id ? undefined : store.getTask(id)
      if (!t) continue
      const o = marks(t)
      m.thirdParty ||= o.thirdParty
      m.external ||= o.external
    }
    return m
  }

  /**
   * El texto de antes de un cambio aplicado, partiendo de `cur`: si el archivo no cambió desde entonces, el texto anterior; si
   * cambió, la operación inversa. Lo agregado se quita solo si sigue siendo líneas enteras (no se borra media línea editada).
   * `null`: ya no se puede. `cap`: el tope para escribir; el filtro no escribe nada y no lo usa (después se recorta igual).
   */
  function revert(cur: string, c: MemoryChange, cap = c.op ? MEMORY_CAPS[c.op.target] : 0): string | null {
    if (!c.op || c.afterText === null) return null
    if (cur === c.afterText) return c.beforeText
    if (c.op.kind === 'add' && !wholeLines(cur, c.op.text)) return null
    const r = applyOp(cur, invertOp(c.op), cap)
    return r.ok ? r.text : null
  }

  /** `proyecto.md` sin los cambios automáticos que la persona no vio, del más nuevo al más viejo (spec FR-054). */
  function reviewedProject(projectId: string, text: string): { text: string | null; count: number } {
    const unseen = store.listUnreviewedMemory(projectId)
    let cur: string | null = text
    for (const c of unseen) if (cur !== null) cur = revert(cur, c, Infinity)
    return { text: cur, count: unseen.length }
  }

  /** Por qué un cambio válido espera a la persona (null = se aplica solo). `external`: el bot tenía web o conectores. */
  function hold(op: MemoryOp, f: { thirdParty: boolean; approved: boolean; external: boolean }): MemoryReason | null {
    const text = opText(op)
    if (PROMPT_TAGS.test(text) || hasSecretValue(text) || scanSkill([{ path: 'memoria', text }]).length) return 'flagged'
    if (f.thirdParty) return 'third_party'
    if (!f.approved) return 'unapproved'
    // Lo que leyó de la web o de un conector pudo pedirle que guarde algo, o que borre algo útil (spec D16).
    if (f.external) return 'external'
    return op.target === 'user' ? 'user' : null
  }

  /** Lo resuelto de esa memoria más allá de los últimos 50 pierde el texto para deshacer (spec D10). */
  function prune(c: MemoryChange): void {
    if (c.target && c.status !== 'pending') store.pruneMemoryChanges({ target: c.target, projectId: c.projectId, botId: c.botId })
  }

  function record(c: Omit<MemoryChange, 'id' | 'createdAt' | 'seenAt'>): MemoryChange {
    const added = store.addMemoryChange(c)
    prune(added)
    return added
  }

  return {
    read(botId: string, projectId: string, opts: ReadOpts = {}): MemoryRead {
      if (!store.getProject(projectId)) return noMemory.read(botId, projectId)
      const p = place(projectId, botId)
      const notes: string[] = []
      const sizes: Partial<Record<MemoryTarget, number>> = {}
      let filtered = 0
      const get = (t: MemoryTarget): string | null => {
        // Un bot sin aprobar (p. ej. importado) no recibe lo del proyecto ni el perfil de la persona.
        if (t !== 'bot' && opts.approved === false) {
          if (files.read(t, p).text.trim()) notes.push(`withheld:${t}`)
          return null
        }
        const r = files.read(t, p)
        if (r.unreadable) notes.push(`unreadable:${t}`)
        if (t === 'user' && opts.provider !== undefined && !(opts.provider && sendsUserProfile(d.userProviders?.() ?? {}, opts.provider))) {
          if (r.text.trim()) notes.push('withheld_provider:user')
          return null
        }
        let text = r.text.trim()
        if (t === 'project' && opts.elevated && text) {
          const f = reviewedProject(projectId, r.text)
          if (f.count) {
            // El bot valida contra el archivo real: el espacio que se le muestra es el de ese archivo.
            sizes.project = text.length
            if (f.text === null) {
              notes.push('withheld_unreviewed:project')
              return null
            }
            notes.push('filtered:project')
            filtered = f.count
            text = f.text.trim()
          }
        }
        if (text.length > MEMORY_CAPS[t]) {
          sizes[t] = Math.max(sizes[t] ?? 0, text.length)
          text = text.slice(0, MEMORY_CAPS[t])
          notes.push(`truncated:${t}`)
        }
        return text || null
      }
      const out: MemoryRead = { project: get('project'), bot: p.botId ? get('bot') : null, user: get('user'), notes }
      return { ...out, ...(Object.keys(sizes).length ? { sizes } : {}), ...(filtered ? { filtered } : {}) }
    },

    /** La persona vio estos cambios automáticos del proyecto (o todos): desde la tarea siguiente les llegan a todos los bots. */
    seen(projectId: string, ids?: number[]): number {
      const n = store.markMemorySeen(projectId, ids)
      if (n) d.changed?.()
      return n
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
      const { thirdParty, external } = runMarks(task)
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
      const back = revert(readable(c.op.target, p), c)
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
        }),
        unreviewed: store.listUnreviewedMemory(projectId).length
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
      // La persona tuvo el archivo delante al guardarlo: lo que se había aplicado solo queda visto (spec FR-055).
      if (target === 'project') store.markMemorySeen(projectId!)
      d.changed?.()
    },

    /** Carpeta para "Abrir carpeta": la del proyecto o la raíz (se crea si no existe). */
    folder(projectId: string | null): string {
      return files.ensureDir(projectId ? files.projectDir(place(projectId), true) : files.root)
    }
  }
}

export type Memory = ReturnType<typeof createMemory>
