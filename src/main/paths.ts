import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// Spec: plataforma-linux.md FR-001..FR-006.
export interface AppPaths {
  config: string
  data: string
  cache: string
  runtime: string
  worktrees: string
  profiles: string
  sessions: string
  /** Memoria de los bots en archivos (solo la escribe Akari). */
  memory: string
  db: string
  settings: string
  secrets: string
  logs: string
}

export function resolvePaths(env: NodeJS.ProcessEnv = process.env): AppPaths {
  const home = homedir()
  const override = env.AKARI_DATA_DIR
  const config = override ? join(override, 'config') : join(env.XDG_CONFIG_HOME || join(home, '.config'), 'akari-dev')
  const data = override ? join(override, 'data') : join(env.XDG_DATA_HOME || join(home, '.local/share'), 'akari-dev')
  const cache = override ? join(override, 'cache') : join(env.XDG_CACHE_HOME || join(home, '.cache'), 'akari-dev')
  const runtime = !override && env.XDG_RUNTIME_DIR ? join(env.XDG_RUNTIME_DIR, 'akari-dev') : join(data, 'run')
  return {
    config,
    data,
    cache,
    runtime,
    worktrees: join(data, 'worktrees'),
    profiles: join(data, 'profiles'),
    sessions: join(data, 'sessions'),
    memory: join(data, 'memoria'),
    db: join(data, 'akari.sqlite'),
    settings: join(config, 'settings.json'),
    secrets: join(data, 'secrets.bin'),
    logs: join(data, 'logs')
  }
}

export function ensurePaths(p: AppPaths): void {
  for (const d of [p.config, p.data, p.cache, p.worktrees, p.profiles, p.sessions, p.logs]) mkdirSync(d, { recursive: true })
  mkdirSync(p.runtime, { recursive: true, mode: 0o700 })
}
