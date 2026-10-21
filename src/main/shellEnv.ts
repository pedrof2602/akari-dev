import { spawn } from 'node:child_process'
import { basename } from 'node:path'

// Spec: lanzamiento-de-agentes.md FR-001..FR-004. Lee el entorno del login shell sin escribir en process.env.

export interface ShellEnvResult {
  env: Readonly<Record<string, string>>
  ok: boolean
  error: string | null
}

const MARK = '__AKARI_ENV__'

function argsFor(shell: string): string[] {
  const name = basename(shell)
  const cmd = `printf '%s' '${MARK}'; env -0`
  if (name === 'fish') return ['--login', '--interactive', '--command', cmd]
  if (name === 'nu' || name === 'nushell') return ['--login', '--commands', `print -n '${MARK}'; ^env -0`]
  return ['-l', '-i', '-c', cmd]
}

export function parseEnv0(raw: string): Record<string, string> {
  const start = raw.lastIndexOf(MARK)
  const body = start >= 0 ? raw.slice(start + MARK.length) : raw
  const out: Record<string, string> = {}
  for (const entry of body.split('\0')) {
    const i = entry.indexOf('=')
    if (i > 0) out[entry.slice(0, i)] = entry.slice(i + 1)
  }
  return out
}

export function readLoginShellEnv(fallback: NodeJS.ProcessEnv, timeoutMs: number): Promise<ShellEnvResult> {
  const fallbackEnv = Object.freeze(Object.fromEntries(Object.entries(fallback).filter((e): e is [string, string] => e[1] !== undefined)))
  const shell = fallback.SHELL || '/bin/bash'
  return new Promise((resolveEnv) => {
    let out = ''
    let done = false
    const finish = (r: ShellEnvResult) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolveEnv(r)
    }
    const child = spawn(shell, argsFor(shell), {
      env: { ...fallbackEnv, AKARI_READING_ENV: '1' },
      stdio: ['ignore', 'pipe', 'ignore'],
      detached: true
    })
    const timer = setTimeout(() => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL')
      } catch {
        /* ya terminó */
      }
      finish({ env: fallbackEnv, ok: false, error: 'timeout' })
    }, timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (d: string) => (out += d))
    child.on('error', (e) => finish({ env: fallbackEnv, ok: false, error: e.message }))
    child.on('close', () => {
      const env = parseEnv0(out)
      delete env.AKARI_READING_ENV
      if (!env.PATH) finish({ env: fallbackEnv, ok: false, error: 'sin PATH' })
      else finish({ env: Object.freeze(env), ok: true, error: null })
    })
  })
}
