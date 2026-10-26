import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBots } from '../src/main/bots'
import { createMemory, type BotMemory } from '../src/main/botMemory'
import { createLearnings } from '../src/main/botLearning'
import { Store } from '../src/main/db'
import { createMemoryFiles } from '../src/main/memoryFiles'
import { TaskManager, type Launcher, type TaskEvents } from '../src/main/tasks'
import type { AgentCallbacks, AgentSession } from '../src/main/agents/types'
import type { Task } from '../src/shared/types'
import type { Settings } from '../src/shared/settings'

export const tmp = (p = 'akari-test-') => mkdtempSync(join(tmpdir(), p))
/** Modelo de OpenRouter para tests (corren con un lanzador simulado). */
export const OR = { provider: 'openrouter', model: 'x/modelo', effort: null } as const

export function sh(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
  }).trim()
}

export function makeRepo(): string {
  const dir = tmp('akari-repo-')
  sh(dir, 'init', '-q', '-b', 'main')
  sh(dir, 'config', 'user.name', 't')
  sh(dir, 'config', 'user.email', 't@t')
  writeFileSync(join(dir, 'README.md'), '# demo\n')
  writeFileSync(join(dir, 'app.ts'), 'export const a = 1\n')
  sh(dir, 'add', '-A')
  sh(dir, 'commit', '-q', '-m', 'init')
  return dir
}

/** Agente simulado: escribe un archivo en el worktree y termina el turno. */
export type MockScript = (task: Task, cb: AgentCallbacks, prompt: string) => void | Promise<void>

export function mockLauncher(script: MockScript, lateExit = false): Launcher & { launched: string[] } {
  const launched: string[] = []
  return {
    launched,
    async launch(task, prompt, _resume, cb): Promise<AgentSession> {
      launched.push(task.id)
      let alive = true
      setTimeout(() => void script(task, cb, prompt), 10)
      return {
        kind: 'chat',
        pid: null,
        send: (text) => void script(task, cb, text),
        respond() {},
        write() {},
        resize() {},
        buffer: () => '',
        lastActivity: () => Date.now(),
        async stop() {
          // lateExit: el proceso avisa que terminó un rato después (como un pty real).
          if (alive) {
            const fire = () => cb.signal({ type: 'exit', code: 0, signal: null })
            if (lateExit) setTimeout(fire, 30)
            else fire()
          }
          alive = false
        }
      }
    },
    async scriptEnv(extra) {
      return { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...extra }
    }
  }
}

export function setup(script: MockScript, opts: Partial<Pick<Settings, 'onNoQuota' | 'fallbackModel'>> & { lateExit?: boolean; memory?: BotMemory; guide?: 'guided' | 'standard' | 'expert'; budget?: { check(t: Pick<Task, 'provider'>): Promise<void> } } = {}) {
  const data = tmp('akari-data-')
  const store = new Store(join(data, 'db.sqlite'))
  const seen: Task[] = []
  const events: TaskEvents = {
    task: (t) => seen.push(t),
    entry() {},
    data() {},
    changes() {},
    attention() {},
    stale() {}
  }
  const launcher = mockLauncher(script, opts.lateExit)
  /** Bots que se pausaron por tope (el aviso que la app muestra al usuario). */
  const pausedLog: string[] = []
  const learnings = createLearnings({ store, guide: () => opts.guide ?? 'standard' })
  const memory = createMemory({ store, files: createMemoryFiles(join(data, 'memoria')) })
  const bots = createBots({
    store,
    memory: opts.memory ?? memory,
    paused: (b) => pausedLog.push(b.name),
    learn: (t) => {
      const text = store.listMessages(t.id).filter((m) => m.kind === 'assistant').at(-1)?.text
      if (!t.botId || !text) return
      learnings.propose(t.botId, t.id, text)
      memory.propose(t.botId, t.id, text)
    }
  })
  const make = () => new TaskManager({
    store,
    bots,
    worktreeRoot: join(data, 'worktrees'),
    overridesDir: join(data, 'overrides'),
    launcher,
    budget: opts.budget,
    events,
    summarizer: { summarize: async () => null },
    gh: { authOk: async () => false, createPr: async () => ({ ok: false }) },
    settings: () => ({ mergeStrategy: 'merge', inactivityMinutes: 10, onNoQuota: 'ask', fallbackModel: null, ...opts })
  })
  const tm = make()
  /** Otra instancia sobre la misma base: simula reabrir la app. */
  return { tm, store, seen, data, launcher, restart: make, bots, pausedLog, learnings, memory }
}

export async function waitFor(fn: () => boolean, ms = 5000): Promise<void> {
  const until = Date.now() + ms
  while (!fn()) {
    if (Date.now() > until) throw new Error('timeout esperando condición')
    await new Promise((r) => setTimeout(r, 20))
  }
}
