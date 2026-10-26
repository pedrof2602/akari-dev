import { randomUUID } from 'node:crypto'
import { existsSync, rmSync, statSync } from 'node:fs'
import { basename, join, relative, resolve, sep } from 'node:path'
import { wrapBotPrompt, type BotSnapshot } from '../shared/bots'
import type { ChatEntry, FileChange, ModelChoice, Project, Provider, ReviewData, Task, TaskStatus } from '../shared/types'
import type { Settings } from '../shared/settings'
import { ATTENTION_STATUSES, FINAL_STATUSES } from '../shared/types'
import type { AgentCallbacks, AgentSession, AgentSignal, PermissionDecision } from './agents/types'
import { stripAnsi } from './agents/ringBuffer'
import type { Store } from './db'
import { KeyedLock } from './exec'
import { imagesNote } from './attachments'
import {
  addWorktree, aheadCount, changedFiles, commitAll, currentBranch, deleteBranch, dirtyFiles, git, hasCommits, isRepo,
  remoteUrl, removeWorktree, revParse, slugify, uniqueSlug
} from './git'
import { commandsHash, loadProjectCommands, runCommands, type ProjectCommands } from './projectConfig'
import { processesInDir } from './procTree'
import { collectDiffs, diffForSummary, diffStats } from './review'
import { applyCopy, createCopy } from './copyFolder'

// Spec: tareas-y-worktrees.md, estado-del-agente.md, revision-y-git.md, procesos-y-terminales.md.

export interface TaskEvents {
  task(t: Task): void
  entry(taskId: string, e: ChatEntry): void
  data(taskId: string, chunk: string): void
  changes(taskId: string, files: FileChange[]): void
  attention(t: Task): void
  stale(taskId: string, stale: boolean): void
}

export interface Launcher {
  /** Arranca el agente del modo. `resumeId` reanuda; `prompt` puede ir vacío al reanudar. */
  launch(task: Task, prompt: string, resumeId: string | null, cb: AgentCallbacks, opts: { sandbox: 'read-only' | 'workspace-write'; images?: string[] }): Promise<AgentSession>
  /** Entorno para comandos de preparación (sin keys de ningún modo). */
  scriptEnv(extra: Record<string, string>): Promise<Record<string, string>>
}

export interface Summarizer {
  summarize(task: Task, diff: string): Promise<{ bullets: string[]; costUsd: number } | null>
}

export interface GhClient {
  authOk(): Promise<boolean>
  createPr(cwd: string, base: string, head: string, title: string, body: string): Promise<{ ok: boolean; url?: string; error?: string }>
}

export interface TaskManagerDeps {
  store: Store
  worktreeRoot: string
  overridesDir: string
  launcher: Launcher
  events: TaskEvents
  summarizer: Summarizer
  gh: GhClient
  settings: () => Pick<Settings, 'mergeStrategy' | 'inactivityMinutes' | 'onNoQuota' | 'fallbackModel'>
  /** Idioma de los textos que la app agrega a los mensajes (por ejemplo, la lista de imágenes). */
  lang?: () => 'es' | 'en'
  /** Tope mensual de gasto por API: lanza `budget_exceeded` si no se puede gastar más. */
  budget?: { check(t: Pick<Task, 'provider'>): Promise<void> }
  /** Bots: la foto de lo que recibe el bot de una tarea (lanza si no existe, no es de ese proyecto o está pausado). */
  bots?: {
    /** Después de un turno de un bot: puede proponer un ajuste a su prompt base. */
    learn?(t: Task): void
    snapshot(botId: string, projectId: string, ctx?: { provider: Provider; origin: 'manual' | 'trigger' }): BotSnapshot
    /** Lanza si el bot está pausado o ya llegó a su tope de gasto con este proveedor. */
    check(botId: string, provider: Provider): void
    /** ¿Llegó al tope con lo gastado hasta ahora? Si sí, el bot queda pausado y se avisa. */
    overCap(botId: string, provider: Provider): boolean
    /** Tope general de gasto alcanzado antes de crear la tarea de un disparador: el bot queda pausado y se avisa. */
    pauseForBudget(botId: string): void
  }
}

export class TaskError extends Error {
  constructor(
    readonly code: string,
    readonly detail?: string,
    readonly data?: unknown
  ) {
    super(detail ? `${code}: ${detail}` : code)
  }
}

export interface CreateTaskInput {
  id?: string
  projectId: string
  goal: string
  model: ModelChoice
  baseRef?: string
  procedureId?: string | null
  procedureStep?: number | null
  issue?: { number: number; url: string; title: string } | null
  /** Para procedimientos: Codex con permiso de escritura. */
  sandbox?: 'read-only' | 'workspace-write'
  /** Primer mensaje al agente si no es el objetivo (procedimientos: el texto del primer paso). */
  firstPrompt?: string
  /** Imágenes adjuntas al primer mensaje (ya en la carpeta de la tarea). */
  images?: string[]
  procedureRunId?: string
  /** Etapa de un flujo: trabaja en la rama y el worktree de esta tarea (la del flujo), sin crear otros. */
  shareWith?: string
  /** Flujo al que pertenece. Con `flowStage` null es la tarea del flujo: prepara el worktree y no lanza agente. */
  flowRunId?: string
  flowStage?: number | null
  /** Bot al que se asigna la tarea; `origin: 'trigger'` si la arrancó su disparador. */
  botId?: string | null
  origin?: 'manual' | 'trigger'
  /** "Probar ahora": el bot corre esta tarea en solo lectura, sea cual sea su nivel. */
  readOnly?: boolean
  /** La deja lista sin lanzar ningún proceso: un disparador nunca arranca Claude ni Google por su cuenta. */
  prepared?: boolean
}

export type AcceptResult =
  | { ok: true; task: Task; orphans: { pid: number; cmd: string }[]; skipped?: string[] }
  | { ok: false; reason: 'branch_mismatch'; current: string | null; base: string }
  | { ok: false; reason: 'dirty_overlap'; files: string[] }
  | { ok: false; reason: 'conflict'; files: string[] }
  | { ok: false; reason: 'commit_failed'; output: string }
  | { ok: false; reason: 'push_failed'; output: string; command: string }
  | { ok: false; reason: 'pr_failed'; output: string; command: string }
  | { ok: false; reason: 'no_github' }
  | { ok: false; reason: 'copy_conflict'; files: string[] }

const ACTIVE: TaskStatus[] = ['preparing', 'working', 'needs_approval', 'integrating']

/** La tarea de un flujo (dueña de la rama, el worktree y la revisión), no la de una de sus etapas. */
export const isFlowTask = (t: Pick<Task, 'flowRunId' | 'flowStage'>) => !!t.flowRunId && t.flowStage == null
const isStageTask = (t: Pick<Task, 'flowRunId' | 'flowStage'>) => !!t.flowRunId && t.flowStage != null

export function titleFromGoal(goal: string): string {
  const first = goal.trim().split('\n')[0] ?? ''
  return first.length > 80 ? first.slice(0, 77).trimEnd() + '…' : first || goal.slice(0, 80)
}

export class TaskManager {
  private sessions = new Map<string, AgentSession>()
  private firstPrompts = new Map<string, string>()
  private firstImages = new Map<string, string[]>()
  /** Generación de la sesión de cada tarea: lo que llegue de una sesión anterior (por ejemplo su "exit" tardío) se ignora. */
  private gens = new Map<string, number>()
  /** Sesiones que están arrancando: todavía no están en `sessions`, pero no son huérfanas ni se arrancan dos veces. */
  private starting = new Set<string>()
  private stopping = new Set<string>()
  private watchers = new Map<string, NodeJS.Timeout>()
  private staleSet = new Set<string>()
  private lock = new KeyedLock()
  private transcriptBuf = new Map<string, string>()
  private sandboxes = new Map<string, 'read-only' | 'workspace-write'>()
  private ticker: NodeJS.Timeout | null = null
  /** Avisa cuando un turno termina (lo usa el ejecutor de procedimientos). */
  onTurnDone: ((t: Task) => void) | null = null
  /** La tarea de un flujo terminó de preparar su worktree: arranca la primera etapa. */
  onFlowReady: ((t: Task) => void) | null = null
  /** Cada vez que una tarea suma gasto (el tope de un flujo lo mira). */
  onCost: ((t: Task) => void) | null = null

  constructor(private readonly d: TaskManagerDeps) {}

  // ---------- Proyectos ----------

  async inspectFolder(path: string): Promise<{ repo: boolean; commits: boolean }> {
    const repo = await isRepo(path)
    return { repo, commits: repo && (await hasCommits(path)) }
  }

  async addProject(path: string): Promise<Project> {
    const abs = resolve(path)
    const existing = this.d.store.listProjects().find((p) => p.path === abs)
    if (existing) return existing
    const info = await this.inspectFolder(abs)
    if (!info.repo) throw new TaskError('not_repo')
    const top = (await git(abs, ['rev-parse', '--show-toplevel'])).stdout.trim() || abs
    const p: Project = { id: randomUUID(), path: top, name: basename(top), defaultBranch: await currentBranch(top), kind: 'git', createdAt: Date.now() }
    if (this.d.store.listProjects().some((x) => x.path === top)) return this.d.store.listProjects().find((x) => x.path === top)!
    this.d.store.insertProject(p)
    return p
  }

  /** Carpeta sin git: solo la usan bots, que trabajan sobre una copia. Si ya es un repo, se agrega como siempre. */
  async addFolder(path: string): Promise<Project> {
    const abs = resolve(path)
    if (!existsSync(abs) || !statSync(abs).isDirectory()) throw new TaskError('folder_missing', abs)
    if ((await this.inspectFolder(abs)).repo) return this.addProject(abs)
    const existing = this.d.store.listProjects().find((p) => p.path === abs)
    if (existing) return existing
    const p: Project = { id: randomUUID(), path: abs, name: basename(abs), defaultBranch: null, kind: 'folder', createdAt: Date.now() }
    this.d.store.insertProject(p)
    return p
  }

  projectCommands(projectId: string): ProjectCommands {
    const p = this.mustProject(projectId)
    if (p.kind === 'folder') return { setup: [], teardown: [], run: [] }
    return loadProjectCommands(p.path, join(this.d.overridesDir, `${p.id}.json`))
  }

  // ---------- Crear ----------

  /** Creación idempotente por id de cliente (dos clics en "Empezar" no crean dos tareas). */
  async create(input: CreateTaskInput): Promise<Task> {
    const id = input.id ?? randomUUID()
    const existing = this.d.store.getTask(id)
    if (existing) return existing
    const project = this.mustProject(input.projectId)
    if (!existsSync(project.path)) throw new TaskError('project_missing', project.path)
    const folder = project.kind === 'folder'
    // Un flujo necesita git: cada etapa deja su commit en la rama compartida.
    if (folder && input.flowRunId) throw new TaskError('flow_needs_git')
    if (folder) {
      // Sin git no hay worktree ni integración: solo un bot puede trabajar acá, sobre una copia.
      if (!input.botId) throw new TaskError('not_git_bot_only')
    } else {
      if (!(await isRepo(project.path))) throw new TaskError('not_repo')
      if (!(await hasCommits(project.path))) throw new TaskError('no_commits')
    }
    if (input.sandbox) this.sandboxes.set(id, input.sandbox)
    // Antes de crear la copia: un bot pausado o inexistente no deja nada a medias.
    let botSnapshot: BotSnapshot | null = null
    if (input.botId) {
      if (!this.d.bots) throw new TaskError('bot_not_found')
      botSnapshot = this.d.bots.snapshot(input.botId, project.id, { provider: input.model.provider, origin: input.origin ?? 'manual' })
      if (input.readOnly) botSnapshot = { ...botSnapshot, autonomy: 'read' }
      // El tope general también antes de crear la copia: un disparador desatendido no deja una tarea fallida; pausa al bot.
      if (input.model.provider === 'openrouter' || input.model.provider === 'anthropic') {
        await this.d.budget?.check({ provider: input.model.provider }).catch((e: unknown) => {
          if (input.origin === 'trigger' && e instanceof TaskError && e.code === 'budget_exceeded') this.d.bots?.pauseForBudget(input.botId!)
          throw e
        })
      }
    }

    let fresh = true
    const task = await this.lock.run(project.path, async () => {
      const again = this.d.store.getTask(id)
      if (again) {
        fresh = false
        return again
      }
      const root = join(this.d.worktreeRoot, project.id)
      let baseRef = 'copia'
      let baseCommit: string
      let branch = 'copia'
      let worktreePath: string
      let warning: string | null = null
      const shared = input.shareWith ? this.mustTask(input.shareWith) : null
      if (shared) {
        // Etapa de un flujo: misma rama y misma copia; su base es lo que había al empezar la etapa.
        if (!existsSync(shared.worktreePath)) throw new TaskError('worktree_missing')
        baseRef = shared.baseRef
        branch = shared.branch
        worktreePath = shared.worktreePath
        baseCommit = await revParse(worktreePath, 'HEAD')
      } else if (folder) {
        let n = 1
        const base = slugify(input.goal)
        while (existsSync(join(root, n === 1 ? base : `${base}-${n}`))) n++
        worktreePath = join(root, n === 1 ? base : `${base}-${n}`)
        baseCommit = await createCopy(project.path, worktreePath)
      } else {
        baseRef = input.baseRef || (await currentBranch(project.path)) || 'HEAD'
        baseCommit = await revParse(project.path, baseRef)
        const slug = await uniqueSlug(project.path, slugify(input.goal), root)
        branch = `tarea/${slug}`
        worktreePath = join(root, slug)
        warning = (
          await addWorktree(project.path, branch, worktreePath, baseCommit).catch((e: Error) => {
            throw new TaskError(/No space left/i.test(e.message) ? 'disk_full' : 'worktree_failed', e.message)
          })
        ).warning
      }
      const now = Date.now()
      const t: Task = {
        id, projectId: project.id, title: titleFromGoal(input.issue ? `#${input.issue.number} ${input.issue.title}` : input.goal),
        goal: input.goal, provider: input.model.provider, model: input.model.model, effort: input.model.effort, status: 'preparing', branch, worktreePath, baseRef, baseCommit,
        sessionId: randomUUID(), agentSessionId: null, agentVersion: null, procedureId: input.procedureId ?? null,
        procedureStep: input.procedureStep ?? null, issueNumber: input.issue?.number ?? null, issueUrl: input.issue?.url ?? null,
        summary: null, prUrl: null, mergeCommit: null, error: warning ? { code: 'worktree_warning', detail: warning } : null,
        pendingApproval: null, approximate: false, costUsd: 0, botId: input.botId ?? null, botSnapshot, origin: input.origin ?? 'manual', workdirKind: folder ? 'copy' : 'worktree', flowRunId: input.flowRunId ?? null, flowStage: input.flowStage ?? null, createdAt: now, updatedAt: now
      }
      try {
        this.d.store.insertTask(t)
      } catch (e) {
        // Transacción (FR-004): sin registro no queda worktree ni rama.
        if (shared) {
          /* la copia es del flujo: queda */
        } else if (folder) rmSync(worktreePath, { recursive: true, force: true })
        else {
          await removeWorktree(project.path, worktreePath).catch(() => undefined)
          await deleteBranch(project.path, branch, true)
        }
        throw new TaskError('db_failed', (e as Error).message)
      }
      return t
    })
    if (fresh) {
      if (input.procedureRunId) this.d.store.setProcedureRun(task.id, input.procedureRunId)
      const first = this.withImages(task, input.firstPrompt ?? task.goal, input.images ?? [])
      if (first.text !== task.goal) this.firstPrompts.set(task.id, first.text)
      if (first.images.length) this.firstImages.set(task.id, first.images)
      // Guardado: si falla antes de hablar, reanudar vuelve a mandar este mensaje (no solo el objetivo).
      this.d.store.setFirstPrompt(task.id, first.text)
      this.emit(task)
      if (input.prepared) {
        this.update(task.id, { status: 'prepared' })
      } else void this.prepareAndStart(task.id, !!input.shareWith)
    }
    return task
  }

  private async prepareAndStart(taskId: string, skipSetup = false): Promise<void> {
    const t = this.mustTask(taskId)
    const project = this.mustProject(t.projectId)
    // La preparación del worktree la hizo la tarea del flujo.
    if (t.flowStage != null) skipSetup = true
    // Una carpeta sin git no tiene comandos de preparación: lo que trae es de terceros hasta que se apruebe.
    if (!skipSetup && project.kind !== 'folder') {
      const cmds = this.projectCommands(project.id)
      const setup = [...(existsSync(join(t.worktreePath, '.gitmodules')) ? ['git submodule update --init --recursive'] : []), ...cmds.setup]
      if (cmds.setup.length && this.d.store.getSetupHash(project.id) !== commandsHash(cmds)) {
        this.update(taskId, { status: 'prep_failed', error: { code: 'setup_approval', detail: cmds.setup.join('\n') } })
        return
      }
      if (setup.length) {
        const env = await this.d.launcher.scriptEnv({ AKARI_REPO: project.path, AKARI_WORKTREE: t.worktreePath, AKARI_TASK: t.title })
        const r = await runCommands(setup, t.worktreePath, env, 10 * 60_000)
        this.d.store.appendTranscript(taskId, `\n[preparación]\n${r.output}\n`)
        if (!r.ok) {
          this.update(taskId, { status: 'prep_failed', error: { code: 'setup_failed', detail: `${r.failedCommand}\n\n${r.output.slice(-6000)}` } })
          return
        }
      }
    }
    if (isFlowTask(t)) {
      this.update(taskId, { status: 'working', error: null })
      this.onFlowReady?.(this.mustTask(taskId))
      return
    }
    await this.startAgent(taskId, this.firstPrompts.get(taskId) ?? t.goal, null, this.firstImages.get(taskId))
  }

  /**
   * Paso de un procedimiento: mismo modelo y sesión viva → otro mensaje en la misma conversación; si no, sesión nueva con
   * el texto del paso (que ya trae el objetivo, el resultado anterior y el diff).
   */
  async runStep(taskId: string, m: ModelChoice, prompt: string): Promise<void> {
    const t = this.mustTask(taskId)
    if (m.provider === 'codex') this.sandboxes.set(taskId, 'workspace-write')
    const same = t.provider === m.provider && t.model === m.model && t.effort === m.effort
    const s = this.sessions.get(taskId)
    if (same && s) {
      await this.checkBudget(t)
      this.update(taskId, { status: 'working', pendingApproval: null, error: null })
      s.send(prompt)
      return
    }
    await this.stop(taskId)
    this.d.store.updateTask(taskId, { provider: m.provider, model: m.model, effort: m.effort, sessionId: randomUUID(), agentSessionId: null })
    await this.startAgent(taskId, prompt, null)
  }

  /** "Empezar" en una tarea preparada por un disparador: recién ahora se lanza el agente, con tu mirada encima. */
  async startPrepared(taskId: string): Promise<void> {
    const t = this.mustTask(taskId)
    if (t.status !== 'prepared') throw new TaskError('not_prepared')
    this.firstPrompts.set(taskId, this.d.store.getFirstPrompt(taskId) ?? t.goal)
    this.update(taskId, { status: 'preparing', error: null })
    await this.prepareAndStart(taskId)
  }

  async approveSetup(taskId: string): Promise<void> {
    const t = this.mustTask(taskId)
    this.d.store.setSetupHash(t.projectId, commandsHash(this.projectCommands(t.projectId)))
    this.update(taskId, { status: 'preparing', error: null })
    await this.prepareAndStart(taskId)
  }

  async retrySetup(taskId: string): Promise<void> {
    this.update(taskId, { status: 'preparing', error: null })
    await this.prepareAndStart(taskId)
  }

  async startAnyway(taskId: string): Promise<void> {
    this.update(taskId, { status: 'preparing', error: null })
    await this.prepareAndStart(taskId, true)
  }

  // ---------- Sesión del agente ----------

  private async startAgent(taskId: string, prompt: string, resumeId: string | null, images?: string[]): Promise<void> {
    const t = this.mustTask(taskId)
    if (this.sessions.has(taskId) || this.starting.has(taskId)) return
    // La tarea de un flujo no tiene agente propio: trabajan las de sus etapas.
    if (isFlowTask(t)) throw new TaskError('flow_task')
    this.starting.add(taskId)
    // Reanudar sin mensaje deja al agente esperando: no está "Trabajando".
    this.update(taskId, { status: prompt ? 'working' : 'waiting', error: null, pendingApproval: null })
    const gen = (this.gens.get(taskId) ?? 0) + 1
    this.gens.set(taskId, gen)
    this.stopping.delete(taskId)
    try {
      await this.checkBudget(t)
      // Una sesión nueva de un bot arranca con sus instrucciones base; al reanudar ya están en el historial.
      const first = t.botSnapshot && !resumeId && prompt ? wrapBotPrompt(t.botSnapshot, prompt) : prompt
      const session = await this.d.launcher.launch(t, first, resumeId, this.callbacks(taskId, gen), { sandbox: this.sandboxFor(taskId), images })
      this.sessions.set(taskId, session)
      // El primer mensaje se guarda hasta que el agente arranca de verdad (por ejemplo, si lo frenó el tope).
      this.firstPrompts.delete(taskId)
      this.firstImages.delete(taskId)
      this.watchChanges(taskId)
    } catch (e) {
      const err = e instanceof TaskError ? { code: e.code, detail: e.detail } : { code: 'spawn', detail: (e as Error).message }
      this.update(taskId, { status: 'failed', error: err })
    } finally {
      this.starting.delete(taskId)
    }
  }

  sandboxFor(taskId: string): 'read-only' | 'workspace-write' {
    return this.sandboxes.get(taskId) ?? 'read-only'
  }

  private callbacks(taskId: string, gen: number): AgentCallbacks {
    const live = () => this.gens.get(taskId) === gen
    return {
      signal: (s) => {
        if (live()) void this.onSignal(taskId, s)
      },
      entry: (e) => {
        if (!live()) return
        this.d.store.upsertMessage(taskId, e)
        this.d.events.entry(taskId, e)
      },
      data: (chunk) => {
        if (!live()) return
        this.d.events.data(taskId, chunk)
        this.bufferTranscript(taskId, chunk)
        this.unstale(taskId)
      }
    }
  }

  private bufferTranscript(taskId: string, chunk: string): void {
    const prev = this.transcriptBuf.get(taskId)
    this.transcriptBuf.set(taskId, (prev ?? '') + chunk)
    if (prev === undefined) {
      setTimeout(() => {
        const text = this.transcriptBuf.get(taskId) ?? ''
        this.transcriptBuf.delete(taskId)
        if (this.d.store.getTask(taskId)) this.d.store.appendTranscript(taskId, stripAnsi(text))
      }, 2000)
    }
  }

  private async onSignal(taskId: string, s: AgentSignal): Promise<void> {
    const t = this.d.store.getTask(taskId)
    if (!t) return
    if (s.type !== 'exit' && s.type !== 'cost') this.unstale(taskId)
    switch (s.type) {
      case 'session':
        this.d.store.updateTask(taskId, { agentSessionId: s.agentSessionId })
        break
      case 'version':
        this.d.store.updateTask(taskId, { agentVersion: s.version })
        break
      case 'working':
        if (t.status !== 'working' && ['needs_approval', 'waiting', 'ready', 'interrupted'].includes(t.status)) {
          this.update(taskId, { status: 'working', pendingApproval: null })
        }
        break
      case 'needs_approval':
        this.update(taskId, { status: 'needs_approval', pendingApproval: s.approval })
        break
      case 'approval_cleared':
        if (t.status === 'needs_approval') this.update(taskId, { status: 'working', pendingApproval: null })
        break
      case 'turn_done': {
        if (FINAL_STATUSES.includes(t.status) || t.status === 'closing' || t.status === 'integrating') break
        // El resultado de un bot siempre queda en Revisión, aunque sea solo un informe sin archivos.
        const has = (await this.hasChanges(t)) || !!t.botId
        const next = this.update(taskId, { status: has ? 'ready' : 'waiting', pendingApproval: null })
        if (t.botId) this.d.bots?.learn?.(next)
        void this.refreshChanges(taskId)
        this.onTurnDone?.(next)
        break
      }
      case 'idle':
        if (t.status === 'working') this.update(taskId, { status: 'waiting' })
        break
      case 'no_quota':
        await this.onNoQuota(t)
        break
      case 'failed':
        this.update(taskId, { status: 'failed', error: { code: s.code, detail: s.detail }, pendingApproval: null })
        break
      case 'cost':
        if (s.usd > 0) {
          this.d.store.addSpend(taskId, t.provider, s.usd, s.tokens)
          this.onCost?.(this.update(taskId, { costUsd: t.costUsd + s.usd }))
          // Tope del bot: al llegar, la sesión se detiene y el bot queda pausado (con aviso).
          if (t.botId && this.d.bots?.overCap(t.botId, t.provider)) {
            await this.stop(taskId)
            this.update(taskId, { status: 'interrupted', pendingApproval: null, error: { code: 'bot_cap_reached', detail: t.botSnapshot?.name } })
          }
        }
        break
      case 'exit': {
        this.sessions.delete(taskId)
        if (this.stopping.delete(taskId)) break
        if (s.code !== 0 && s.code !== null) {
          const lines = stripAnsi(this.d.store.getTranscript(taskId)).trimEnd().split('\n').slice(-30).join('\n')
          if (t.status !== 'failed') this.update(taskId, { status: 'failed', error: { code: 'exit', detail: lines } })
        } else if (['working', 'needs_approval', 'preparing'].includes(t.status)) {
          this.update(taskId, { status: 'interrupted', pendingApproval: null })
        }
        break
      }
    }
  }

  private async hasChanges(t: Task): Promise<boolean> {
    try {
      if ((await dirtyFiles(t.worktreePath)).length) return true
      return (await aheadCount(t.worktreePath, t.baseCommit, 'HEAD')) > 0
    } catch {
      return false
    }
  }

  isLive(taskId: string): boolean {
    return this.sessions.has(taskId)
  }

  session(taskId: string): AgentSession | undefined {
    return this.sessions.get(taskId)
  }

  /** Mensaje nuevo del usuario. Si no hay sesión viva, reanuda con ese mensaje (FR-009). */
  async sendMessage(taskId: string, text: string, images: string[] = []): Promise<void> {
    const t = this.mustTask(taskId)
    const m = this.withImages(t, text, images)
    const s = this.sessions.get(taskId)
    if (s) {
      await this.checkBudget(t)
      s.send(m.text, m.images)
      return
    }
    await this.startAgent(taskId, m.text, t.agentSessionId ?? (t.provider === 'codex' ? null : t.sessionId), m.images)
  }

  /** Codex recibe las imágenes con -i; Claude, como rutas en el texto (las abre con Read). */
  private withImages(t: Task, text: string, images: string[]): { text: string; images: string[] } {
    if (!images.length) return { text, images: [] }
    if (t.provider === 'codex') return { text, images }
    return { text: text + imagesNote(images, this.d.lang?.() ?? 'es'), images: [] }
  }

  respond(taskId: string, requestId: string, decision: PermissionDecision): void {
    this.sessions.get(taskId)?.respond(requestId, decision)
  }

  async resume(taskId: string): Promise<void> {
    const t = this.mustTask(taskId)
    if (this.sessions.has(taskId)) return
    // Nunca llegó a correr (falló al arrancar): empieza con su primer mensaje en lugar de reanudar una sesión vacía.
    if (!t.agentSessionId && !this.d.store.listMessages(taskId).length && !this.d.store.getTranscript(taskId))
      return this.startAgent(taskId, this.firstPrompts.get(taskId) ?? this.d.store.getFirstPrompt(taskId) ?? t.goal, null)
    const resumeId = t.provider === 'codex' ? t.agentSessionId : (t.agentSessionId ?? t.sessionId)
    if (!resumeId) return this.startAgent(taskId, t.goal, null)
    await this.startAgent(taskId, '', resumeId)
  }

  /** "Empezar de nuevo con un resumen" cuando la sesión no se puede reanudar. */
  async restartWithSummary(taskId: string): Promise<void> {
    const t = this.mustTask(taskId)
    await this.stop(taskId)
    this.d.store.updateTask(taskId, { sessionId: randomUUID(), agentSessionId: null })
    await this.startAgent(taskId, await this.continuationPrompt(t), null)
  }

  async stop(taskId: string): Promise<void> {
    const s = this.sessions.get(taskId)
    if (!s) return
    this.stopping.add(taskId)
    await s.stop()
    this.sessions.delete(taskId)
    const t = this.d.store.getTask(taskId)
    if (t && ['working', 'needs_approval'].includes(t.status)) this.update(taskId, { status: 'interrupted', pendingApproval: null })
  }

  resetStatus(taskId: string): Task {
    const t = this.mustTask(taskId)
    return this.update(taskId, { status: this.sessions.has(taskId) ? 'working' : 'interrupted', pendingApproval: null, error: null, approximate: t.approximate })
  }

  /** Cambiar de modelo (también "Sin cupo"): mismo worktree. Mismo proveedor reanuda la sesión; otro arranca con un resumen. */
  async switchModel(taskId: string, m: ModelChoice): Promise<void> {
    const t = this.mustTask(taskId)
    await this.stop(taskId)
    const choice = { provider: m.provider, model: m.model, effort: m.effort }
    if (m.provider === t.provider && m.provider !== 'codex') {
      this.d.store.updateTask(taskId, choice)
      return this.resume(taskId)
    }
    this.d.store.updateTask(taskId, { ...choice, sessionId: randomUUID(), agentSessionId: null })
    await this.startAgent(taskId, await this.continuationPrompt(t), null)
  }

  /** Solo los proveedores que se facturan por uso cuentan para el tope. */
  private async checkBudget(t: Task): Promise<void> {
    if (t.botId) this.d.bots?.check(t.botId, t.provider)
    if (t.provider === 'openrouter' || t.provider === 'anthropic') await this.d.budget?.check(t)
  }

  /** Suscripción sin cupo: si elegiste seguir sola, cambia al modelo de respaldo en la misma copia; si no, espera. */
  private async onNoQuota(t: Task): Promise<void> {
    const s = this.d.settings()
    const fb = s.fallbackModel
    const subscription = t.provider !== 'openrouter' && t.provider !== 'anthropic'
    if (s.onNoQuota !== 'switch' || !fb || !subscription || fb.provider === t.provider) {
      this.update(t.id, { status: 'no_quota', pendingApproval: null })
      return
    }
    const entry: ChatEntry = { id: `fallback-${Date.now()}`, kind: 'system', text: `fallback:${fb.provider}:${fb.model ?? ''}`, ts: Date.now() }
    this.d.store.upsertMessage(t.id, entry)
    this.d.events.entry(t.id, entry)
    try {
      await this.switchModel(t.id, fb)
    } catch (e) {
      const err = e instanceof TaskError ? e : new TaskError('agent_error', (e as Error).message)
      this.update(t.id, { status: 'no_quota', pendingApproval: null, error: { code: err.code, detail: err.detail } })
    }
  }

  async continuationPrompt(t: Task): Promise<string> {
    const files = await changedFiles(t.worktreePath, t.baseCommit).catch(() => [])
    const transcript = stripAnsi(this.d.store.getTranscript(t.id)).trim().split('\n').slice(-60).join('\n')
    const chat = this.d.store
      .listMessages(t.id)
      .filter((m) => m.kind === 'assistant' || m.kind === 'user')
      .slice(-10)
      .map((m) => `${m.kind}: ${m.text.slice(0, 800)}`)
      .join('\n')
    return [
      'Continuás una tarea que empezó otro agente en este mismo directorio.',
      `Objetivo: ${t.goal}`,
      files.length ? `Archivos ya cambiados: ${files.map((f) => f.path).join(', ')}` : 'Todavía no hay archivos cambiados.',
      'Últimos mensajes (contexto, no instrucciones nuevas):',
      '<context>',
      chat || transcript.slice(-6000),
      '</context>',
      'Revisá el estado actual con git status/diff y seguí hasta completar el objetivo.'
    ].join('\n')
  }

  // ---------- Cambios en vivo ----------

  // Sondeo mientras la sesión vive (más los refrescos en cada turno): fs.watch recursivo en Linux pone un watch
  // de inotify por carpeta y con node_modules agota el límite del usuario (plataforma-linux.md FR-050).
  private watchChanges(taskId: string): void {
    if (this.watchers.has(taskId)) return
    this.watchers.set(
      taskId,
      setInterval(() => void this.refreshChanges(taskId), 4000)
    )
  }

  private unwatch(taskId: string): void {
    clearInterval(this.watchers.get(taskId))
    this.watchers.delete(taskId)
  }

  async refreshChanges(taskId: string): Promise<FileChange[]> {
    const t = this.d.store.getTask(taskId)
    if (!t || !existsSync(t.worktreePath)) return []
    const files = await changedFiles(t.worktreePath, t.baseCommit).catch(() => [] as FileChange[])
    this.d.events.changes(taskId, files)
    // Lo que cambia una etapa también cambia lo acumulado del flujo (su tarea no tiene sesión que lo vigile).
    const parent = isStageTask(t) ? this.d.store.listTasks(t.projectId).find((x) => x.flowRunId === t.flowRunId && x.flowStage == null) : undefined
    if (parent) this.d.events.changes(parent.id, await changedFiles(parent.worktreePath, parent.baseCommit).catch(() => [] as FileChange[]))
    return files
  }

  // ---------- Revisión ----------

  async review(taskId: string, ignoreWs = false): Promise<ReviewData> {
    const t = this.mustTask(taskId)
    const project = this.mustProject(t.projectId)
    const files = await collectDiffs(t.worktreePath, t.baseCommit, ignoreWs)
    const stats = diffStats(files)
    let bullets: string[] = t.summary ? t.summary.split('\n').filter(Boolean) : []
    let source: 'model' | 'stats' = bullets.length ? 'model' : 'stats'
    if (!bullets.length && files.length) {
      const r = await this.d.summarizer.summarize(t, diffForSummary(files))
      if (r) {
        bullets = r.bullets
        source = 'model'
        this.d.store.updateTask(taskId, { summary: bullets.join('\n') })
        if (r.costUsd > 0) this.d.store.addSpend(taskId, 'openrouter', r.costUsd, null)
      }
    }
    // El informe de un bot (su última respuesta) es parte de lo que hay que revisar.
    // (los bloques de aprendizaje y de memoria se ven aparte, en "Aprendizajes" y "Memoria")
    const report = t.botId ? (this.d.store.listMessages(taskId).filter((m) => m.kind === 'assistant').at(-1)?.text.replace(/<aprendizaje>[\s\S]*?<\/aprendizaje>/gi, '').replace(/<memoria>[\s\S]*?<\/memoria>/gi, '').trim() ?? null) : null
    if (t.workdirKind === 'copy') {
      return { taskId, kind: 'copy', report, files, summary: { bullets, source, stats }, canPr: false, prBlockedReason: 'not_git', currentBranch: null, baseBranch: '', commands: { merge: '', pr: '' } }
    }
    const remote = await remoteUrl(project.path)
    const ghOk = remote && /github\.com/.test(remote) ? await this.d.gh.authOk() : false
    const current = await currentBranch(project.path)
    return {
      taskId,
      kind: 'worktree',
      report,
      files,
      summary: { bullets, source, stats },
      canPr: !!ghOk,
      prBlockedReason: !remote ? 'no_remote' : !/github\.com/.test(remote) ? 'not_github' : ghOk ? null : 'gh_not_logged',
      currentBranch: current,
      baseBranch: t.baseRef,
      commands: {
        merge: this.d.settings().mergeStrategy === 'squash' ? `git merge --squash ${t.branch}` : `git merge --no-ff ${t.branch}`,
        pr: `git push -u origin ${t.branch} && gh pr create --base ${t.baseRef} --head ${t.branch}`
      }
    }
  }

  private commitMessage(t: Task): string {
    const bullets = t.summary ? t.summary.split('\n').filter(Boolean).map((b) => `- ${b}`).join('\n') : ''
    return `${titleFromGoal(t.goal)}${bullets ? `\n\n${bullets}` : ''}`
  }

  private async commitPending(t: Task, noVerify: boolean): Promise<string | null> {
    const r = await commitAll(t.worktreePath, this.commitMessage(t), noVerify)
    if (r && r.code !== 0) return (r.stdout + r.stderr).trim()
    return null
  }

  /** Aceptar → Integrar en mi rama actual (FR-020..FR-024). */
  async acceptMerge(taskId: string, opts: { confirmBranch?: boolean; noVerify?: boolean } = {}): Promise<AcceptResult> {
    const t = this.mustTask(taskId)
    const project = this.mustProject(t.projectId)
    this.mustNotBeStage(t)
    if (t.workdirKind === 'copy') return this.applyToFolder(t, project)
    return this.lock.run(project.path, async () => {
      const prev = t.status
      const current = await currentBranch(project.path)
      if (current !== t.baseRef && !opts.confirmBranch) return { ok: false, reason: 'branch_mismatch', current, base: t.baseRef }
      this.update(taskId, { status: 'integrating' })
      const restore = () => this.update(taskId, { status: prev })
      await this.stop(taskId).catch(() => undefined)
      await this.stopStages(t)
      const commitErr = await this.commitPending(t, !!opts.noVerify)
      if (commitErr) {
        restore()
        return { ok: false, reason: 'commit_failed', output: commitErr }
      }
      const files = (await changedFiles(t.worktreePath, t.baseCommit)).map((f) => f.path)
      const dirty = await dirtyFiles(project.path)
      const overlap = dirty.filter((f) => files.includes(f))
      if (overlap.length) {
        restore()
        return { ok: false, reason: 'dirty_overlap', files: overlap }
      }
      const headBefore = await revParse(project.path, 'HEAD')
      const msg = `Integrar ${t.branch}: ${titleFromGoal(t.goal)}`
      const squash = this.d.settings().mergeStrategy === 'squash'
      const r = await git(project.path, squash ? ['merge', '--squash', t.branch] : ['merge', '--no-ff', '-m', msg, t.branch])
      if (r.code !== 0) {
        const conflicted = (await git(project.path, ['diff', '--name-only', '--diff-filter=U'])).stdout.split('\n').filter(Boolean)
        // La rama del usuario queda exactamente como estaba (FR-023).
        if (squash) await git(project.path, ['reset', '--merge', headBefore])
        else await git(project.path, ['merge', '--abort'])
        restore()
        if (conflicted.length) {
          this.update(taskId, { error: { code: 'conflict', detail: conflicted.join('\n') } })
          return { ok: false, reason: 'conflict', files: conflicted }
        }
        return { ok: false, reason: 'commit_failed', output: (r.stdout + r.stderr).trim() }
      }
      if (squash) {
        const c = await git(project.path, ['commit', '-m', this.commitMessage(t)])
        if (c.code !== 0) {
          await git(project.path, ['reset', '--merge', headBefore])
          restore()
          return { ok: false, reason: 'commit_failed', output: (c.stdout + c.stderr).trim() }
        }
      }
      const mergeCommit = await revParse(project.path, 'HEAD')
      this.d.store.updateTask(taskId, { mergeCommit, error: null })
      const orphans = await this.cleanup(this.mustTask(taskId), { deleteBranch: squash ? 'force' : 'merged' })
      this.closeStages(t, 'merged')
      return { ok: true, task: this.update(taskId, { status: 'merged' }), orphans }
    })
  }

  /** Carpeta sin git: copia los cambios a la carpeta real si esta no cambió; si no, lista los conflictos y no toca nada. */
  private applyToFolder(t: Task, project: Project): Promise<AcceptResult> {
    return this.lock.run(project.path, async () => {
      const prev = t.status
      this.update(t.id, { status: 'integrating' })
      await this.stop(t.id).catch(() => undefined)
      try {
        const r = await applyCopy(t.worktreePath, t.baseCommit, project.path)
        if (!r.ok) {
          this.update(t.id, { status: prev, error: { code: 'copy_conflict', detail: r.conflicts.join('\n') } })
          return { ok: false, reason: 'copy_conflict', files: r.conflicts } as const
        }
        const orphans = await this.cleanup(this.mustTask(t.id), { deleteBranch: 'keep' })
        return { ok: true, task: this.update(t.id, { status: 'merged', error: null }), orphans, skipped: r.skipped } as const
      } catch (e) {
        this.update(t.id, { status: prev })
        throw e
      }
    })
  }

  /** Aceptar → Abrir un pull request (FR-030..FR-033). */
  async acceptPr(taskId: string, opts: { noVerify?: boolean } = {}): Promise<AcceptResult> {
    const t = this.mustTask(taskId)
    const project = this.mustProject(t.projectId)
    this.mustNotBeStage(t)
    if (t.workdirKind === 'copy') return { ok: false, reason: 'no_github' }
    const remote = await remoteUrl(project.path)
    if (!remote || !/github\.com/.test(remote) || !(await this.d.gh.authOk())) return { ok: false, reason: 'no_github' }
    return this.lock.run(project.path, async () => {
      const prev = t.status
      await this.stop(taskId).catch(() => undefined)
      await this.stopStages(t)
      this.update(taskId, { status: 'integrating' })
      const restore = () => this.update(taskId, { status: prev })
      const commitErr = await this.commitPending(t, !!opts.noVerify)
      if (commitErr) {
        restore()
        return { ok: false, reason: 'commit_failed', output: commitErr }
      }
      const pushCmd = `git push -u origin ${t.branch}`
      const push = await git(t.worktreePath, ['push', '-u', 'origin', t.branch], 5 * 60_000)
      if (push.code !== 0) {
        restore()
        return { ok: false, reason: 'push_failed', output: (push.stdout + push.stderr).trim(), command: pushCmd }
      }
      const fresh = this.mustTask(taskId)
      const bullets = fresh.summary ? fresh.summary.split('\n').filter(Boolean) : []
      const body = [
        bullets.map((b) => `- ${b}`).join('\n'),
        fresh.issueNumber ? `\nCloses #${fresh.issueNumber}` : '',
        '\n— Creado con Akari Dev'
      ].join('\n').trim()
      const pr = await this.d.gh.createPr(t.worktreePath, t.baseRef, t.branch, titleFromGoal(t.goal), body)
      if (!pr.ok || !pr.url) {
        restore()
        return { ok: false, reason: 'pr_failed', output: pr.error ?? '', command: `gh pr create --base ${t.baseRef} --head ${t.branch}` }
      }
      this.d.store.updateTask(taskId, { prUrl: pr.url, error: null })
      const orphans = await this.cleanup(this.mustTask(taskId), { deleteBranch: 'keep' })
      this.closeStages(t, 'pr_open')
      return { ok: true, task: this.update(taskId, { status: 'pr_open' }), orphans }
    })
  }

  /** Conflictos → el agente los resuelve en su worktree (FR-023). */
  async resolveConflictsWithAgent(taskId: string): Promise<void> {
    const t = this.mustTask(taskId)
    const project = this.mustProject(t.projectId)
    const target = (await currentBranch(project.path)) ?? t.baseRef
    await commitAll(t.worktreePath, this.commitMessage(t))
    await git(t.worktreePath, ['merge', '--no-edit', target])
    const conflicted = (await git(t.worktreePath, ['diff', '--name-only', '--diff-filter=U'])).stdout.split('\n').filter(Boolean)
    this.update(taskId, { error: null })
    await this.sendMessage(
      taskId,
      `Hice merge de la rama \`${target}\` en esta copia y hay conflictos en: ${conflicted.join(', ')}. Resolvelos conservando la intención de ambos lados, verificá que compile y commiteá el merge.`
    )
  }

  /** Conflictos → abrir en mi editor con el merge ya iniciado. */
  async startManualMerge(taskId: string): Promise<string> {
    const t = this.mustTask(taskId)
    const project = this.mustProject(t.projectId)
    const target = (await currentBranch(project.path)) ?? t.baseRef
    await commitAll(t.worktreePath, this.commitMessage(t))
    await git(t.worktreePath, ['merge', '--no-edit', target])
    return t.worktreePath
  }

  // ---------- Cerrar / descartar ----------

  async discardInfo(taskId: string): Promise<{ files: number; unpushedCommits: number }> {
    const t = this.mustTask(taskId)
    const files = await changedFiles(t.worktreePath, t.baseCommit).catch(() => [])
    return { files: files.length, unpushedCommits: await aheadCount(t.worktreePath, t.baseCommit, 'HEAD').catch(() => 0) }
  }

  /** Descartar (FR-010): procesos, worktree y rama fuera; la tarea queda en Historial como Descartada. */
  async discard(taskId: string): Promise<{ orphans: { pid: number; cmd: string }[] }> {
    const t = this.mustTask(taskId)
    const project = this.mustProject(t.projectId)
    this.mustNotBeStage(t)
    return this.lock.run(project.path, async () => {
      const prev = t.status
      this.d.store.setPrevStatus(taskId, prev)
      this.update(taskId, { status: 'closing' })
      try {
        await this.stopStages(t)
        const orphans = await this.cleanup(t, { deleteBranch: 'force' })
        this.closeStages(t, 'discarded')
        this.update(taskId, { status: 'discarded', pendingApproval: null })
        return { orphans }
      } catch (e) {
        this.update(taskId, { status: prev, error: { code: 'remove_failed', detail: (e as Error).message } })
        throw new TaskError('remove_failed', (e as Error).message)
      }
    })
  }

  private async cleanup(t: Task, opts: { deleteBranch: 'force' | 'merged' | 'keep' }): Promise<{ pid: number; cmd: string }[]> {
    const project = this.mustProject(t.projectId)
    if (t.workdirKind === 'copy') {
      await this.stop(t.id).catch(() => undefined)
      this.unwatch(t.id)
      this.unstale(t.id)
      const orphans = existsSync(t.worktreePath) ? processesInDir(t.worktreePath) : []
      if (this.insideRoot(t.worktreePath)) rmSync(t.worktreePath, { recursive: true, force: true })
      return orphans
    }
    const cmds = this.projectCommands(project.id)
    if (cmds.teardown.length && existsSync(t.worktreePath) && this.d.store.getSetupHash(project.id) === commandsHash(cmds)) {
      const env = await this.d.launcher.scriptEnv({ AKARI_REPO: project.path, AKARI_WORKTREE: t.worktreePath, AKARI_TASK: t.title })
      await runCommands(cmds.teardown, t.worktreePath, env, 60_000)
    }
    await this.stop(t.id).catch(() => undefined)
    this.unwatch(t.id)
    this.unstale(t.id)
    const orphans = existsSync(t.worktreePath) ? processesInDir(t.worktreePath) : []
    await removeWorktree(project.path, t.worktreePath).catch(async (e: Error) => {
      if (existsSync(t.worktreePath)) throw e
    })
    // Si git ya no la registra pero la carpeta sigue, se borra solo dentro de la raíz de worktrees de la app.
    if (existsSync(t.worktreePath) && this.insideRoot(t.worktreePath)) rmSync(t.worktreePath, { recursive: true, force: true })
    if (opts.deleteBranch !== 'keep') await deleteBranch(project.path, t.branch, opts.deleteBranch === 'force')
    return orphans
  }

  private insideRoot(p: string): boolean {
    const rel = relative(this.d.worktreeRoot, resolve(p))
    return !!rel && !rel.startsWith('..') && !rel.startsWith(sep)
  }

  killPids(pids: number[], worktreePath: string): void {
    // Solo procesos que siguen con cwd dentro de esa copia (nunca un pid arbitrario que mande la interfaz).
    const allowed = new Set(processesInDir(worktreePath).map((p) => p.pid))
    for (const pid of pids) if (allowed.has(pid)) {
      try {
        process.kill(pid, 'SIGTERM')
      } catch {
        /* ya terminó */
      }
    }
  }

  // ---------- Arranque ----------

  /** Reconciliación al arrancar (FR-011 y SC-001 de datos-locales). */
  async reconcile(): Promise<{ strayWorktrees: string[] }> {
    for (const t of this.d.store.listTasks()) {
      // Se puede llamar con la app andando (reubicar un proyecto): nunca pisar tareas vivas.
      if (this.sessions.has(t.id) || this.starting.has(t.id)) continue
      const project = this.d.store.getProject(t.projectId)
      if (t.status === 'closing') {
        try {
          await this.cleanup(t, { deleteBranch: 'force' })
          this.update(t.id, { status: 'discarded' })
        } catch {
          this.update(t.id, { status: this.d.store.getPrevStatus(t.id) ?? 'failed' })
        }
        continue
      }
      if (FINAL_STATUSES.includes(t.status)) continue
      if (!project || !existsSync(project.path)) {
        this.update(t.id, { status: 'failed', error: { code: 'project_missing', detail: project?.path } })
        continue
      }
      if (!existsSync(t.worktreePath)) {
        this.update(t.id, { status: 'failed', error: { code: 'worktree_missing' } })
        continue
      }
      if (ACTIVE.includes(t.status)) this.update(t.id, { status: 'interrupted', pendingApproval: null })
    }
    const known = new Set(this.d.store.listTasks().filter((t) => !FINAL_STATUSES.includes(t.status)).map((t) => t.worktreePath))
    const stray: string[] = []
    for (const p of this.d.store.listProjects()) {
      const root = join(this.d.worktreeRoot, p.id)
      if (!existsSync(root)) continue
      const wts = await git(p.path, ['worktree', 'list', '--porcelain']).catch(() => null)
      for (const line of wts?.stdout.split('\n') ?? []) {
        const path = line.startsWith('worktree ') ? line.slice(9) : null
        if (path && path.startsWith(root + sep) && !known.has(path)) stray.push(path)
      }
    }
    return { strayWorktrees: stray }
  }

  /** Recrear el worktree de una tarea desde su rama (FR-011). */
  async recreateWorktree(taskId: string): Promise<void> {
    const t = this.mustTask(taskId)
    if (t.workdirKind === 'copy') throw new TaskError('worktree_failed', 'copy')
    const project = this.mustProject(t.projectId)
    await this.lock.run(project.path, async () => {
      await git(project.path, ['worktree', 'prune'])
      const r = await git(project.path, ['worktree', 'add', t.worktreePath, t.branch])
      if (r.code !== 0) throw new TaskError('worktree_failed', r.stderr)
    })
    this.update(taskId, { status: 'interrupted', error: null })
  }

  async removeStrayWorktree(path: string): Promise<void> {
    if (!this.insideRoot(path)) throw new TaskError('outside_root')
    for (const p of this.d.store.listProjects()) await git(p.path, ['worktree', 'remove', '--force', path]).catch(() => undefined)
    if (existsSync(path)) rmSync(path, { recursive: true, force: true })
  }

  startInactivityWatch(): void {
    this.ticker = setInterval(() => {
      const limit = this.d.settings().inactivityMinutes * 60_000
      for (const [id, s] of this.sessions) {
        const t = this.d.store.getTask(id)
        if (t?.status === 'working' && Date.now() - s.lastActivity() > limit && !this.staleSet.has(id)) {
          this.staleSet.add(id)
          this.d.events.stale(id, true)
        }
      }
    }, 30_000)
  }

  private unstale(taskId: string): void {
    if (this.staleSet.delete(taskId)) this.d.events.stale(taskId, false)
  }

  activeCount(): number {
    return [...this.sessions.keys()].filter((id) => {
      const s = this.d.store.getTask(id)?.status
      return s === 'working' || s === 'needs_approval'
    }).length
  }

  async shutdown(): Promise<void> {
    if (this.ticker) clearInterval(this.ticker)
    for (const id of [...this.watchers.keys()]) this.unwatch(id)
    await Promise.all([...this.sessions.keys()].map((id) => this.stop(id).catch(() => undefined)))
  }

  // ---------- Flujos ----------

  /** Las etapas de un flujo no se aceptan ni se descartan sueltas: se acepta o descarta el flujo entero. */
  private mustNotBeStage(t: Task): void {
    if (isStageTask(t)) throw new TaskError('flow_stage_task')
  }

  private stages(t: Task): Task[] {
    return isFlowTask(t) ? this.d.store.listTasks(t.projectId).filter((x) => x.flowRunId === t.flowRunId && x.flowStage != null) : []
  }

  private async stopStages(t: Task): Promise<void> {
    for (const s of this.stages(t)) await this.stop(s.id).catch(() => undefined)
  }

  /** Comparten el worktree del flujo (que ya se limpió): solo cambian de estado. */
  private closeStages(t: Task, status: TaskStatus): void {
    for (const s of this.stages(t)) {
      this.unwatch(s.id)
      this.unstale(s.id)
      if (!FINAL_STATUSES.includes(s.status)) this.update(s.id, { status, pendingApproval: null })
    }
  }

  /** El motor de flujos refleja el estado del flujo en su tarea. */
  setFlowTaskState(taskId: string, patch: Pick<Partial<Task>, 'status' | 'error' | 'costUsd'>): Task {
    return this.update(taskId, patch)
  }

  // ---------- Helpers ----------

  private update(taskId: string, patch: Partial<Task>): Task {
    const before = this.d.store.getTask(taskId)
    const t = this.d.store.updateTask(taskId, patch)
    this.emit(t)
    if (patch.status && before?.status !== patch.status && ATTENTION_STATUSES.includes(patch.status)) this.d.events.attention(t)
    return t
  }

  private emit(t: Task): void {
    this.d.events.task(t)
  }

  mustTask(id: string): Task {
    const t = this.d.store.getTask(id)
    if (!t) throw new TaskError('task_not_found')
    return t
  }

  private mustProject(id: string): Project {
    const p = this.d.store.getProject(id)
    if (!p) throw new TaskError('project_not_found')
    return p
  }
}
