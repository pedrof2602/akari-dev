import { execFile } from 'node:child_process'

export interface RunResult {
  code: number
  stdout: string
  stderr: string
}

export interface RunOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
  input?: string
}

/** Ejecuta un binario sin shell. Nunca rechaza: el código de salida decide. */
export function run(cmd: string, args: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolveRun) => {
    const child = execFile(
      cmd,
      args,
      { cwd: opts.cwd, env: opts.env, timeout: opts.timeoutMs ?? 60_000, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => {
        const e = err as (Error & { code?: unknown; killed?: boolean }) | null
        // 124 = timeout (como coreutils); 127 = binario inexistente.
        const code = !e ? 0 : e.killed ? 124 : typeof e.code === 'number' ? e.code : e.code === 'ENOENT' ? 127 : 1
        resolveRun({ code, stdout: stdout ?? '', stderr: stderr || (e ? e.message : '') })
      }
    )
    if (opts.input !== undefined) child.stdin?.end(opts.input)
  })
}

export class CommandError extends Error {
  constructor(
    public readonly code: string,
    public readonly detail: string
  ) {
    super(`${code}: ${detail}`)
  }
}

/** Cola por clave: operaciones del mismo repo nunca corren en paralelo (tareas-y-worktrees.md FR-007). */
export class KeyedLock {
  private tails = new Map<string, Promise<unknown>>()
  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve()
    const next = prev.then(fn, fn)
    const tail = next.catch(() => undefined)
    this.tails.set(key, tail)
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key)
    })
    return next
  }
}
