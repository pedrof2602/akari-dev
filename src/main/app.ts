import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BrowserWindow, Notification, app, clipboard, dialog, nativeTheme, safeStorage, shell } from 'electron'
import type { z } from 'zod'
import type { EventChannel, InvokeChannel, invokeSchemas } from '../shared/ipc'
import type { Settings } from '../shared/settings'
import { ATTENTION_STATUSES, FINAL_STATUSES, type Task } from '../shared/types'
import { describeEnv } from './childEnv'
import { Store } from './db'
import { run } from './exec'
import { previewInit, initRepo, isRepo, git, setGitBaseEnv } from './git'
import { createGh, goalFromIssue } from './github'
import { HookServer } from './hooks'
import { resolveLang, t } from './i18n'
import { createLauncher } from './launcher'
import { hasTrayHost } from './tray'
import { Logger } from './logger'
import type { AppPaths } from './paths'
import { createModelCatalog } from './models'
import { createBots } from './bots'
import { createLearnings } from './botLearning'
import { createMemory } from './botMemory'
import { createMemoryFiles } from './memoryFiles'
import { createBotFiles } from './botFile'
import { draftFromTemplate, draftWithModel } from './botDraft'
import { TEMPLATES } from './botTemplates'
import { createProcedures } from './procedures'
import { createFlows, type Flows } from './flows'
import { createFlowFiles } from './flowFile'
import { REPORT_KEY } from './flowMigration'
import { TICK_MS, createRoutines } from './routines'
import { createAttachments } from './attachments'
import { createUsage, monthOf } from './usage'
import { noticeFor } from './notices'
import { claudeTarget, createSkills, listSlashCommands } from './skills'
import { claudeUserConfigFile, claudeUserDir } from './profiles'
import skillIndex from './skills-index.json'
import { modelSummary } from './review'
import { SecretStore } from './secrets'
import { SettingsFile } from './settings'
import { readLoginShellEnv, type ShellEnvResult } from './shellEnv'
import { TaskError, TaskManager } from './tasks'
import { Terminals } from './terminals'
import { availableEditors, checkTools, whichAll } from './tools'

export type Handlers = { [C in InvokeChannel]: (input: z.infer<(typeof invokeSchemas)[C]>) => Promise<unknown> | unknown }

export interface AppContext {
  paths: AppPaths
  settings: SettingsFile
  secrets: SecretStore
  log: Logger
  store: Store
  tasks: TaskManager
  hooks: HookServer
  terminals: Terminals
  handlers: Handlers
  send(channel: EventChannel, payload: unknown): void
  setWindow(w: BrowserWindow | null): void
  lang(): 'es' | 'en'
  /** Se avisa cada vez que cambian los ajustes (la bandeja del sistema depende de uno). */
  onSettings(cb: () => void): void
  /** Pausar o reanudar todos los bots (menú de la bandeja). */
  pauseAllBots(paused: boolean): void
  shutdown(): Promise<void>
}

export function createApp(paths: AppPaths, hookScript: string): AppContext {
  let win: BrowserWindow | null = null
  const send = (channel: EventChannel, payload: unknown) => {
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  }
  const settings = new SettingsFile(paths.settings)
  const secrets = new SecretStore(paths.secrets, {
    isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
    backend: () => (process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : 'os'),
    encrypt: (s) => safeStorage.encryptString(s),
    decrypt: (b) => safeStorage.decryptString(b)
  })
  const log = new Logger(paths.logs, () => secrets.values())
  const store = new Store(paths.db)
  const lang = () => resolveLang(settings.get().language, app.getLocale())
  const theme = (): 'light' | 'dark' => {
    const s = settings.get().theme
    if (s !== 'system') return s
    return nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
  }

  // Entorno del login shell en segundo plano; el primer lanzamiento lo espera (FR-001).
  let shellEnv: ShellEnvResult | null = null
  let shellEnvPromise = loadShellEnv()
  function loadShellEnv(): Promise<ShellEnvResult> {
    return readLoginShellEnv(process.env, settings.get().shellTimeoutSec * 1000).then((r) => {
      shellEnv = r
      setGitBaseEnv(r.env)
      if (!r.ok) log.warn('No pude leer el entorno del login shell', r.error)
      send('app:envReady', { ok: r.ok })
      return r
    })
  }
  const baseEnv = async () => ({ ...(await shellEnvPromise).env })

  const usage = createUsage({
    cacheFile: join(paths.cache, 'usage.json'),
    openrouterKey: () => secrets.get('openrouter'),
    codex: async () => {
      const env = await launcher.envFor('codex')
      const bin = whichAll('codex', env.PATH)[0]
      return bin ? { bin, env } : null
    },
    localMonthSpend: (provider) => store.monthSpend(monthOf(), provider),
    // e2e: respuesta fija de /api/v1/key en lugar de la red.
    fetchImpl:
      process.env.AKARI_E2E === '1' && process.env.AKARI_E2E_OR_KEY
        ? async () => new Response(readFileSync(process.env.AKARI_E2E_OR_KEY!, 'utf8'))
        : undefined
  })
  let budgetWarned = ''
  const budget = {
    async check() {
      const s = settings.get()
      if (!s.monthlyBudgetUsd) return
      const spent = await usage.monthSpend()
      const month = monthOf()
      if (spent >= s.monthlyBudgetUsd && s.budgetOverrideMonth !== month) throw new TaskError('budget_exceeded', `US$ ${spent.toFixed(2)} / US$ ${s.monthlyBudgetUsd}`)
      if (spent >= 0.8 * s.monthlyBudgetUsd && budgetWarned !== month) {
        budgetWarned = month
        send('app:budget', { spentUsd: spent, budgetUsd: s.monthlyBudgetUsd })
      }
    }
  }

  const hooks = new HookServer(
    join(paths.runtime, 'hooks.sock'),
    (taskId, msg) => {
      // La barra de estado trae el cupo de tu suscripción: se guarda y se avisa a la interfaz.
      if (msg.event === 'StatusLine') {
        usage.recordClaude((msg.payload as { rate_limits?: unknown }).rate_limits)
        send('usage:changed', { provider: 'claude' })
        return
      }
      tasks.session(taskId)?.onHook?.(msg.event, msg.payload)
    },
    (e) => log.error('socket de hooks', e)
  )
  void hooks.start().catch((e) => log.error('No pude abrir el socket de hooks', e))

  const attachments = createAttachments(join(paths.data, 'attachments'))
  attachments.cleanup()
  const launcher = createLauncher({ paths, baseEnv, settings: () => settings.get(), secrets, hooks, hookScript, theme, attachmentsDir: (id) => attachments.taskDir(id) })
  // Habilidades de Claude Code: donde las busca el propio Claude (respeta CLAUDE_CONFIG_DIR del usuario).
  const skills = createSkills({
    store,
    target: claudeTarget(async () => claudeUserDir(await baseEnv()), paths.data),
    cacheDir: paths.cache,
    env: baseEnv,
    index: skillIndex,
    // e2e: catálogo fijo en lugar de claudeskills.info.
    fetchImpl:
      process.env.AKARI_E2E === '1' && process.env.AKARI_E2E_SKILLS
        ? async () => new Response(readFileSync(process.env.AKARI_E2E_SKILLS!, 'utf8'))
        : undefined
  })
  const botFiles = createBotFiles({
    store,
    secretValues: () => secrets.values(),
    ownSkill: async (name) => {
      const mine = (await skills.installed()).some((x) => x.name === name && x.mine)
      return mine ? skills.own(name) : null
    },
    // Una habilidad de un archivo de terceros nunca pisa una que ya tenés.
    installSkill: async (s) => {
      try {
        await skills.create({ name: s.name, description: s.description, body: s.body })
        return 'installed'
      } catch (e) {
        if (e instanceof TaskError && e.code === 'skill_exists') return 'exists'
        throw e
      }
    },
    skillSource: (name) => store.listSkills().find((x) => x.name === name)?.source ?? null,
    findSkill: async (name) => (await skills.catalog(name)).items.find((x) => x.name === name)?.source ?? null,
    installedSkills: async () => (await skills.installed()).map((x) => x.name),
    connectorNames: async () => {
      try {
        const cfg = JSON.parse(readFileSync(claudeUserConfigFile(await baseEnv()), 'utf8')) as { mcpServers?: Record<string, unknown> }
        return Object.keys(cfg.mcpServers ?? {}).sort()
      } catch {
        return []
      }
    }
  })
  const models = createModelCatalog({
    cacheFile: join(paths.cache, 'openrouter-models.json'),
    hasOpenRouterKey: () => secrets.has('openrouter'),
    codexEnv: () => launcher.envFor('codex'),
    codexBin: async () => whichAll('codex', (await baseEnv()).PATH)[0] ?? null,
    googleEnv: () => launcher.envFor('google'),
    googleBin: async () => whichAll('agy', (await baseEnv()).PATH)[0] ?? null,
    // e2e: lista fija en lugar de pedirla a openrouter.ai.
    fetchImpl:
      process.env.AKARI_E2E === '1' && process.env.AKARI_E2E_MODELS
        ? async () => new Response(readFileSync(process.env.AKARI_E2E_MODELS!, 'utf8'))
        : undefined
  })
  const ghEnv = () => ({ ...(shellEnv?.env ?? (process.env as Record<string, string>)) })
  const gh = createGh(ghEnv)

  const settingsListeners: (() => void)[] = []
  let visibleTask: string | null = null
  let windowFocused = false
  // Las etapas de un flujo avisan por su flujo: no se cuentan dos veces.
  const attentionCount = () => store.listTasks().filter((x) => x.flowStage == null && ATTENTION_STATUSES.includes(x.status)).length
  const updateBadge = () => {
    const n = attentionCount()
    try {
      app.setBadgeCount(n)
    } catch {
      /* el escritorio no soporta contador */
    }
    if (win && !win.isDestroyed()) win.setTitle(n ? `(${n}) Akari Dev` : 'Akari Dev')
  }

  const learnings = createLearnings({ store, guide: () => settings.get().guide, changed: () => send('learnings:changed', null) })
  const memory = createMemory({ store, files: createMemoryFiles(paths.memory), changed: () => send('memory:changed', null), userProviders: () => settings.get().memoryUserProviders })
  const bots = createBots({
    store,
    memory,
    learn: (t) => {
      const text = store.listMessages(t.id).filter((m) => m.kind === 'assistant').at(-1)?.text
      if (!t.botId || !text) return
      learnings.propose(t.botId, t.id, text)
      // Un archivo que no se puede escribir no frena el cierre del turno (ni la etapa siguiente de un flujo).
      try {
        memory.propose(t.botId, t.id, text)
      } catch (e) {
        log.error('No pude actualizar la memoria del bot', e)
      }
    },
    paused: (b) => {
      send('bots:changed', null)
      send('bots:paused', { id: b.id, name: b.name })
      if (Notification.isSupported()) new Notification({ title: t(lang(), 'notify.botPaused.title'), body: b.name }).show()
    }
  })
  // Se crea después de las tareas; los avisos de las tareas le llegan desde que existe.
  let flows: Flows | null = null
  const tasks: TaskManager = new TaskManager({
    store,
    bots,
    worktreeRoot: paths.worktrees,
    overridesDir: join(paths.data, 'projects'),
    launcher,
    gh,
    settings: () => settings.get(),
    lang,
    budget,
    summarizer: {
      async summarize(task, diff) {
        const key = secrets.get('openrouter')
        if (!key) return null
        return modelSummary(task.goal, diff, key, settings.get().summaryModel, lang())
      }
    },
    events: {
      task: (x) => {
        send('task:changed', x)
        updateBadge()
        flows?.onTask(x)
      },
      entry: (taskId, entry) => send('task:entry', { taskId, entry }),
      data: (id, data) => send('term:data', { id, data }),
      changes: (taskId, files) => send('task:changes', { taskId, files }),
      stale: (taskId, stale) => {
        send('task:stale', { taskId, stale })
        if (stale) flows?.onStale(taskId)
      },
      // Una etapa solo avisa cuando pide permiso para algo; lo demás lo avisa su flujo.
      attention: (x) => (x.flowStage == null || x.status === 'needs_approval') && notify(x)
    }
  })
  tasks.startInactivityWatch()
  const procedures = createProcedures({
    store,
    tasks,
    settings: () => settings.get(),
    hasKey: (name) => secrets.has(name),
    changed: (taskId, run) => send('procedure:changed', { taskId, run }),
    onDone: (run, task) => {
      void routines.onProcedureDone(run, task).catch((e: Error) => log.error(`rutina: ${e.message}`))
      void flows?.onProcedureDone(run, task).catch((e: Error) => log.error(`flujo: ${e.message}`))
    }
  })
  flows = createFlows({
    store, tasks, procedures, settings: () => settings.get(), changed: (run) => send('flow:changed', run), lang,
    fromTemplate: (id) => bots.fromTemplate(id, lang(), null)
  })
  const flowFiles = createFlowFiles({ store, botFiles, flows })
  tasks.onFlowReady = (t) => flows?.onReady(t)
  tasks.onCost = (t) => flows?.onCost(t)
  // e2e: simula el último latido de la app (para ejecuciones perdidas) sin esperar horas.
  if (process.env.AKARI_E2E === '1' && process.env.AKARI_E2E_LAST_TICK) store.setKv('lastTickAt', process.env.AKARI_E2E_LAST_TICK)
  const routines = createRoutines({
    store,
    procedures,
    gh,
    missedChanged: (list) => send('routines:missed', list),
    ran: (r, error) => {
      if (error) log.warn(`rutina ${r.id} no pudo arrancar: ${error}`)
      send('routines:changed', null)
    }
  })
  const routineTimer = setInterval(() => void routines.tick().catch((e: Error) => log.error(`rutina: ${e.message}`)), TICK_MS)
  routineTimer.unref()
  tasks.onTurnDone = (t) => {
    void procedures.onTurnDone(t).catch((e: Error) => log.error(`procedimiento: ${e.message}`))
    void flows?.onTurnDone(t).catch((e: Error) => log.error(`flujo: ${e.message}`))
  }

  // Avisos. Las notificaciones se guardan hasta que se cierran: si el recolector se las lleva, el clic deja de funcionar.
  const notices = new Set<Notification>()
  if (process.env.AKARI_E2E === '1') (globalThis as { __akariNotices?: Set<Notification> }).__akariNotices = notices
  function notify(x: Task): void {
    const s = settings.get()
    const d = noticeFor(x, { focused: windowFocused, visibleTask, sound: s.sound, notifications: s.notifications })
    if (d.sound) send('app:sound', { status: x.status })
    if (!d.notification || !Notification.isSupported()) return
    const n = new Notification({ title: t(lang(), `notify.${d.key}.title`), body: x.title, silent: true })
    notices.add(n)
    n.on('close', () => notices.delete(n))
    n.on('click', () => {
      notices.delete(n)
      if (win) {
        if (win.isMinimized()) win.restore()
        win.show()
        win.focus()
      }
      send('nav:openTask', x.id)
    })
    n.show()
  }

  const terminals = new Terminals(
    (id, data) => send('term:data', { id, data }),
    (id, code) => send('term:exit', { id, code })
  )

  const mustTask = (id: string) => tasks.mustTask(id)
  const projectOf = (task: Task) => {
    const p = store.getProject(task.projectId)
    if (!p) throw new TaskError('project_not_found')
    return p
  }

  async function openEditor(path: string): Promise<void> {
    const env = await baseEnv()
    const editor = settings.get().editor
    const bin = whichAll(editor, env.PATH)[0]
    if (!bin) throw new TaskError('editor_missing', editor)
    const r = await run(bin, [path], { env, timeoutMs: 15_000 })
    if (r.code !== 0 && r.code !== 124) throw new TaskError('editor_failed', r.stderr.slice(0, 500))
  }

  const handlers: Handlers = {
    'app:bootstrap': async () => ({
      settings: settings.get(),
      settingsRecovered: settings.recoveredFromCorrupt,
      projects: store.listProjects(),
      tasks: store.listTasks(),
      secrets: { openrouter: secrets.has('openrouter'), anthropic: secrets.has('anthropic'), canPersist: secrets.canPersist() },
      version: app.getVersion(),
      dataDir: paths.data,
      ...(await reconcileOnce())
    }),
    'app:openExternal': ({ url }) => {
      if (!/^https:\/\//.test(url)) throw new TaskError('invalid_url')
      return shell.openExternal(url)
    },
    'app:openDataDir': () => shell.openPath(paths.data),
    'app:wipeData': async () => {
      await shutdown()
      for (const d of [paths.data, paths.config, paths.cache]) rmSync(d, { recursive: true, force: true })
      app.relaunch()
      app.exit(0)
    },
    'app:copyText': ({ text }) => clipboard.writeText(text),
    'app:trayStatus': async () => ({ host: await hasTrayHost() }),
    'app:visibleTask': ({ taskId, focused }) => {
      visibleTask = taskId
      windowFocused = focused
    },
    'window:control': ({ action }) => {
      if (!win || win.isDestroyed()) return
      if (action === 'close') win.close()
      else if (action === 'minimize') win.minimize()
      else if (win.isFullScreen()) win.setFullScreen(false)
      else if (win.isMaximized()) win.unmaximize()
      else win.maximize()
    },
    'window:state': () => ({ focused: !!win?.isFocused(), maximized: !!win && (win.isMaximized() || win.isFullScreen()) }),
    'app:retryShellEnv': async () => {
      shellEnvPromise = loadShellEnv()
      const r = await shellEnvPromise
      return { ok: r.ok, error: r.error }
    },
    'settings:update': (patch) => {
      try {
        const next = settings.update(patch as Partial<Settings>)
        for (const cb of settingsListeners) cb()
        return next
      } catch {
        throw new TaskError('invalid_input')
      }
    },
    'secrets:set': async ({ name, value }) => {
      const where = secrets.set(name, value.trim())
      if (name === 'openrouter' && process.env.AKARI_E2E !== '1') {
        // Validación de la key contra OpenRouter (tráfico permitido: consulta de gasto/estado).
        const ok = await fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${value.trim()}` }, signal: AbortSignal.timeout(15_000) })
          .then((r) => r.ok)
          .catch(() => null)
        return { where, valid: ok }
      }
      return { where, valid: null }
    },
    'secrets:delete': ({ name }) => secrets.delete(name),
    'secrets:status': () => ({ openrouter: secrets.has('openrouter'), anthropic: secrets.has('anthropic'), canPersist: secrets.canPersist() }),
    'tools:check': async () => {
      await shellEnvPromise
      return checkTools(
        { claude: await launcher.envFor('claude'), codex: await launcher.envFor('codex'), google: await launcher.envFor('google'), base: await baseEnv() },
        settings.get().editor
      )
    },
    'tools:editors': async () => availableEditors((await baseEnv()).PATH),
    'project:pick': async () => {
      if (process.env.AKARI_E2E === '1' && process.env.AKARI_E2E_PICK) return process.env.AKARI_E2E_PICK
      const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'] })
      return r.canceled ? null : (r.filePaths[0] ?? null)
    },
    'project:inspect': async ({ path }) => {
      if (!existsSync(path)) throw new TaskError('folder_missing', path)
      const info = await tasks.inspectFolder(path)
      return { ...info, preview: info.commits ? null : await previewInit(path) }
    },
    'project:init': async ({ path }) => {
      await initRepo(path)
      return tasks.addProject(path)
    },
    'project:add': ({ path }) => tasks.addProject(path),
    'project:addFolder': ({ path }) => tasks.addFolder(path),
    'project:relocate': async ({ projectId }) => {
      const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory'] })
      const path = r.filePaths[0]
      if (r.canceled || !path) return null
      if (!(await isRepo(path))) throw new TaskError('not_repo')
      store.updateProjectPath(projectId, path)
      await tasks.reconcile()
      return store.getProject(projectId)
    },
    'project:branches': async ({ projectId }) => {
      const p = store.getProject(projectId)
      if (!p) throw new TaskError('project_not_found')
      const r = await git(p.path, ['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes'])
      return r.stdout.split('\n').filter((b) => b && !b.endsWith('/HEAD') && !b.startsWith('tarea/'))
    },
    'project:commands': ({ projectId }) => tasks.projectCommands(projectId),
    'task:create': async (input) => {
      let issue: { number: number; url: string; title: string } | null = null
      // El bot sale de un `@nombre` que escribió la persona: nunca del cuerpo de un issue.
      const assigned = bots.resolve(input.goal, input.projectId)
      let goal = assigned.goal
      if (input.issueNumber) {
        const p = store.getProject(input.projectId)
        if (!p) throw new TaskError('project_not_found')
        const full = await gh.issueBody(p.path, input.issueNumber)
        issue = { number: input.issueNumber, url: full.url, title: full.title }
        goal = goalFromIssue({ number: input.issueNumber, ...full })
      }
      if (input.model.provider === 'openrouter' && !secrets.has('openrouter')) throw new TaskError('no_openrouter_key')
      settings.update({ lastModel: input.model })
      const adopted = input.images?.length ? attachments.adopt(input.id, input.images) : []
      return tasks.create({ id: input.id, projectId: input.projectId, goal, model: input.model, baseRef: input.baseRef, issue, images: adopted, botId: assigned.botId })
    },
    'task:list': () => store.listTasks(),
    'task:messages': ({ taskId }) => store.listMessages(taskId),
    'task:send': ({ taskId, text, images }) => tasks.sendMessage(taskId, text, images?.length ? attachments.adopt(taskId, images) : []),
    // Terminal de Claude: la ruta se pega como lo haría arrastrar el archivo; Claude Code la adjunta.
    'task:pasteImages': ({ taskId, images }) => {
      const paths = attachments.adopt(taskId, images)
      tasks.session(taskId)?.write(`\x1b[200~${paths.join(' ')} \x1b[201~`)
    },
    'attachments:save': ({ name, mime, data }) => attachments.save(name, mime, data),
    'task:respond': ({ taskId, requestId, decision }) => tasks.respond(taskId, requestId, decision),
    'task:stop': ({ taskId }) => tasks.stop(taskId),
    'task:resume': ({ taskId }) => tasks.resume(taskId),
    'task:startPrepared': ({ taskId }) => tasks.startPrepared(taskId),
    'task:restartWithSummary': ({ taskId }) => tasks.restartWithSummary(taskId),
    'task:reset': ({ taskId }) => tasks.resetStatus(taskId),
    'task:switchModel': ({ taskId, model }) => {
      if (model.provider === 'openrouter' && !secrets.has('openrouter')) throw new TaskError('no_openrouter_key')
      return tasks.switchModel(taskId, model)
    },
    'task:review': ({ taskId, ignoreWs }) => tasks.review(taskId, ignoreWs),
    'task:acceptMerge': ({ taskId, confirmBranch, noVerify }) => {
      flows?.mustBeSettled(taskId)
      return tasks.acceptMerge(taskId, { confirmBranch, noVerify })
    },
    'task:acceptPr': ({ taskId, noVerify }) => {
      flows?.mustBeSettled(taskId)
      return tasks.acceptPr(taskId, { noVerify })
    },
    'task:discardInfo': ({ taskId }) => tasks.discardInfo(taskId),
    'task:discard': ({ taskId }) => tasks.discard(taskId),
    'task:resolveConflicts': ({ taskId }) => tasks.resolveConflictsWithAgent(taskId),
    'task:manualMerge': async ({ taskId }) => openEditor(await tasks.startManualMerge(taskId)),
    'task:approveSetup': ({ taskId }) => tasks.approveSetup(taskId),
    'task:retrySetup': ({ taskId }) => tasks.retrySetup(taskId),
    'task:startAnyway': ({ taskId }) => tasks.startAnyway(taskId),
    'task:changes': ({ taskId }) => tasks.refreshChanges(taskId),
    'task:transcript': ({ taskId }) => store.getTranscript(taskId),
    'task:openEditor': ({ taskId }) => {
      const x = mustTask(taskId)
      return openEditor(FINAL_STATUSES.includes(x.status) ? projectOf(x).path : x.worktreePath)
    },
    'task:openFolder': ({ taskId }) => {
      const x = mustTask(taskId)
      return shell.openPath(existsSync(x.worktreePath) ? x.worktreePath : projectOf(x).path)
    },
    'task:killOrphans': ({ taskId, pids }) => tasks.killPids(pids, mustTask(taskId).worktreePath),
    'task:recreate': ({ taskId }) => tasks.recreateWorktree(taskId),
    'task:diagnostics': async ({ taskId }) => {
      const x = mustTask(taskId)
      const env = await launcher.envFor(x.provider)
      return log.redact(
        [
          `Akari Dev ${app.getVersion()} · ${process.platform} ${process.arch}`,
          `tarea ${x.id} · ${x.provider} ${x.model ?? 'predeterminado'} ${x.effort ?? ''} · estado ${x.status} · agente ${x.agentVersion ?? '?'}`,
          `rama ${x.branch} · worktree ${x.worktreePath}`,
          `error ${JSON.stringify(x.error)}`,
          '--- entorno del agente (valores secretos ocultos)',
          describeEnv(env, secrets.values())
        ].join('\n')
      )
    },
    'worktree:removeStray': ({ path }) => tasks.removeStrayWorktree(path),
    'term:attach': ({ id }) => tasks.session(id)?.buffer() ?? terminals.buffer(id) ?? null,
    'term:input': ({ id, data }) => {
      if (!terminals.write(id, data)) tasks.session(id)?.write(data)
    },
    'term:resize': ({ id, cols, rows }) => {
      if (!terminals.resize(id, cols, rows)) tasks.session(id)?.resize(cols, rows)
    },
    'login:open': async ({ tool }) => {
      const id = `login:${tool}`
      const env = await launcher.envFor(tool === 'codex' ? 'codex' : tool === 'agy' ? 'google' : 'claude')
      const bin = whichAll(tool, env.PATH)[0]
      if (!bin) throw new TaskError('binary_missing', tool)
      const args = tool === 'claude' || tool === 'agy' ? [] : tool === 'codex' ? ['login'] : ['auth', 'login']
      const cwd = join(paths.data, 'login')
      mkdirSync(cwd, { recursive: true })
      terminals.open(id, bin, args, cwd, env)
      return id
    },
    'login:close': ({ tool }) => terminals.close(`login:${tool}`),
    'models:list': ({ refresh }) => models.list(refresh),
    'gh:issues': async ({ projectId }) => {
      const p = store.getProject(projectId)
      if (!p) throw new TaskError('project_not_found')
      return gh.issues(p.path)
    },
    'usage:get': ({ provider, refresh }) => usage.get(provider, refresh),
    'usage:budget': async () => {
      const s = settings.get()
      return {
        monthUsd: await usage.monthSpend(),
        budgetUsd: s.monthlyBudgetUsd,
        overridden: s.budgetOverrideMonth === monthOf(),
        byProvider: store.usageByProvider(monthOf())
      }
    },
    'budget:allowThisMonth': () => settings.update({ budgetOverrideMonth: monthOf() }),
    'skills:catalog': ({ query }) => skills.catalog(query),
    'skills:installed': () => skills.installed(),
    'skills:preview': ({ source, path }) => skills.preview(source, path),
    'skills:commands': async ({ projectId }) => {
      const p = projectId ? store.getProject(projectId) : undefined
      return listSlashCommands([...(p ? [{ dir: join(p.path, '.claude'), scope: 'project' as const }] : []), { dir: claudeUserDir(await baseEnv()), scope: 'user' }])
    },
    'skills:previewBundle': ({ source }) => skills.previewBundle(source),
    'skills:install': ({ previewId, setup }) => skills.install(previewId, setup),
    'skills:installTool': ({ tool }) => skills.installTool(tool),
    'skills:uninstall': ({ name }) => skills.uninstall(name),
    'skills:create': (a) => skills.create(a),
    'skills:own': ({ name }) => skills.own(name),
    'skills:edit': (a) => skills.edit(a),
    'skills:toggle': ({ name, enabled }) => skills.toggle(name, enabled),
    'procedures:list': ({ botId }) => procedures.list(botId),
    'procedures:save': (p) => {
      const saved = procedures.save(p)
      send('bots:changed', null)
      return saved
    },
    'procedures:delete': ({ id }) => {
      procedures.remove(id)
      routines.forgetProcedure(id)
      send('routines:changed', null)
      send('bots:changed', null)
    },
    'procedures:start': ({ images, id, ...input }) => {
      // Idempotente por id de cliente; las imágenes del primer paso van a la carpeta de la tarea.
      const existing = store.getTask(id)
      if (existing) return existing
      return procedures.start({ ...input, id, images: images?.length ? attachments.adopt(id, images) : [] })
    },
    'procedures:continue': ({ taskId }) => procedures.continue(taskId),
    'procedures:stop': ({ taskId }) => procedures.stop(taskId),
    'procedures:status': ({ taskId }) => procedures.status(taskId),
    'migration:report': () => JSON.parse(store.getKv(REPORT_KEY) ?? 'null'),
    'flows:list': () => flows!.list(),
    'flows:save': (f) => flows!.save(f),
    'flows:delete': ({ id }) => flows!.remove(id),
    'flows:run': ({ id, flowId, projectId, goal }) => flows!.run({ id, flowId, projectId, goal }),
    'flows:status': ({ taskId }) => flows!.status(taskId),
    'flows:act': ({ taskId, ...a }) => flows!.act(taskId, a),
    'flows:factory': () => flows!.factory(),
    'flows:addFactory': ({ key }) => {
      const f = flows!.addFactory(key)
      send('bots:changed', null)
      return f
    },
    'flows:export': async ({ id }) => {
      const out = await flowFiles.export(id)
      const path =
        process.env.AKARI_E2E === '1' && process.env.AKARI_E2E_EXPORT
          ? process.env.AKARI_E2E_EXPORT
          : (await dialog.showSaveDialog(win!, { defaultPath: out.filename, filters: [{ name: 'Markdown', extensions: ['md'] }] })).filePath
      if (!path) return null
      writeFileSync(path, out.markdown)
      return { path, redactions: out.redactions }
    },
    'flows:importPick': async () => {
      const path =
        process.env.AKARI_E2E === '1' && process.env.AKARI_E2E_IMPORT
          ? process.env.AKARI_E2E_IMPORT
          : (await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'Markdown', extensions: ['md'] }] })).filePaths[0]
      if (!path) return null
      return flowFiles.preview(readFileSync(path, 'utf8'), path)
    },
    'flows:importInstall': ({ previewId, projectId }) => {
      const f = flowFiles.install(previewId, projectId)
      send('bots:changed', null)
      return f
    },
    'flows:switchModel': ({ taskId, model }) => {
      if (model.provider === 'openrouter' && !secrets.has('openrouter')) throw new TaskError('no_openrouter_key')
      return flows!.switchModel(taskId, model)
    },
    'bots:list': () => bots.list(),
    'bots:save': (b) => {
      const saved = bots.save(b)
      send('bots:changed', null)
      return saved
    },
    'bots:setPaused': ({ id, paused }) => {
      const b = bots.setPaused(id, paused)
      send('bots:changed', null)
      return b
    },
    'bots:templates': () => TEMPLATES.map((t) => ({ id: t.id, icon: t.icon, autonomy: t.autonomy, name: t[lang()].name, description: t[lang()].description })),
    'bots:fromTemplate': ({ templateId, projectId }) => {
      const b = bots.fromTemplate(templateId, lang(), projectId)
      send('bots:changed', null)
      return b
    },
    'bots:draft': async ({ description }) => {
      const key = secrets.get('openrouter')
      if (key) {
        // e2e: respuesta fija en lugar de la red.
        const fetchImpl = process.env.AKARI_E2E === '1' && process.env.AKARI_E2E_DRAFT ? async () => new Response(readFileSync(process.env.AKARI_E2E_DRAFT!, 'utf8')) : undefined
        const r = await draftWithModel(description, key, settings.get().summaryModel, lang(), fetchImpl as typeof fetch | undefined)
        if (r) {
          if (r.costUsd > 0) store.addSpend(null, 'openrouter', r.costUsd, null)
          return r.draft
        }
      }
      return draftFromTemplate(description, lang())
    },
    'bots:export': async ({ id }) => {
      const out = await botFiles.export(id)
      const path =
        process.env.AKARI_E2E === '1' && process.env.AKARI_E2E_EXPORT
          ? process.env.AKARI_E2E_EXPORT
          : (await dialog.showSaveDialog(win!, { defaultPath: out.filename, filters: [{ name: 'Markdown', extensions: ['md'] }] })).filePath
      if (!path) return null
      writeFileSync(path, out.markdown)
      return { path, redactions: out.redactions }
    },
    'bots:importPick': async () => {
      const path =
        process.env.AKARI_E2E === '1' && process.env.AKARI_E2E_IMPORT
          ? process.env.AKARI_E2E_IMPORT
          : (await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'Markdown', extensions: ['md'] }] })).filePaths[0]
      if (!path) return null
      return botFiles.preview(readFileSync(path, 'utf8'), path)
    },
    'bots:importInstall': ({ previewId, projectId }) => {
      const b = botFiles.install(previewId, projectId)
      send('bots:changed', null)
      return b
    },
    'bots:approve': async ({ id, ...grant }) => {
      const b = await botFiles.approve(id, grant)
      send('bots:changed', null)
      return b
    },
    'bots:audit': ({ id }) => botFiles.audit(id),
    'connectors:list': () => botFiles.connectorNames(),
    // "Probar ahora": una tarea de prueba en solo lectura; no cambia nada y deja un informe en la Revisión.
    'bots:test': ({ id, projectId }) => {
      const b = bots.list().find((x) => x.id === id)
      if (!b) throw new TaskError('bot_not_found')
      const s = settings.get()
      const model = b.suggested ?? (s.newTaskModel === 'fixed' ? s.defaultModel : s.lastModel)
      if (model.provider === 'openrouter' && !secrets.has('openrouter')) throw new TaskError('no_openrouter_key')
      return tasks.create({ projectId, goal: t(lang(), 'bots.testGoal'), model, botId: id, readOnly: true })
    },
    'bots:pauseAll': ({ paused }) => {
      bots.pauseAll(paused)
      send('bots:changed', null)
    },
    'bots:setTrigger': ({ botId, trigger }) => {
      const r = routines.setBotTrigger(botId, trigger)
      send('bots:changed', null)
      return r
    },
    'routines:missed': () => routines.missed(),
    'routines:resolveMissed': ({ routineId, action }) => routines.resolveMissed(routineId, action),
    'learnings:list': (f) => learnings.list(f),
    'learnings:accept': ({ id, newText }) => {
      const l = learnings.accept(id, newText)
      send('bots:changed', null)
      return l
    },
    'learnings:dismiss': ({ id }) => learnings.dismiss(id),
    'learnings:undo': ({ id }) => {
      const l = learnings.undo(id)
      send('bots:changed', null)
      return l
    },
    'memory:view': ({ projectId }) => memory.view(projectId),
    'memory:edit': ({ target, projectId, botId, text }) => {
      memory.edit(target, projectId, botId, text)
      return true
    },
    'memory:changes': (f) => memory.list(f),
    'memory:accept': ({ id, newText }) => memory.accept(id, newText),
    'memory:dismiss': ({ id }) => memory.dismiss(id),
    'memory:undo': ({ id }) => memory.undo(id),
    'memory:seen': ({ projectId, ids }) => memory.seen(projectId, ids),
    'memory:openFolder': ({ projectId }) => shell.openPath(memory.folder(projectId)),
    'bots:delete': ({ id }) => {
      bots.remove(id)
      send('bots:changed', null)
    },
    'routines:list': () => routines.list(),
    'routines:save': (r) => routines.save(r),
    'routines:delete': ({ id }) => routines.remove(id)
  }

  let reconciled: Promise<{ strayWorktrees: string[]; shellEnvOk: boolean | null }> | null = null
  function reconcileOnce() {
    reconciled ??= tasks.reconcile().then((r) => {
      flows?.reconcile()
      return { ...r, shellEnvOk: shellEnv ? shellEnv.ok : null }
    })
    return reconciled
  }

  async function shutdown(): Promise<void> {
    clearInterval(routineTimer)
    await tasks.shutdown()
    await terminals.closeAll()
    await hooks.stop().catch(() => undefined)
    store.close()
  }

  return {
    paths, settings, secrets, log, store, tasks, hooks, terminals, handlers, send, lang, shutdown,
    onSettings: (cb) => void settingsListeners.push(cb),
    pauseAllBots: (paused) => handlers['bots:pauseAll']({ paused }),
    setWindow(w) {
      win = w
      updateBadge()
    }
  }
}
