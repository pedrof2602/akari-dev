import { botsFor } from '../shared/bots'
import { MEMORY_CAPS, type MemoryChange, type MemoryOp, type MemoryReason, type MemoryTarget, type MemoryView } from '../shared/memory'
import type { Store } from './db'
import { hasThirdPartyData } from './github'
import { applyOp, invertOp, opText, parseMemory, wholeLines } from './memory'
import type { MemoryFiles, MemoryPlace } from './memoryFiles'
import { scanSkill } from './skills'
import { TaskError } from './tasks'

// Memoria de los bots (spec: docs/specs/memoria.md): la del proyecto (compartida por sus bots), la de cada bot en cada
// proyecto y el perfil de la persona. Lo que devuelve `read` entra congelado en la foto del bot y va al agente
// delimitado como contexto. Los cambios los propone el bot con un bloque `<memoria>`; proyecto y bot se aplican solos
// (con registro y "Deshacer") salvo texto de terceros, bot sin aprobar o algo que marque el escáner; la persona, nunca.

/** Etiquetas con las que el prompt delimita datos e instrucciones: un texto que las trae podría cerrar el bloque de datos. */
const PROMPT_TAGS = /<\/?\s*(memoria\w*|perfil_de_la_persona|instrucciones_del_bot|aprendizaje|resultado_etapa)\b/i

export interface MemoryRead {
  bot: string | null
  project: string | null
  user: string | null
  /** Avisos para "Qué recibió": `truncated:project`, `unreadable:user`… */
  notes: string[]
}

export interface BotMemory {
  read(botId: string, projectId: string): MemoryRead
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

  const audit = (c: MemoryChange, action: 'memory_applied' | 'memory_undone', source: string) => {
    const op = c.op!
    store.addAudit({ botId: c.botId, action, source, detail: `${op.target}: ${(op.kind === 'add' ? op.text : op.oldText).slice(0, 80)}` })
  }

  /** Por qué un cambio válido espera a la persona (null = se aplica solo). */
  function hold(op: MemoryOp, thirdParty: boolean, approved: boolean): MemoryReason | null {
    const text = opText(op)
    if (PROMPT_TAGS.test(text) || scanSkill([{ path: 'memoria', text }]).length) return 'flagged'
    if (thirdParty) return 'third_party'
    if (!approved) return 'unapproved'
    return op.target === 'user' ? 'user' : null
  }

  return {
    read(botId: string, projectId: string): MemoryRead {
      if (!store.getProject(projectId)) return noMemory.read(botId, projectId)
      const p = place(projectId, botId)
      const notes: string[] = []
      const get = (t: MemoryTarget): string | null => {
        const r = files.read(t, p)
        if (r.unreadable) notes.push(`unreadable:${t}`)
        let text = r.text.trim()
        if (text.length > MEMORY_CAPS[t]) {
          text = text.slice(0, MEMORY_CAPS[t])
          notes.push(`truncated:${t}`)
        }
        return text || null
      }
      return { project: get('project'), bot: p.botId ? get('bot') : null, user: get('user'), notes }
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
        const k = JSON.stringify(c.op)
        const cur = prev.get(k)
        if (!cur || (cur.status === 'rejected' && c.status !== 'rejected')) prev.set(k, c)
      }
      const seen = new Set<string>()
      const thirdParty = task.issueNumber != null || (task.origin === 'trigger' && hasThirdPartyData(task.goal))
      const p = place(task.projectId, botId)
      const out: MemoryChange[] = []
      for (const op of ops) {
        const key = JSON.stringify(op)
        const old = prev.get(key)
        if (seen.has(key) || (old && old.status !== 'rejected')) continue
        seen.add(key)
        const base = { botId, taskId, projectId: task.projectId, target: op?.target ?? null, op, beforeText: null, afterText: null }
        if (!op) {
          out.push(store.addMemoryChange({ ...base, status: 'rejected', reason: 'invalid_target' }))
          continue
        }
        const before = files.read(op.target, p).text
        const r = applyOp(before, op, MEMORY_CAPS[op.target])
        if (!r.ok) {
          if (old?.reason !== r.reason) out.push(store.addMemoryChange({ ...base, status: 'rejected', reason: r.reason }))
          continue
        }
        const why = hold(op, thirdParty, bot.approved)
        if (why) {
          out.push(store.addMemoryChange({ ...base, status: 'pending', reason: why }))
          continue
        }
        // Todo es sincrónico en el proceso principal: leer, validar y escribir no se intercala con otra tarea.
        files.write(op.target, p, r.text)
        const c = store.addMemoryChange({ ...base, beforeText: before, afterText: r.text, status: 'applied', reason: null })
        audit(c, 'memory_applied', 'automático')
        out.push(c)
      }
      if (out.length) d.changed?.()
      return out
    },

    /** Aceptar un cambio pendiente (con el texto nuevo editado, si se quiere), validado contra el archivo actual. */
    accept(id: number, newText?: string): MemoryChange {
      const c = must(id)
      if (c.status !== 'pending' || !c.op || !c.projectId) throw new TaskError('memory_stale')
      const edited = newText?.trim()
      const op: MemoryOp = !edited ? c.op : c.op.kind === 'add' ? { ...c.op, text: edited } : c.op.kind === 'replace' ? { ...c.op, newText: edited } : c.op
      const p = place(c.projectId, c.botId)
      const before = files.read(op.target, p).text
      const r = applyOp(before, op, MEMORY_CAPS[op.target])
      if (!r.ok) {
        store.updateMemoryChange(id, { status: 'stale' })
        d.changed?.()
        throw new TaskError('memory_stale', r.reason)
      }
      files.write(op.target, p, r.text)
      store.updateMemoryChange(id, { status: 'accepted', op, beforeText: before, afterText: r.text })
      audit(must(id), 'memory_applied', 'persona')
      d.changed?.()
      return must(id)
    },

    dismiss(id: number): void {
      if (must(id).status === 'pending') store.updateMemoryChange(id, { status: 'dismissed' })
      d.changed?.()
    },

    /** Deshacer: si el archivo no cambió desde entonces vuelve al texto de antes; si cambió, se aplica la operación inversa. */
    undo(id: number): MemoryChange {
      const c = must(id)
      if ((c.status !== 'applied' && c.status !== 'accepted') || !c.op || !c.projectId) throw new TaskError('memory_stale')
      const p = place(c.projectId, c.botId)
      const cur = files.read(c.op.target, p).text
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
      return {
        project: files.read('project', p).text,
        user: files.read('user').text,
        bots: botsFor(store.listBots(), projectId).map((b) => ({ botId: b.id, name: b.name, text: files.read('bot', place(projectId, b.id)).text }))
      }
    },

    /** Edición a mano desde Ajustes (los mismos topes). */
    edit(target: MemoryTarget, projectId: string | null, botId: string | null, text: string): void {
      if (text.length > MEMORY_CAPS[target]) throw new TaskError('memory_full')
      if (target !== 'user' && !projectId) throw new TaskError('invalid_input')
      if (target === 'bot' && !botId) throw new TaskError('invalid_input')
      files.write(target, target === 'user' ? undefined : place(projectId!, botId), text)
      d.changed?.()
    },

    /** Carpeta para "Abrir carpeta": la del proyecto o la raíz (se crea si no existe). */
    folder(projectId: string | null): string {
      return files.ensureDir(projectId ? files.projectDir(place(projectId)) : files.root)
    }
  }
}

export type Memory = ReturnType<typeof createMemory>
