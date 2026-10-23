import { hasThirdPartyData } from './github'
import { scanSkill } from './skills'
import type { BotLearning } from '../shared/bots'
import type { Store } from './db'
import { TaskError } from './tasks'

// "Aprendizajes": después de una tarea el bot puede proponer un ajuste chico a su prompt base (texto viejo → nuevo).
// Lo propone el modelo (no es de fiar): solo toca el texto del prompt (los permisos son otros campos y no se pueden mover
// desde acá), nunca se aplica solo en Guiado/Estándar y en Experto se aplica con registro y "Deshacer".

const OLD_MAX = 2000
const NEW_MAX = 4000

/** Lee el ÚLTIMO bloque `<aprendizaje><viejo>…</viejo><nuevo>…</nuevo></aprendizaje>` de la última respuesta: uno citado de un issue viene antes. */
export function parseLearning(text: string): { oldText: string; newText: string } | null {
  const block = [...text.matchAll(/<aprendizaje>([\s\S]*?)<\/aprendizaje>/gi)].at(-1)?.[1]
  if (!block) return null
  const oldText = /<viejo>([\s\S]*?)<\/viejo>/i.exec(block)?.[1]?.trim() ?? ''
  const newText = /<nuevo>([\s\S]*?)<\/nuevo>/i.exec(block)?.[1]?.trim() ?? ''
  if (!newText || newText === oldText || oldText.length > OLD_MAX || newText.length > NEW_MAX) return null
  return { oldText, newText }
}

/** Aplica el parche: reemplaza `oldText` (debe estar exactamente una vez) o, si está vacío, agrega al final. */
export function applyPatch(prompt: string, oldText: string, newText: string): string | null {
  if (!oldText) return `${prompt.trimEnd()}\n${newText}`
  const i = prompt.indexOf(oldText)
  if (i < 0 || prompt.indexOf(oldText, i + 1) >= 0) return null
  return prompt.slice(0, i) + newText + prompt.slice(i + oldText.length)
}

export interface LearningDeps {
  store: Store
  /** Nivel de guía de la persona: solo en Experto se aplica solo. */
  guide: () => 'guided' | 'standard' | 'expert'
  changed?: () => void
}

export function createLearnings(d: LearningDeps) {
  const botOf = (id: string) => {
    const b = d.store.getBot(id)
    if (!b) throw new TaskError('bot_not_found')
    return b
  }
  const learning = (id: number): BotLearning => {
    const l = d.store.getLearning(id)
    if (!l) throw new TaskError('learning_not_found')
    return l
  }
  const apply = (l: BotLearning, status: 'accepted' | 'applied') => {
    const b = botOf(l.botId)
    const next = applyPatch(b.basePrompt, l.oldText, l.newText)
    if (next === null) throw new TaskError('learning_stale')
    d.store.saveBot({ ...b, basePrompt: next })
    d.store.updateLearning(l.id, { status })
    d.store.addAudit({ botId: b.id, action: 'learning_applied', source: status === 'applied' ? 'automático (Experto)' : 'persona', detail: `${l.oldText.slice(0, 80)} → ${l.newText.slice(0, 80)}` })
  }

  return {
    list: (f: { botId?: string; taskId?: string }) => d.store.listLearnings(f),

    /** Al terminar una tarea de un bot: si su última respuesta trae un aprendizaje válido, se guarda (y en Experto se aplica). */
    propose(botId: string, taskId: string, lastAssistantText: string): BotLearning | null {
      const p = parseLearning(lastAssistantText)
      const bot = d.store.getBot(botId)
      if (!p || !bot) return null
      // Tiene que poder aplicarse sobre el prompt actual; y no repetir lo que ya está pendiente.
      if (applyPatch(bot.basePrompt, p.oldText, p.newText) === null) return null
      if (d.store.listLearnings({ botId }).some((x) => x.status === 'pending' && x.oldText === p.oldText && x.newText === p.newText)) return null
      const l = d.store.addLearning({ botId, taskId, ...p, status: 'pending' })
      // Experto lo aplica solo, pero nunca si la tarea recibió texto de terceros (issue, PR) ni si el texto nuevo trae algo que el escáner marca (red, secretos, saltear reglas…).
      const task = d.store.getTask(taskId)
      const thirdParty = !!task && (task.issueNumber != null || (task.origin === 'trigger' && hasThirdPartyData(task.goal)))
      if (d.guide() === 'expert' && !thirdParty && !scanSkill([{ path: 'aprendizaje', text: p.newText }]).length) apply(l, 'applied')
      d.changed?.()
      return d.store.getLearning(l.id)!
    },

    /** Aceptar (con el texto nuevo editado, si se quiere). */
    accept(id: number, newText?: string): BotLearning {
      const l = learning(id)
      if (l.status !== 'pending') throw new TaskError('learning_stale')
      const edited = newText?.trim()
      if (edited && edited !== l.newText) d.store.updateLearning(id, { newText: edited })
      apply(learning(id), 'accepted')
      d.changed?.()
      return learning(id)
    },

    dismiss(id: number): void {
      if (learning(id).status === 'pending') d.store.updateLearning(id, { status: 'dismissed' })
      d.changed?.()
    },

    /** Deshacer un ajuste aplicado: el texto nuevo vuelve a ser el viejo (si el prompt no cambió en ese lugar). */
    undo(id: number): BotLearning {
      const l = learning(id)
      if (l.status !== 'applied' && l.status !== 'accepted') throw new TaskError('learning_stale')
      const b = botOf(l.botId)
      // Un ajuste que agregó al final se quita; uno que reemplazó, se revierte.
      const back = l.oldText ? applyPatch(b.basePrompt, l.newText, l.oldText) : applyPatch(b.basePrompt, `\n${l.newText}`, '')
      if (back === null) throw new TaskError('learning_stale')
      d.store.saveBot({ ...b, basePrompt: back })
      d.store.updateLearning(id, { status: 'undone' })
      d.store.addAudit({ botId: b.id, action: 'learning_undone', source: 'persona', detail: `${l.newText.slice(0, 80)} → ${l.oldText.slice(0, 80)}` })
      d.changed?.()
      return learning(id)
    }
  }
}

export type Learnings = ReturnType<typeof createLearnings>
