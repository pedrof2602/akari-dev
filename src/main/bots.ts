import { randomUUID } from 'node:crypto'
import { AUTONOMY_LEVELS, botSlug, botsFor, findMention, type Bot, type BotSnapshot } from '../shared/bots'
import { noMemory, type BotMemory } from './botMemory'
import type { Store } from './db'
import { TaskError } from './tasks'

// Bots: especialistas a los que se les asignan tareas. Spec: docs/specs/bots.md.

export interface BotsDeps {
  store: Store
  memory?: BotMemory
}

export type BotInput = Omit<Bot, 'id' | 'routine' | 'createdAt' | 'updatedAt' | 'paused' | 'pausedReason' | 'approved' | 'origin'> & { id?: string; origin?: string }

export function createBots(d: BotsDeps) {
  const memory = d.memory ?? noMemory

  function must(id: string): Bot {
    const b = d.store.getBot(id)
    if (!b) throw new TaskError('bot_not_found')
    return b
  }

  return {
    list: () => d.store.listBots(),

    save(input: BotInput): Bot {
      const name = input.name.trim()
      if (!name || !botSlug(name)) throw new TaskError('bot_name_invalid')
      if (!AUTONOMY_LEVELS.includes(input.autonomy)) throw new TaskError('invalid_input')
      if (input.projectId && !d.store.getProject(input.projectId)) throw new TaskError('project_not_found')
      // El nombre es lo que se escribe después de `@`: no puede repetirse entre bots que se ven en el mismo proyecto.
      const clash = d.store.listBots().some((b) => b.id !== input.id && botSlug(b.name) === botSlug(name) && (!b.projectId || !input.projectId || b.projectId === input.projectId))
      if (clash) throw new TaskError('bot_name_taken')
      const old = input.id ? d.store.getBot(input.id) : undefined
      const id = input.id ?? randomUUID()
      d.store.saveBot({
        ...input, id, name,
        paused: old?.paused ?? false, pausedReason: old?.pausedReason ?? null, approved: old?.approved ?? true, origin: old?.origin ?? input.origin ?? 'user'
      })
      return must(id)
    },

    remove: (id: string) => d.store.deleteBot(id),

    /** Lo que va a recibir el bot en una tarea de ese proyecto. Lanza si no existe, no es de ahí o está pausado. */
    snapshot(botId: string, projectId: string): BotSnapshot {
      const b = must(botId)
      if (b.projectId && b.projectId !== projectId) throw new TaskError('bot_not_in_project')
      if (b.paused) throw new TaskError('bot_paused', b.name, { reason: b.pausedReason })
      return {
        botId: b.id, name: b.name, icon: b.icon, basePrompt: b.basePrompt, autonomy: b.autonomy, expert: b.expert,
        skills: b.skills, connectors: b.connectors, memory: memory.read(b.id, projectId)
      }
    },

    /** Bot de la tarea: el elegido en el selector y/o el `@nombre` del texto (un bot por tarea). */
    resolve(goal: string, projectId: string, botId?: string): { botId: string | null; goal: string } {
      const visible = botsFor(d.store.listBots(), projectId)
      const m = findMention(goal, visible)
      if (m.kind === 'many') throw new TaskError('multiple_bots')
      if (m.kind === 'one') {
        if (botId && botId !== m.bot.id) throw new TaskError('multiple_bots')
        return { botId: m.bot.id, goal: m.text }
      }
      if (botId && !visible.some((b) => b.id === botId)) throw new TaskError('bot_not_found')
      return { botId: botId ?? null, goal }
    }
  }
}

export type Bots = ReturnType<typeof createBots>
