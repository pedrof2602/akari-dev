import { randomUUID } from 'node:crypto'
import { AUTONOMY_LEVELS, botSlug, botsFor, findMention, type Bot, type BotSnapshot } from '../shared/bots'
import type { Provider, Task } from '../shared/types'
import { elevatedBot, noMemory, type BotMemory } from './botMemory'
import { templateById, templateProcedures } from './botTemplates'
import type { Store } from './db'
import { TaskError } from './tasks'

// Bots: especialistas a los que se les asignan tareas. Spec: docs/specs/bots.md.

export interface BotsDeps {
  store: Store
  memory?: BotMemory
  /** Un bot se pausó (tope alcanzado): la app avisa. */
  paused?: (b: Bot) => void
  /** Después de un turno de un bot: la app puede guardar un aprendizaje propuesto. */
  learn?: (t: Task) => void
}

/** Un nombre que no choque con otro bot (el nombre es lo que se escribe después de `@`): agrega " (2)", " (3)"… */
export function freeBotName(store: Store, name: string): string {
  const taken = (n: string) => store.listBots().some((b) => botSlug(b.name) === botSlug(n))
  if (!taken(name)) return name
  for (let i = 2; ; i++) if (!taken(`${name} (${i})`)) return `${name} (${i})`
}

/** Codex no informa dólares: su tope es de ejecuciones desatendidas por mes. */
export const DEFAULT_CODEX_RUNS = 10
const thisMonth = () => new Date().toISOString().slice(0, 7)

export type BotInput = Omit<Bot, 'id' | 'routine' | 'pending' | 'createdAt' | 'updatedAt' | 'paused' | 'pausedReason' | 'approved' | 'origin'> & { id?: string; origin?: string }

export function createBots(d: BotsDeps) {
  const memory = d.memory ?? noMemory

  function must(id: string): Bot {
    const b = d.store.getBot(id)
    if (!b) throw new TaskError('bot_not_found')
    return b
  }

  function pause(b: Bot, reason: 'user' | 'budget'): void {
    d.store.saveBot({ ...b, paused: true, pausedReason: reason })
    if (reason === 'budget') d.paused?.({ ...b, paused: true, pausedReason: reason })
  }

  /** Codex y Google cargan los conectores globales y no se pueden apagar: un bot sin aprobar no corre con ellos. */
  function mustBeApprovedFor(b: Bot, provider: Provider): void {
    if (!b.approved && (provider === 'codex' || provider === 'google')) throw new TaskError('bot_unapproved_agent', b.name)
  }

  /** Gasto del mes contra el tope en dólares (solo proveedores que se facturan por uso). */
  function overSpend(b: Bot, provider: Provider): boolean {
    return (provider === 'openrouter' || provider === 'anthropic') && b.monthlyCapUsd != null && d.store.botMonthSpend(b.id, thisMonth()) >= b.monthlyCapUsd
  }

  return {
    list: () => d.store.listBots(),
    learn: d.learn,

    /** "Pausar todos": frena todos los bots y sus disparadores; reanudar solo suelta los que se pausaron a mano. */
    pauseAll(paused: boolean): void {
      for (const b of d.store.listBots()) {
        if (paused && !b.paused) d.store.saveBot({ ...b, paused: true, pausedReason: 'user' })
        if (!paused && b.paused && b.pausedReason === 'user') d.store.saveBot({ ...b, paused: false, pausedReason: null })
      }
    },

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

    remove(id: string): void {
      d.store.deleteBot(id)
      memory.forget?.(id)
    },

    /** Un clic: el bot de la plantilla, con sus procedimientos, listo para usar y editable. */
    fromTemplate(templateId: string, lang: 'es' | 'en', projectId: string | null): Bot {
      const t = templateById(templateId)
      if (!t) throw new TaskError('template_not_found')
      const x = t[lang]
      const bot = this.save({
        projectId, name: freeBotName(d.store, x.name), icon: t.icon, description: x.description, basePrompt: x.basePrompt, suggested: null,
        autonomy: t.autonomy, expert: t.expert, skills: [], connectors: [], monthlyCapUsd: null, codexRunsCap: null, origin: `template:${t.id}`
      })
      for (const p of templateProcedures(t, lang, randomUUID)) d.store.saveProcedure({ id: randomUUID(), botId: bot.id, ...p })
      d.store.addAudit({ botId: bot.id, action: 'create_template', source: `template:${t.id}`, detail: x.name })
      return bot
    },

    /** Lo que va a recibir el bot en una tarea de ese proyecto. Lanza si no existe, no es de ahí o está pausado. */
    snapshot(botId: string, projectId: string, ctx?: { provider: Provider; origin: 'manual' | 'trigger' }): BotSnapshot {
      const b = must(botId)
      if (b.projectId && b.projectId !== projectId) throw new TaskError('bot_not_in_project')
      if (b.paused) throw new TaskError('bot_paused', b.name, { reason: b.pausedReason })
      if (ctx) {
        mustBeApprovedFor(b, ctx.provider)
        if (overSpend(b, ctx.provider)) {
          pause(b, 'budget')
          throw new TaskError('bot_cap_reached', b.name)
        }
        if (ctx.provider === 'codex' && ctx.origin === 'trigger' && d.store.botTriggerRuns(b.id, thisMonth(), 'codex') >= (b.codexRunsCap ?? DEFAULT_CODEX_RUNS)) {
          pause(b, 'budget')
          throw new TaskError('bot_cap_reached', b.name)
        }
      }
      const m = memory.read(b.id, projectId, { approved: b.approved, elevated: elevatedBot(b, ctx?.provider), provider: ctx?.provider ?? null })
      return {
        botId: b.id, name: b.name, icon: b.icon, basePrompt: b.basePrompt, autonomy: b.autonomy, expert: b.expert,
        skills: b.skills, connectors: b.connectors, memory: m.bot, projectMemory: m.project, userMemory: m.user,
        ...(m.notes.length ? { memoryNotes: m.notes } : {}), ...(m.sizes ? { memorySizes: m.sizes } : {}), ...(m.filtered ? { memoryFiltered: m.filtered } : {})
      }
    },

    /** Antes de (re)lanzar una sesión: pausado o sobre el tope de gasto → no arranca. */
    check(botId: string, provider: Provider): void {
      const b = d.store.getBot(botId)
      if (!b) return
      if (b.paused) throw new TaskError('bot_paused', b.name, { reason: b.pausedReason })
      mustBeApprovedFor(b, provider)
      if (overSpend(b, provider)) {
        pause(b, 'budget')
        throw new TaskError('bot_cap_reached', b.name)
      }
    },

    /** Con lo gastado hasta ahora, ¿llegó al tope? Si sí, queda pausado y se avisa. */
    overCap(botId: string, provider: Provider): boolean {
      const b = d.store.getBot(botId)
      if (!b || b.paused || !overSpend(b, provider)) return false
      pause(b, 'budget')
      return true
    },

    /** Tope general de gasto por API alcanzado: el bot queda pausado (y se avisa) hasta que la persona lo reanude. */
    pauseForBudget(botId: string): void {
      const b = d.store.getBot(botId)
      if (b && !b.paused) pause(b, 'budget')
    },

    /** Pausar o reanudar a mano (la persona decide: no se reanuda solo al cambiar el mes). */
    setPaused(id: string, paused: boolean): Bot {
      const b = must(id)
      d.store.saveBot({ ...b, paused, pausedReason: paused ? 'user' : null })
      return must(id)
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
