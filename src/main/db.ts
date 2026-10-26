import { copyFileSync, existsSync } from 'node:fs'
import Database from 'better-sqlite3'
import type { AuditEntry, Bot, BotLearning, BotPending } from '../shared/bots'
import type { Flow, FlowRun } from '../shared/flows'
import type { MemoryChange, MemoryTarget } from '../shared/memory'
import { migrateRoutinesToBots } from './botMigration'
import { migrateToProcedures, revertV10 } from './flowMigration'
import { FINAL_STATUSES, type ChatEntry, type Procedure, type ProcedureStep, type Project, type Provider, type Routine, type Task, type TaskStatus } from '../shared/types'

type ProcedureRunState = { name: string; steps: ProcedureStep[]; results: string[] }

// Spec: datos-locales.md. Solo el proceso principal escribe (FR-002).

export const MIGRATIONS: string[] = [
  `CREATE TABLE projects (
     id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL, default_branch TEXT,
     setup_hash TEXT, created_at INTEGER NOT NULL);
   CREATE TABLE tasks (
     id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     title TEXT NOT NULL, goal TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL, prev_status TEXT,
     branch TEXT NOT NULL, worktree_path TEXT NOT NULL, base_ref TEXT NOT NULL, base_commit TEXT NOT NULL,
     session_id TEXT NOT NULL, agent_session_id TEXT, agent_version TEXT,
     recipe_id TEXT, recipe_step INTEGER, recipe_run_id TEXT,
     issue_number INTEGER, issue_url TEXT, summary TEXT, pr_url TEXT, merge_commit TEXT,
     error_json TEXT, pending_json TEXT, approximate INTEGER NOT NULL DEFAULT 0, cost_usd REAL NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
   CREATE INDEX tasks_project ON tasks(project_id, updated_at);
   CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
     entry_id TEXT NOT NULL, entry_json TEXT NOT NULL, ts INTEGER NOT NULL, UNIQUE(task_id, entry_id));
   CREATE TABLE transcripts (task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE, text TEXT NOT NULL);
   CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
     status TEXT NOT NULL, mode TEXT NOT NULL, ts INTEGER NOT NULL);
   CREATE TABLE spend (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT, mode TEXT NOT NULL, cost_usd REAL NOT NULL,
     day TEXT NOT NULL, tokens INTEGER);
   CREATE TABLE recipes (id TEXT PRIMARY KEY, name TEXT NOT NULL, builtin INTEGER NOT NULL, graph_json TEXT NOT NULL);
   CREATE TABLE recipe_runs (id TEXT PRIMARY KEY, recipe_id TEXT NOT NULL, project_id TEXT NOT NULL, goal TEXT NOT NULL,
     step INTEGER NOT NULL, status TEXT NOT NULL, results_json TEXT NOT NULL, created_at INTEGER NOT NULL);
   CREATE TABLE skills (name TEXT PRIMARY KEY, origin TEXT NOT NULL, revision TEXT, target TEXT NOT NULL,
     enabled INTEGER NOT NULL DEFAULT 1, content_hash TEXT NOT NULL, installed_at INTEGER NOT NULL);`,
  // v2: los "modos" pasan a ser proveedor + modelo + esfuerzo por tarea.
  `ALTER TABLE tasks RENAME COLUMN mode TO provider;
   ALTER TABLE tasks ADD COLUMN model TEXT;
   ALTER TABLE tasks ADD COLUMN effort TEXT;
   ALTER TABLE events RENAME COLUMN mode TO provider;
   ALTER TABLE spend RENAME COLUMN mode TO provider;
   UPDATE tasks SET model = 'minimax/minimax-m3' WHERE provider = 'economic';
   UPDATE tasks SET provider = CASE provider WHEN 'quality' THEN 'claude' WHEN 'economic' THEN 'openrouter' WHEN 'second' THEN 'codex' ELSE 'anthropic' END;
   UPDATE events SET provider = CASE provider WHEN 'quality' THEN 'claude' WHEN 'economic' THEN 'openrouter' WHEN 'second' THEN 'codex' ELSE 'anthropic' END;
   UPDATE spend SET provider = CASE provider WHEN 'quality' THEN 'claude' WHEN 'economic' THEN 'openrouter' WHEN 'second' THEN 'codex' ELSE 'anthropic' END;`,
  // v3: rutinas (recetas programadas). `depth` limita las cadenas "después de".
  `CREATE TABLE routines (
     id TEXT PRIMARY KEY, recipe_id TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     goal TEXT NOT NULL, trigger_json TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, last_run_at INTEGER, last_error TEXT);
   ALTER TABLE recipe_runs ADD COLUMN routine_id TEXT;
   ALTER TABLE recipe_runs ADD COLUMN depth INTEGER NOT NULL DEFAULT 0;`,
  // v4: cómo deshacer el paso de dependencias de una habilidad ("pipx:paquete"), para desinstalarlo con ella.
  `ALTER TABLE skills ADD COLUMN undo TEXT;`,
  // v5: bots. La rutina pasa a ser el disparador opcional de un bot; la receta puede ser de un bot.
  `CREATE TABLE bots (
     id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, icon TEXT NOT NULL,
     description TEXT NOT NULL, base_prompt TEXT NOT NULL, suggested_json TEXT, autonomy TEXT NOT NULL, expert_json TEXT NOT NULL,
     skills_json TEXT NOT NULL, connectors_json TEXT NOT NULL, monthly_cap_usd REAL, codex_runs_cap INTEGER,
     paused INTEGER NOT NULL DEFAULT 0, paused_reason TEXT, origin TEXT NOT NULL, approved INTEGER NOT NULL DEFAULT 1,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
   ALTER TABLE recipes ADD COLUMN bot_id TEXT;
   ALTER TABLE routines ADD COLUMN bot_id TEXT;
   ALTER TABLE tasks ADD COLUMN bot_id TEXT;
   ALTER TABLE tasks ADD COLUMN bot_snapshot_json TEXT;
   ALTER TABLE tasks ADD COLUMN origin TEXT NOT NULL DEFAULT 'manual';`,
  // v6: carpetas sin git (solo bots) y tareas que trabajan sobre una copia.
  `ALTER TABLE projects ADD COLUMN kind TEXT NOT NULL DEFAULT 'git';
   ALTER TABLE tasks ADD COLUMN workdir_kind TEXT NOT NULL DEFAULT 'worktree';`,
  // v7: lo que pide un bot importado hasta que se aprueba, y el registro de auditoría de bots.
  `ALTER TABLE bots ADD COLUMN pending_json TEXT;
   CREATE TABLE bot_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id TEXT, ts INTEGER NOT NULL, action TEXT NOT NULL, source TEXT NOT NULL, detail TEXT NOT NULL);`,
  // v8: estado del sondeo de GitHub por disparador, primer mensaje de las tareas "preparadas", último latido de la app
  // (para detectar ejecuciones perdidas) y ajustes propuestos al prompt base ("Aprendizajes").
  `ALTER TABLE routines ADD COLUMN state_json TEXT;
   ALTER TABLE tasks ADD COLUMN first_prompt TEXT;
   CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE bot_learnings (id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE, task_id TEXT,
     old_text TEXT NOT NULL, new_text TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL);`,
  // v9: de dónde se instaló cada habilidad (enlace de GitHub a su carpeta): al importar un bot se recomienda esa misma.
  `ALTER TABLE skills ADD COLUMN source TEXT;`,
  // v10: las recetas pasan a ser procedimientos de un bot; flujos de trabajo (etapas = bot + procedimiento) y sus ejecuciones.
  `ALTER TABLE recipes RENAME TO procedures;
   ALTER TABLE procedures RENAME COLUMN graph_json TO steps_json;
   ALTER TABLE recipe_runs RENAME TO procedure_runs;
   ALTER TABLE procedure_runs RENAME COLUMN recipe_id TO procedure_id;
   ALTER TABLE tasks RENAME COLUMN recipe_id TO procedure_id;
   ALTER TABLE tasks RENAME COLUMN recipe_step TO procedure_step;
   ALTER TABLE tasks RENAME COLUMN recipe_run_id TO procedure_run_id;
   ALTER TABLE routines RENAME COLUMN recipe_id TO procedure_id;
   ALTER TABLE procedures ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE tasks ADD COLUMN flow_run_id TEXT;
   ALTER TABLE tasks ADD COLUMN flow_stage INTEGER;
   CREATE TABLE flows (id TEXT PRIMARY KEY, name TEXT NOT NULL, def_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
   CREATE TABLE flow_runs (id TEXT PRIMARY KEY, flow_id TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     task_id TEXT NOT NULL, status TEXT NOT NULL, state_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);`,
  // v11: cambios a la memoria de los bots. La memoria vive en archivos (memoryFiles.ts); acá queda qué se propuso, qué se
  // aplicó y el texto de antes y después para deshacer.
  `CREATE TABLE memory_changes (id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id TEXT REFERENCES bots(id) ON DELETE CASCADE,
     task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
     project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, target TEXT, op_json TEXT, before_text TEXT, after_text TEXT,
     status TEXT NOT NULL, reason TEXT, created_at INTEGER NOT NULL, seen_at INTEGER);`
]

/** Pasos de datos que corren dentro de la transacción de una migración (índice = versión que se alcanza − 1). */
const DATA_STEPS: Record<number, (db: Database.Database) => void> = { 4: migrateRoutinesToBots, 9: migrateToProcedures }

export class FutureDatabaseError extends Error {}

/** Deshace la migración v10 (y la v11, que va encima) de una base cerrada, con respaldo previo. true si había algo que deshacer. */
export function revertFlowsFile(file: string): boolean {
  if (!existsSync(file)) return false
  const db = new Database(file)
  try {
    const version = db.pragma('user_version', { simple: true }) as number
    if (version !== 10 && version !== 11) return false
    db.pragma('wal_checkpoint(TRUNCATE)')
    copyFileSync(file, `${file}.v${version}.bak`)
    // v11 solo agrega el registro de cambios de memoria: los archivos de memoria no se tocan.
    if (version === 11)
      db.transaction(() => {
        db.exec('DROP TABLE memory_changes')
        db.pragma('user_version = 10')
      })()
    revertV10(db)
    return true
  } finally {
    db.close()
  }
}

const TRANSCRIPT_MAX = 1024 * 1024

type Row = Record<string, unknown>

function toTask(r: Row): Task {
  return {
    id: r.id as string,
    projectId: r.project_id as string,
    title: r.title as string,
    goal: r.goal as string,
    provider: r.provider as Provider,
    model: (r.model as string) ?? null,
    effort: (r.effort as string) ?? null,
    status: r.status as TaskStatus,
    branch: r.branch as string,
    worktreePath: r.worktree_path as string,
    baseRef: r.base_ref as string,
    baseCommit: r.base_commit as string,
    sessionId: r.session_id as string,
    agentSessionId: (r.agent_session_id as string) ?? null,
    agentVersion: (r.agent_version as string) ?? null,
    procedureId: (r.procedure_id as string) ?? null,
    procedureStep: (r.procedure_step as number) ?? null,
    issueNumber: (r.issue_number as number) ?? null,
    issueUrl: (r.issue_url as string) ?? null,
    summary: (r.summary as string) ?? null,
    prUrl: (r.pr_url as string) ?? null,
    mergeCommit: (r.merge_commit as string) ?? null,
    error: r.error_json ? JSON.parse(r.error_json as string) : null,
    pendingApproval: r.pending_json ? JSON.parse(r.pending_json as string) : null,
    approximate: !!r.approximate,
    costUsd: (r.cost_usd as number) ?? 0,
    botId: (r.bot_id as string) ?? null,
    botSnapshot: r.bot_snapshot_json ? JSON.parse(r.bot_snapshot_json as string) : null,
    origin: r.origin === 'trigger' ? 'trigger' : 'manual',
    workdirKind: r.workdir_kind === 'copy' ? 'copy' : 'worktree',
    flowRunId: (r.flow_run_id as string) ?? null,
    flowStage: (r.flow_stage as number) ?? null,
    createdAt: r.created_at as number,
    updatedAt: r.updated_at as number
  }
}

const TASK_COLS: Record<keyof Task, string> = {
  id: 'id', projectId: 'project_id', title: 'title', goal: 'goal', provider: 'provider', model: 'model', effort: 'effort', status: 'status', branch: 'branch',
  worktreePath: 'worktree_path', baseRef: 'base_ref', baseCommit: 'base_commit', sessionId: 'session_id',
  agentSessionId: 'agent_session_id', agentVersion: 'agent_version', procedureId: 'procedure_id', procedureStep: 'procedure_step',
  issueNumber: 'issue_number', issueUrl: 'issue_url', summary: 'summary', prUrl: 'pr_url', mergeCommit: 'merge_commit',
  error: 'error_json', pendingApproval: 'pending_json', approximate: 'approximate', costUsd: 'cost_usd',
  botId: 'bot_id', botSnapshot: 'bot_snapshot_json', origin: 'origin', workdirKind: 'workdir_kind', flowRunId: 'flow_run_id', flowStage: 'flow_stage',
  createdAt: 'created_at', updatedAt: 'updated_at'
}

function toColumn(key: keyof Task, value: unknown): unknown {
  if (key === 'error' || key === 'pendingApproval' || key === 'botSnapshot') return value == null ? null : JSON.stringify(value)
  if (key === 'approximate') return value ? 1 : 0
  return value ?? null
}

export class Store {
  readonly db: Database.Database

  constructor(file: string) {
    this.db = new Database(file)
    this.db.pragma('journal_mode = WAL')
    this.db.pragma('foreign_keys = ON')
    this.migrate(file)
    this.patchV11()
  }

  /**
   * `seen_at` se sumó a la v11 después de que bases de desarrollo de esta rama ya la tuvieran (spec FR-053): ahí falta y
   * cualquier consulta fallaría. No es una migración nueva, así que `revertFlowsFile` no cambia.
   */
  private patchV11(): void {
    const cols = this.db.pragma('table_info(memory_changes)') as { name: string }[]
    if (cols.length && !cols.some((c) => c.name === 'seen_at')) this.db.exec('ALTER TABLE memory_changes ADD COLUMN seen_at INTEGER')
  }

  private migrate(file: string): void {
    const version = this.db.pragma('user_version', { simple: true }) as number
    if (version > MIGRATIONS.length) throw new FutureDatabaseError(String(version))
    if (version === MIGRATIONS.length) return
    if (version > 0 && existsSync(file)) {
      this.db.pragma('wal_checkpoint(TRUNCATE)')
      copyFileSync(file, `${file}.v${version}.bak`)
    }
    for (let v = version; v < MIGRATIONS.length; v++) {
      this.db.transaction(() => {
        this.db.exec(MIGRATIONS[v]!)
        DATA_STEPS[v]?.(this.db)
        this.db.pragma(`user_version = ${v + 1}`)
      })()
    }
  }

  close(): void {
    this.db.close()
  }

  // Proyectos
  listProjects(): Project[] {
    return (this.db.prepare('SELECT * FROM projects ORDER BY created_at').all() as Row[]).map((r) => ({
      id: r.id as string,
      path: r.path as string,
      name: r.name as string,
      defaultBranch: (r.default_branch as string) ?? null,
      kind: r.kind === 'folder' ? 'folder' : 'git',
      createdAt: r.created_at as number
    }))
  }
  getProject(id: string): Project | undefined {
    return this.listProjects().find((p) => p.id === id)
  }
  insertProject(p: Project): void {
    this.db
      .prepare('INSERT INTO projects (id, path, name, default_branch, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(p.id, p.path, p.name, p.defaultBranch, p.kind, p.createdAt)
  }
  updateProjectPath(id: string, path: string): void {
    this.db.prepare('UPDATE projects SET path = ? WHERE id = ?').run(path, id)
  }
  getSetupHash(id: string): string | null {
    const r = this.db.prepare('SELECT setup_hash FROM projects WHERE id = ?').get(id) as Row | undefined
    return (r?.setup_hash as string) ?? null
  }
  setSetupHash(id: string, hash: string): void {
    this.db.prepare('UPDATE projects SET setup_hash = ? WHERE id = ?').run(hash, id)
  }

  // Tareas
  insertTask(t: Task): void {
    const keys = Object.keys(TASK_COLS) as (keyof Task)[]
    this.db
      .prepare(`INSERT INTO tasks (${keys.map((k) => TASK_COLS[k]).join(',')}) VALUES (${keys.map(() => '?').join(',')})`)
      .run(...keys.map((k) => toColumn(k, t[k])))
  }
  getTask(id: string): Task | undefined {
    const r = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Row | undefined
    return r ? toTask(r) : undefined
  }
  listTasks(projectId?: string): Task[] {
    const rows = projectId
      ? this.db.prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY updated_at DESC').all(projectId)
      : this.db.prepare('SELECT * FROM tasks ORDER BY updated_at DESC').all()
    return (rows as Row[]).map(toTask)
  }
  updateTask(id: string, patch: Partial<Task>): Task {
    const keys = (Object.keys(patch) as (keyof Task)[]).filter((k) => k !== 'id')
    const now = Date.now()
    if (keys.length) {
      this.db
        .prepare(`UPDATE tasks SET ${keys.map((k) => `${TASK_COLS[k]} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
        .run(...keys.map((k) => toColumn(k, patch[k])), now, id)
    }
    if (patch.status) {
      const t = this.getTask(id)
      if (t) this.db.prepare('INSERT INTO events (task_id, status, provider, ts) VALUES (?, ?, ?, ?)').run(id, patch.status, t.provider, now)
    }
    return this.getTask(id)!
  }
  setPrevStatus(id: string, status: TaskStatus | null): void {
    this.db.prepare('UPDATE tasks SET prev_status = ? WHERE id = ?').run(status, id)
  }
  getPrevStatus(id: string): TaskStatus | null {
    const r = this.db.prepare('SELECT prev_status FROM tasks WHERE id = ?').get(id) as Row | undefined
    return (r?.prev_status as TaskStatus) ?? null
  }
  setProcedureRun(taskId: string, runId: string | null): void {
    this.db.prepare('UPDATE tasks SET procedure_run_id = ? WHERE id = ?').run(runId, taskId)
  }
  getProcedureRun(taskId: string): string | null {
    const r = this.db.prepare('SELECT procedure_run_id FROM tasks WHERE id = ?').get(taskId) as Row | undefined
    return (r?.procedure_run_id as string) ?? null
  }

  // Conversación
  upsertMessage(taskId: string, e: ChatEntry): void {
    this.db
      .prepare(
        'INSERT INTO messages (task_id, entry_id, entry_json, ts) VALUES (?, ?, ?, ?) ON CONFLICT(task_id, entry_id) DO UPDATE SET entry_json = excluded.entry_json'
      )
      .run(taskId, e.id, JSON.stringify(e), e.ts)
  }
  listMessages(taskId: string): ChatEntry[] {
    return (this.db.prepare('SELECT entry_json FROM messages WHERE task_id = ? ORDER BY id').all(taskId) as Row[]).map((r) =>
      JSON.parse(r.entry_json as string)
    )
  }
  appendTranscript(taskId: string, text: string): void {
    const cur = (this.db.prepare('SELECT text FROM transcripts WHERE task_id = ?').get(taskId) as Row | undefined)?.text as string | undefined
    const next = ((cur ?? '') + text).slice(-TRANSCRIPT_MAX)
    this.db.prepare('INSERT INTO transcripts (task_id, text) VALUES (?, ?) ON CONFLICT(task_id) DO UPDATE SET text = excluded.text').run(taskId, next)
  }
  getTranscript(taskId: string): string {
    return ((this.db.prepare('SELECT text FROM transcripts WHERE task_id = ?').get(taskId) as Row | undefined)?.text as string) ?? ''
  }

  // Gasto y uso
  addSpend(taskId: string | null, provider: Provider, costUsd: number, tokens: number | null): void {
    const day = new Date().toISOString().slice(0, 10)
    this.db.prepare('INSERT INTO spend (task_id, provider, cost_usd, day, tokens) VALUES (?, ?, ?, ?, ?)').run(taskId, provider, costUsd, day, tokens)
  }
  monthSpend(month: string, provider?: Provider): number {
    const r = (
      provider
        ? this.db.prepare('SELECT COALESCE(SUM(cost_usd), 0) AS s FROM spend WHERE substr(day, 1, 7) = ? AND provider = ?').get(month, provider)
        : this.db.prepare('SELECT COALESCE(SUM(cost_usd), 0) AS s FROM spend WHERE substr(day, 1, 7) = ?').get(month)
    ) as Row
    return r.s as number
  }
  /** Gasto del mes (YYYY-MM) de las tareas de un bot. */
  botMonthSpend(botId: string, month: string): number {
    const r = this.db.prepare('SELECT COALESCE(SUM(s.cost_usd), 0) AS s FROM spend s JOIN tasks t ON t.id = s.task_id WHERE t.bot_id = ? AND substr(s.day, 1, 7) = ?').get(botId, month) as Row
    return r.s as number
  }
  /** Tareas de un bot que arrancó su disparador en el mes con ese proveedor (ejecuciones desatendidas). */
  botTriggerRuns(botId: string, month: string, provider: Provider): number {
    const r = this.db
      .prepare("SELECT COUNT(*) AS n FROM tasks WHERE bot_id = ? AND provider = ? AND origin = 'trigger' AND strftime('%Y-%m', created_at / 1000, 'unixepoch') = ?")
      .get(botId, provider, month) as Row
    return r.n as number
  }
  usageByProvider(month: string): { provider: Provider; tasks: number; minutes: number; costUsd: number }[] {
    const tasks = this.db
      .prepare("SELECT provider, COUNT(*) AS n FROM tasks WHERE strftime('%Y-%m', created_at / 1000, 'unixepoch') = ? GROUP BY provider")
      .all(month) as Row[]
    const cost = this.db.prepare('SELECT provider, SUM(cost_usd) AS c FROM spend WHERE substr(day, 1, 7) = ? GROUP BY provider').all(month) as Row[]
    // Minutos "trabajando": suma de intervalos entre un evento working y el siguiente evento de la misma tarea.
    const ev = this.db
      .prepare("SELECT task_id, status, provider, ts FROM events WHERE strftime('%Y-%m', ts / 1000, 'unixepoch') = ? ORDER BY task_id, ts")
      .all(month) as Row[]
    const minutes = new Map<string, number>()
    for (let i = 0; i < ev.length - 1; i++) {
      const a = ev[i]!
      const b = ev[i + 1]!
      if (a.status === 'working' && a.task_id === b.task_id) {
        const m = a.provider as string
        minutes.set(m, (minutes.get(m) ?? 0) + ((b.ts as number) - (a.ts as number)) / 60000)
      }
    }
    const providers: Provider[] = ['claude', 'codex', 'google', 'openrouter', 'anthropic']
    return providers.map((provider) => ({
      provider,
      tasks: (tasks.find((t) => t.provider === provider)?.n as number) ?? 0,
      minutes: Math.round(minutes.get(provider) ?? 0),
      costUsd: (cost.find((c) => c.provider === provider)?.c as number) ?? 0
    }))
  }

  // Procedimientos
  listProcedures(): Procedure[] {
    return (this.db.prepare('SELECT * FROM procedures ORDER BY created_at, rowid').all() as Row[]).map((r) => {
      const j = JSON.parse(r.steps_json as string) as { steps: ProcedureStep[]; key?: string }
      return { id: r.id as string, name: r.name as string, botId: r.bot_id as string, steps: j.steps, ...(j.key ? { key: j.key } : {}) }
    })
  }
  getProcedure(id: string): Procedure | undefined {
    return this.listProcedures().find((p) => p.id === id)
  }
  saveProcedure(p: Procedure): void {
    this.db
      .prepare('INSERT INTO procedures (id, name, steps_json, bot_id, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, steps_json = excluded.steps_json, bot_id = excluded.bot_id')
      .run(p.id, p.name, JSON.stringify({ steps: p.steps, ...(p.key ? { key: p.key } : {}) }), p.botId, Date.now())
  }
  deleteProcedure(id: string): void {
    this.db.prepare('DELETE FROM procedures WHERE id = ?').run(id)
  }

  // Ejecuciones de procedimientos
  // `results_json` guarda el estado completo: nombre, copia de los pasos y resultado de cada uno.
  insertProcedureRun(run: { id: string; procedureId: string; projectId: string; goal: string; state: ProcedureRunState; routineId?: string; depth?: number }): void {
    this.db
      .prepare("INSERT INTO procedure_runs (id, procedure_id, project_id, goal, step, status, results_json, created_at, routine_id, depth) VALUES (?, ?, ?, ?, 0, 'running', ?, ?, ?, ?)")
      .run(run.id, run.procedureId, run.projectId, run.goal, JSON.stringify(run.state), Date.now(), run.routineId ?? null, run.depth ?? 0)
  }
  getProcedureRunRow(id: string): ({ id: string; procedureId: string; projectId: string; goal: string; step: number; status: string; depth: number } & ProcedureRunState) | undefined {
    const r = this.db.prepare('SELECT * FROM procedure_runs WHERE id = ?').get(id) as Row | undefined
    if (!r) return undefined
    return {
      id: r.id as string,
      procedureId: r.procedure_id as string,
      projectId: r.project_id as string,
      goal: r.goal as string,
      step: r.step as number,
      status: r.status as string,
      depth: r.depth as number,
      ...(JSON.parse(r.results_json as string) as ProcedureRunState)
    }
  }
  /** ¿Tiene la rutina una corrida en curso (no terminada ni detenida) sobre una tarea que sigue viva? */
  routineActive(routineId: string): boolean {
    const final = FINAL_STATUSES.map((s) => `'${s}'`).join(',')
    return !!this.db
      .prepare(`SELECT 1 FROM procedure_runs r JOIN tasks t ON t.procedure_run_id = r.id WHERE r.routine_id = ? AND r.status IN ('running', 'approval') AND t.status NOT IN (${final})`)
      .get(routineId)
  }
  updateProcedureRun(id: string, step: number, status: string, state: ProcedureRunState): void {
    this.db.prepare('UPDATE procedure_runs SET step = ?, status = ?, results_json = ? WHERE id = ?').run(step, status, JSON.stringify(state), id)
  }

  // Flujos de trabajo
  listFlows(): Flow[] {
    return (this.db.prepare('SELECT * FROM flows ORDER BY created_at, rowid').all() as Row[]).map((r) => ({
      ...(JSON.parse(r.def_json as string) as Omit<Flow, 'id' | 'name' | 'createdAt' | 'updatedAt'>),
      id: r.id as string,
      name: r.name as string,
      createdAt: r.created_at as number,
      updatedAt: r.updated_at as number
    }))
  }
  getFlow(id: string): Flow | undefined {
    return this.listFlows().find((f) => f.id === id)
  }
  saveFlow(f: Omit<Flow, 'createdAt' | 'updatedAt'>): void {
    const { id, name, ...def } = f
    const now = Date.now()
    this.db
      .prepare('INSERT INTO flows (id, name, def_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, def_json = excluded.def_json, updated_at = excluded.updated_at')
      .run(id, name, JSON.stringify(def), now, now)
  }
  deleteFlow(id: string): void {
    this.db.prepare('DELETE FROM flows WHERE id = ?').run(id)
  }
  saveFlowRun(run: FlowRun): void {
    const { id, flowId, projectId, taskId, status, createdAt } = run
    this.db
      .prepare('INSERT INTO flow_runs (id, flow_id, project_id, task_id, status, state_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, state_json = excluded.state_json, updated_at = excluded.updated_at')
      .run(id, flowId, projectId, taskId, status, JSON.stringify(run), createdAt, Date.now())
  }
  getFlowRun(id: string): FlowRun | undefined {
    const r = this.db.prepare('SELECT state_json FROM flow_runs WHERE id = ?').get(id) as Row | undefined
    return r ? (JSON.parse(r.state_json as string) as FlowRun) : undefined
  }
  listFlowRuns(): FlowRun[] {
    return (this.db.prepare('SELECT state_json FROM flow_runs ORDER BY created_at').all() as Row[]).map((r) => JSON.parse(r.state_json as string) as FlowRun)
  }

  // Rutinas
  listRoutines(): Routine[] {
    return (this.db.prepare('SELECT * FROM routines ORDER BY rowid').all() as Row[]).map((r) => ({
      id: r.id as string,
      botId: (r.bot_id as string) ?? null,
      procedureId: r.procedure_id as string,
      projectId: r.project_id as string,
      goal: r.goal as string,
      trigger: JSON.parse(r.trigger_json as string),
      enabled: !!r.enabled,
      lastRunAt: (r.last_run_at as number) ?? null,
      lastError: (r.last_error as string) ?? null
    }))
  }
  saveRoutine(r: Pick<Routine, 'id' | 'procedureId' | 'projectId' | 'goal' | 'trigger' | 'enabled'> & { botId?: string | null }): void {
    this.db
      .prepare(
        'INSERT INTO routines (id, procedure_id, project_id, goal, trigger_json, enabled, bot_id) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET procedure_id = excluded.procedure_id, project_id = excluded.project_id, goal = excluded.goal, trigger_json = excluded.trigger_json, enabled = excluded.enabled, bot_id = excluded.bot_id'
      )
      .run(r.id, r.procedureId, r.projectId, r.goal, JSON.stringify(r.trigger), r.enabled ? 1 : 0, r.botId ?? null)
  }
  deleteRoutine(id: string): void {
    this.db.prepare('DELETE FROM routines WHERE id = ?').run(id)
  }
  routineState<T>(id: string): T | null {
    const r = this.db.prepare('SELECT state_json FROM routines WHERE id = ?').get(id) as Row | undefined
    return r?.state_json ? (JSON.parse(r.state_json as string) as T) : null
  }
  setRoutineState(id: string, state: unknown): void {
    this.db.prepare('UPDATE routines SET state_json = ? WHERE id = ?').run(JSON.stringify(state), id)
  }
  /** Un error del sondeo no es una corrida: no toca `last_run_at`. */
  setRoutineError(id: string, error: string | null): void {
    this.db.prepare('UPDATE routines SET last_error = ? WHERE id = ?').run(error, id)
  }
  getKv(key: string): string | null {
    return ((this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as Row | undefined)?.value as string) ?? null
  }
  setKv(key: string, value: string): void {
    this.db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  }
  setFirstPrompt(taskId: string, text: string): void {
    this.db.prepare('UPDATE tasks SET first_prompt = ? WHERE id = ?').run(text, taskId)
  }
  getFirstPrompt(taskId: string): string | null {
    return ((this.db.prepare('SELECT first_prompt FROM tasks WHERE id = ?').get(taskId) as Row | undefined)?.first_prompt as string) ?? null
  }

  // Aprendizajes
  addLearning(l: Pick<BotLearning, 'botId' | 'taskId' | 'oldText' | 'newText' | 'status'>): BotLearning {
    const r = this.db
      .prepare('INSERT INTO bot_learnings (bot_id, task_id, old_text, new_text, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(l.botId, l.taskId, l.oldText, l.newText, l.status, Date.now())
    return this.getLearning(Number(r.lastInsertRowid))!
  }
  private toLearning(r: Row): BotLearning {
    return { id: r.id as number, botId: r.bot_id as string, taskId: (r.task_id as string) ?? null, oldText: r.old_text as string, newText: r.new_text as string, status: r.status as BotLearning['status'], createdAt: r.created_at as number }
  }
  getLearning(id: number): BotLearning | undefined {
    const r = this.db.prepare('SELECT * FROM bot_learnings WHERE id = ?').get(id) as Row | undefined
    return r ? this.toLearning(r) : undefined
  }
  listLearnings(f: { botId?: string; taskId?: string }): BotLearning[] {
    const where = [f.botId ? 'bot_id = @botId' : '', f.taskId ? 'task_id = @taskId' : ''].filter(Boolean).join(' AND ')
    return (this.db.prepare(`SELECT * FROM bot_learnings ${where ? `WHERE ${where}` : ''} ORDER BY id DESC LIMIT 200`).all(f) as Row[]).map((r) => this.toLearning(r))
  }
  updateLearning(id: number, patch: Partial<Pick<BotLearning, 'status' | 'oldText' | 'newText'>>): void {
    const cur = this.getLearning(id)
    if (!cur) return
    const n = { ...cur, ...patch }
    this.db.prepare('UPDATE bot_learnings SET status = ?, old_text = ?, new_text = ? WHERE id = ?').run(n.status, n.oldText, n.newText, id)
  }

  // Cambios a la memoria
  addMemoryChange(c: Omit<MemoryChange, 'id' | 'createdAt' | 'seenAt'>): MemoryChange {
    const r = this.db
      .prepare('INSERT INTO memory_changes (bot_id, task_id, project_id, target, op_json, before_text, after_text, status, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(c.botId, c.taskId, c.projectId, c.target, c.op ? JSON.stringify(c.op) : null, c.beforeText, c.afterText, c.status, c.reason, Date.now())
    return this.getMemoryChange(Number(r.lastInsertRowid))!
  }
  private toMemoryChange(r: Row): MemoryChange {
    return {
      id: r.id as number, botId: (r.bot_id as string) ?? null, taskId: (r.task_id as string) ?? null, projectId: (r.project_id as string) ?? null,
      target: (r.target as MemoryChange['target']) ?? null, op: r.op_json ? JSON.parse(r.op_json as string) : null,
      beforeText: (r.before_text as string) ?? null, afterText: (r.after_text as string) ?? null,
      status: r.status as MemoryChange['status'], reason: (r.reason as MemoryChange['reason']) ?? null, createdAt: r.created_at as number,
      seenAt: (r.seen_at as number) ?? null
    }
  }
  getMemoryChange(id: number): MemoryChange | undefined {
    const r = this.db.prepare('SELECT * FROM memory_changes WHERE id = ?').get(id) as Row | undefined
    return r ? this.toMemoryChange(r) : undefined
  }
  listMemoryChanges(f: { botId?: string; taskId?: string }): MemoryChange[] {
    const where = [f.botId ? 'bot_id = @botId' : '', f.taskId ? 'task_id = @taskId' : ''].filter(Boolean).join(' AND ')
    return (this.db.prepare(`SELECT * FROM memory_changes ${where ? `WHERE ${where}` : ''} ORDER BY id DESC LIMIT 200`).all(f) as Row[]).map((r) => this.toMemoryChange(r))
  }
  updateMemoryChange(id: number, patch: Partial<Pick<MemoryChange, 'status' | 'op' | 'beforeText' | 'afterText'>>): void {
    const cur = this.getMemoryChange(id)
    if (!cur) return
    const n = { ...cur, ...patch }
    this.db.prepare('UPDATE memory_changes SET status = ?, op_json = ?, before_text = ?, after_text = ? WHERE id = ?').run(n.status, n.op ? JSON.stringify(n.op) : null, n.beforeText, n.afterText, id)
  }

  /** Cambios automáticos a la memoria de un proyecto que la persona todavía no vio (spec D13), del más nuevo al más viejo. */
  listUnreviewedMemory(projectId: string): MemoryChange[] {
    return (this.db.prepare("SELECT * FROM memory_changes WHERE project_id = ? AND target = 'project' AND status = 'applied' AND seen_at IS NULL ORDER BY id DESC").all(projectId) as Row[]).map((r) => this.toMemoryChange(r))
  }
  /** Marca como vistos los sin revisar de un proyecto (todos, o solo `ids`). Devuelve cuántos cambió. */
  markMemorySeen(projectId: string, ids?: number[]): number {
    const only = ids ? ` AND id IN (${ids.map(() => '?').join(',') || 'NULL'})` : ''
    return this.db
      .prepare(`UPDATE memory_changes SET seen_at = ? WHERE project_id = ? AND target = 'project' AND status = 'applied' AND seen_at IS NULL${only}`)
      .run(Date.now(), projectId, ...(ids ?? [])).changes
  }

  /**
   * Poda del historial de una memoria (la persona, la de un proyecto o la de un bot en un proyecto): los cambios resueltos
   * más allá de los últimos `keep` pierden el texto de antes y después (ya no se pueden deshacer). Lo pendiente no se toca, ni
   * lo sin revisar: sin ese texto no se podría sacar de lo que reciben los bots con más permisos (spec FR-056).
   */
  pruneMemoryChanges(m: { target: MemoryTarget; projectId: string | null; botId: string | null }, keep = 50): void {
    const where = m.target === 'user' ? "target = 'user'" : m.target === 'project' ? "target = 'project' AND project_id = @projectId" : "target = 'bot' AND project_id = @projectId AND bot_id = @botId"
    this.db
      .prepare(
        `UPDATE memory_changes SET before_text = NULL, after_text = NULL WHERE id IN (
           SELECT id FROM memory_changes WHERE ${where} AND status <> 'pending' ORDER BY id DESC LIMIT -1 OFFSET @keep)
           AND NOT (target = 'project' AND status = 'applied' AND seen_at IS NULL)`
      )
      .run({ ...m, keep })
  }

  /** Un intento de correr: `error` null = arrancó (cuenta como última corrida). */
  markRoutineRun(id: string, at: number, error: string | null): void {
    this.db.prepare('UPDATE routines SET last_run_at = ?, last_error = ? WHERE id = ?').run(at, error, id)
  }

  // Bots
  listBots(): Bot[] {
    const routines = this.listRoutines()
    return (this.db.prepare('SELECT * FROM bots ORDER BY created_at, rowid').all() as Row[]).map((r) => ({
      id: r.id as string,
      projectId: (r.project_id as string) ?? null,
      name: r.name as string,
      icon: r.icon as string,
      description: r.description as string,
      basePrompt: r.base_prompt as string,
      suggested: r.suggested_json ? JSON.parse(r.suggested_json as string) : null,
      autonomy: r.autonomy as Bot['autonomy'],
      expert: JSON.parse(r.expert_json as string),
      skills: JSON.parse(r.skills_json as string),
      connectors: JSON.parse(r.connectors_json as string),
      monthlyCapUsd: (r.monthly_cap_usd as number) ?? null,
      codexRunsCap: (r.codex_runs_cap as number) ?? null,
      paused: !!r.paused,
      pausedReason: (r.paused_reason as Bot['pausedReason']) ?? null,
      origin: r.origin as string,
      approved: !!r.approved,
      routine: routines.find((x) => x.botId === r.id) ?? null,
      pending: r.pending_json ? JSON.parse(r.pending_json as string) : null,
      createdAt: r.created_at as number,
      updatedAt: r.updated_at as number
    }))
  }
  getBot(id: string): Bot | undefined {
    return this.listBots().find((b) => b.id === id)
  }
  saveBot(b: Omit<Bot, 'routine' | 'pending' | 'createdAt' | 'updatedAt'>): void {
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO bots (id, project_id, name, icon, description, base_prompt, suggested_json, autonomy, expert_json, skills_json, connectors_json,
           monthly_cap_usd, codex_runs_cap, paused, paused_reason, origin, approved, created_at, updated_at)
         VALUES (@id, @projectId, @name, @icon, @description, @basePrompt, @suggested, @autonomy, @expert, @skills, @connectors, @cap, @runs, @paused, @reason, @origin, @approved, @now, @now)
         ON CONFLICT(id) DO UPDATE SET project_id = excluded.project_id, name = excluded.name, icon = excluded.icon, description = excluded.description,
           base_prompt = excluded.base_prompt, suggested_json = excluded.suggested_json, autonomy = excluded.autonomy, expert_json = excluded.expert_json,
           skills_json = excluded.skills_json, connectors_json = excluded.connectors_json, monthly_cap_usd = excluded.monthly_cap_usd,
           codex_runs_cap = excluded.codex_runs_cap, paused = excluded.paused, paused_reason = excluded.paused_reason, approved = excluded.approved,
           updated_at = excluded.updated_at`
      )
      .run({
        id: b.id, projectId: b.projectId, name: b.name, icon: b.icon, description: b.description, basePrompt: b.basePrompt,
        suggested: b.suggested ? JSON.stringify(b.suggested) : null, autonomy: b.autonomy, expert: JSON.stringify(b.expert),
        skills: JSON.stringify(b.skills), connectors: JSON.stringify(b.connectors), cap: b.monthlyCapUsd, runs: b.codexRunsCap,
        paused: b.paused ? 1 : 0, reason: b.pausedReason, origin: b.origin, approved: b.approved ? 1 : 0, now
      })
  }
  setBotPending(id: string, pending: BotPending | null): void {
    this.db.prepare('UPDATE bots SET pending_json = ? WHERE id = ?').run(pending ? JSON.stringify(pending) : null, id)
  }
  addAudit(e: Omit<AuditEntry, 'id' | 'ts'>): void {
    this.db.prepare('INSERT INTO bot_audit (bot_id, ts, action, source, detail) VALUES (?, ?, ?, ?, ?)').run(e.botId, Date.now(), e.action, e.source, e.detail)
  }
  listAudit(botId?: string): AuditEntry[] {
    const rows = (botId ? this.db.prepare('SELECT * FROM bot_audit WHERE bot_id = ? ORDER BY id DESC').all(botId) : this.db.prepare('SELECT * FROM bot_audit ORDER BY id DESC LIMIT 200').all()) as Row[]
    return rows.map((r) => ({ id: r.id as number, botId: (r.bot_id as string) ?? null, ts: r.ts as number, action: r.action as AuditEntry['action'], source: r.source as string, detail: r.detail as string }))
  }
  /** Borra el bot, su disparador y sus procedimientos; las tareas ya hechas quedan (con su foto de lo que recibió). */
  deleteBot(id: string): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM routines WHERE bot_id = ?').run(id)
      this.db.prepare('DELETE FROM procedures WHERE bot_id = ?').run(id)
      this.db.prepare('DELETE FROM bots WHERE id = ?').run(id)
    })()
  }

  // Habilidades
  listSkills(): { name: string; origin: string; enabled: boolean; contentHash: string; undo: string | null; source: string | null }[] {
    return (this.db.prepare('SELECT * FROM skills ORDER BY name').all() as Row[]).map((r) => ({
      name: r.name as string,
      origin: r.origin as string,
      enabled: !!r.enabled,
      contentHash: r.content_hash as string,
      undo: (r.undo as string) ?? null,
      source: (r.source as string) ?? null
    }))
  }
  upsertSkill(s: { name: string; origin: string; revision: string | null; target: string; contentHash: string; undo?: string | null; source?: string | null }): void {
    this.db
      .prepare(
        'INSERT INTO skills (name, origin, revision, target, enabled, content_hash, installed_at, undo, source) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET origin = excluded.origin, revision = excluded.revision, content_hash = excluded.content_hash, enabled = 1, undo = COALESCE(excluded.undo, undo), source = excluded.source'
      )
      .run(s.name, s.origin, s.revision, s.target, s.contentHash, Date.now(), s.undo ?? null, s.source ?? null)
  }
  setSkillEnabled(name: string, enabled: boolean): void {
    this.db.prepare('UPDATE skills SET enabled = ? WHERE name = ?').run(enabled ? 1 : 0, name)
  }
  deleteSkill(name: string): void {
    this.db.prepare('DELETE FROM skills WHERE name = ?').run(name)
  }
}
