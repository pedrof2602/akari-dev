import { randomUUID } from 'node:crypto'
import { lastOccurrence } from '../shared/routines'
import type { MissedRun } from '../shared/bots'
import type { ProcedureRun, Routine, Task } from '../shared/types'
import type { Store } from './db'
import { issueData, prData, type PrSummary } from './github'
import type { Procedures } from './procedures'
import { TaskError } from './tasks'

// Rutinas: el disparador opcional de un bot (uno de sus procedimientos, que corre solo en un proyecto). Spec: docs/specs/bots.md §4.
// - Con la app cerrada no corre nada. Al abrirla (o al despertar la compu) lo que se perdió se pregunta: nunca se pone al día en silencio.
// - Claude y Google nunca corren solos: el disparador deja una tarea "preparada" (lo decide `procedures.start`).

/** Eslabones máximos de una cadena "después de" (corta los ciclos A → B → A). */
export const MAX_DEPTH = 5
export const TICK_MS = 60_000
export const POLL_MS = 5 * 60_000
/** Cuántos issues o PRs nuevos lanza un sondeo: uno (una rutina corre de a una vez); el resto espera al siguiente sondeo. */
export const MAX_PER_POLL = 1

/** ¿Cae el disparador entre `since` (excluido) y `now` (incluido)? `started`: cuándo se abrió la app. */
export function due(r: Pick<Routine, 'trigger' | 'lastRunAt'>, since: number, now: number, started: number): boolean {
  const g = r.trigger
  if (g.kind === 'every') return now >= Math.max(r.lastRunAt ?? 0, started) + g.hours * 3_600_000
  if (g.kind !== 'at') return false
  const [h, m] = g.at.split(':').map(Number) as [number, number]
  // Hoy y ayer: un intervalo que cruza la medianoche puede contener la hora de ayer.
  return [0, 1].some((back) => {
    const d = new Date(now)
    d.setDate(d.getDate() - back)
    d.setHours(h, m, 0, 0)
    return g.days.includes(d.getDay()) && d.getTime() > since && d.getTime() <= now
  })
}

/** El cliente de GitHub que usa el sondeo (`gh`). */
export interface RoutineGh {
  issues(cwd: string): Promise<{ number: number; title: string; url: string; labels: string[] }[]>
  issueBody(cwd: string, n: number): Promise<{ title: string; body: string; url: string }>
  prs(cwd: string): Promise<PrSummary[]>
  prBody(cwd: string, n: number): Promise<{ title: string; body: string; url: string; branch: string }>
}

interface PollState {
  baselined: boolean
  seen: number[]
  heads: Record<string, string>
}

export interface RoutinesDeps {
  store: Store
  procedures: Procedures
  now?: () => number
  gh?: RoutineGh
  /** Se intentó correr una rutina: `error` es el código si no pudo arrancar, null si arrancó. */
  ran?: (r: Routine, error: string | null) => void
  /** Cambió la lista de ejecuciones perdidas que esperan una respuesta. */
  missedChanged?: (list: MissedRun[]) => void
}

export function createRoutines(d: RoutinesDeps) {
  const now = d.now ?? Date.now
  const started = now()
  let last = started
  let lastPoll = 0
  // La tarea (y con ella `routineActive`) recién existe al terminar `start`: esto cubre dos disparos a la vez.
  const starting = new Set<string>()
  const missed = new Map<string, MissedRun>()

  const botOf = (r: Routine) => (r.botId ? d.store.getBot(r.botId) : undefined)

  async function fire(r: Routine, previous: string | undefined, depth: number, opts: { data?: string; manual?: boolean } = {}): Promise<boolean> {
    // Un bot pausado no arranca nada; si la persona lo pide a mano, el error le llega.
    if (!opts.manual && botOf(r)?.paused) return false
    if (starting.has(r.id) || d.store.routineActive(r.id)) return false
    starting.add(r.id)
    const at = now()
    try {
      await d.procedures.start({ procedureId: r.procedureId, projectId: r.projectId, goal: opts.data ? `${r.goal}\n\n${opts.data}` : r.goal, previous, routineId: r.id, depth })
      d.store.markRoutineRun(r.id, at, null)
      d.ran?.(r, null)
      return true
    } catch (e) {
      const code = e instanceof TaskError ? e.code : 'unexpected'
      d.store.markRoutineRun(r.id, at, code)
      d.ran?.(r, code)
      if (opts.manual) throw e
      return false
    } finally {
      starting.delete(r.id)
    }
  }

  const publishMissed = () => d.missedChanged?.([...missed.values()])

  /** Ejecuciones programadas que cayeron entre `from` y `to` sin que la app estuviera mirando: una por rutina. */
  function detectMissed(from: number, to: number): void {
    for (const r of d.store.listRoutines()) {
      if (!r.enabled || missed.has(r.id) || botOf(r)?.paused || d.store.routineActive(r.id)) continue
      // Cada N horas se cuenta desde la última corrida: sin corridas no hay nada atrasado.
      if (r.trigger.kind === 'every' && r.lastRunAt == null) continue
      const at = lastOccurrence(r.trigger, Math.max(from, r.lastRunAt ?? 0), to, r.lastRunAt ?? undefined)
      if (at != null) missed.set(r.id, { routineId: r.id, botId: r.botId ?? '', botName: botOf(r)?.name ?? '', at })
    }
    publishMissed()
  }

  // Al abrir la app: lo que cayó desde el último latido se pregunta.
  const heartbeat = Number(d.store.getKv('lastTickAt'))
  if (Number.isFinite(heartbeat) && heartbeat > 0) detectMissed(heartbeat, started)

  async function pollOne(r: Routine, cwd: string): Promise<void> {
    const g = r.trigger
    if (g.kind !== 'github' || !d.gh) return
    if (starting.has(r.id) || d.store.routineActive(r.id)) return
    const st = d.store.routineState<PollState>(r.id) ?? { baselined: false, seen: [], heads: {} }
    let fresh: number[] = []
    let current: number[]
    let heads: Record<string, string> = {}
    if (g.event === 'issue_label') {
      const all = (await d.gh.issues(cwd)).filter((i) => !!g.label && i.labels.includes(g.label))
      current = all.map((i) => i.number)
      fresh = st.baselined ? current.filter((n) => !st.seen.includes(n)) : []
    } else {
      const prs = await d.gh.prs(cwd)
      current = prs.map((p) => p.number)
      heads = Object.fromEntries(prs.map((p) => [String(p.number), p.head]))
      if (st.baselined) fresh = g.event === 'pr_opened' ? current.filter((n) => !st.seen.includes(n)) : prs.filter((p) => st.heads[String(p.number)] !== undefined && st.heads[String(p.number)] !== p.head).map((p) => p.number)
    }
    const now1 = fresh.slice(0, MAX_PER_POLL)
    const deferred = new Set(fresh.slice(MAX_PER_POLL))
    // Lo que no se lanza ahora sigue sin verse, para el próximo sondeo.
    const next: PollState = {
      baselined: true,
      seen: current.filter((n) => !deferred.has(n)),
      heads: Object.fromEntries(Object.entries(heads).map(([n, h]) => [n, deferred.has(Number(n)) ? (st.heads[n] ?? h) : h]))
    }
    // El cuerpo se pide antes de guardar la foto: si `gh` falla acá, el issue o PR se reintenta en el próximo sondeo.
    const data: string[] = []
    for (const n of now1) data.push(g.event === 'issue_label' ? issueData({ number: n, ...(await d.gh.issueBody(cwd, n)) }) : prData({ number: n, ...(await d.gh.prBody(cwd, n)) }))
    d.store.setRoutineState(r.id, next)
    for (const x of data) await fire(r, undefined, 0, { data: x })
    if (r.lastError === 'gh_failed') d.store.setRoutineError(r.id, null)
  }

  async function poll(): Promise<void> {
    for (const r of d.store.listRoutines()) {
      if (!r.enabled || r.trigger.kind !== 'github' || botOf(r)?.paused) continue
      const project = d.store.getProject(r.projectId)
      if (!project) continue
      try {
        await pollOne(r, project.path)
      } catch {
        // `gh` sin sesión o sin red: se anota y se reintenta en el próximo sondeo.
        d.store.setRoutineError(r.id, 'gh_failed')
        d.ran?.(r, 'gh_failed')
      }
    }
  }

  return {
    list: () => d.store.listRoutines(),

    save(input: Omit<Routine, 'id' | 'lastRunAt' | 'lastError' | 'botId'> & { id?: string; botId?: string | null }): Routine {
      if (!d.store.getProject(input.projectId)) throw new TaskError('project_not_found')
      const id = input.id ?? randomUUID()
      // Editar el disparador no desvincula la rutina de su bot.
      d.store.saveRoutine({ ...input, id, botId: input.botId ?? d.store.listRoutines().find((x) => x.id === id)?.botId ?? null })
      return d.store.listRoutines().find((x) => x.id === id)!
    },

    /** El disparador de un bot (a lo sumo uno); `null` lo quita. */
    setBotTrigger(botId: string, t: { projectId: string; procedureId: string; goal: string; trigger: Routine['trigger']; enabled: boolean } | null): Routine | null {
      const bot = d.store.getBot(botId)
      if (!bot) throw new TaskError('bot_not_found')
      const old = d.store.listRoutines().find((x) => x.botId === botId)
      if (!t) {
        if (old) d.store.deleteRoutine(old.id)
        return null
      }
      if (d.store.getProcedure(t.procedureId)?.botId !== botId) throw new TaskError('procedure_not_found')
      if (t.trigger.kind === 'github' && t.trigger.event === 'issue_label' && !t.trigger.label) throw new TaskError('invalid_input')
      if (bot.projectId && bot.projectId !== t.projectId) throw new TaskError('bot_not_in_project')
      // Un disparador nuevo arranca de cero: el sondeo de GitHub vuelve a tomar la foto de lo que ya existe.
      const saved = this.save({ ...t, id: old?.id, botId })
      d.store.db.prepare('UPDATE routines SET state_json = NULL WHERE id = ?').run(saved.id)
      return saved
    },

    remove: (id: string) => d.store.deleteRoutine(id),

    /** Se borró un procedimiento: sus rutinas quedarían invisibles en la interfaz y fallando en cada disparo. */
    forgetProcedure(procedureId: string): void {
      if (d.store.getProcedure(procedureId)) return
      for (const r of d.store.listRoutines()) if (r.procedureId === procedureId) d.store.deleteRoutine(r.id)
    },

    /** Cada 60 s: arranca las rutinas de horario o intervalo cuyo momento cayó, y cada 5 min sondea GitHub. */
    async tick(): Promise<void> {
      const t = now()
      const gap = t - last
      const since = last
      last = t
      d.store.setKv('lastTickAt', String(t))
      // Si la compu durmió, lo que cayó mientras tanto no se recupera solo: se pregunta.
      if (gap > 2 * TICK_MS) detectMissed(since, t)
      const from = gap > 2 * TICK_MS ? t : since
      for (const r of d.store.listRoutines()) {
        if (r.enabled && !missed.has(r.id) && due(r, from, t, started)) await fire(r, undefined, 0)
      }
      if (d.gh && t - lastPoll >= POLL_MS) {
        lastPoll = t
        await poll()
      }
    },

    missed: () => [...missed.values()],

    /** "¿Correr ahora o saltear?": la respuesta de la persona. Saltear cuenta como corrida para no volver a preguntar. */
    async resolveMissed(routineId: string, action: 'run' | 'skip'): Promise<void> {
      const m = missed.get(routineId)
      const r = d.store.listRoutines().find((x) => x.id === routineId)
      if (!m || !r) return
      missed.delete(routineId)
      publishMissed()
      if (action === 'skip') return d.store.markRoutineRun(routineId, now(), 'skipped')
      await fire(r, undefined, 0, { manual: true })
    },

    /** Un procedimiento terminó: arranca las rutinas "después de" él en el mismo proyecto. */
    async onProcedureDone(run: ProcedureRun, task: Task): Promise<void> {
      if (run.status !== 'done') return
      const depth = (d.store.getProcedureRunRow(run.id)?.depth ?? 0) + 1
      if (depth > MAX_DEPTH) return
      for (const r of d.store.listRoutines()) {
        if (r.enabled && r.projectId === task.projectId && r.trigger.kind === 'after' && r.trigger.procedureId === run.procedureId) {
          await fire(r, run.results.at(-1), depth)
        }
      }
    }
  }
}

export type Routines = ReturnType<typeof createRoutines>
