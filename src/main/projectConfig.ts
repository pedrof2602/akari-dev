import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { terminateTree } from './procTree'

// Spec: tareas-y-worktrees.md FR-008/FR-009 y procesos-y-terminales.md FR-012.
// Archivo versionable en el repo (`akari.json`) + override local en el dir de datos de la app; el override gana por clave.

const schema = z.object({
  setup: z.array(z.string()).optional(),
  teardown: z.array(z.string()).optional(),
  run: z.array(z.string()).optional()
})
export type ProjectCommands = { setup: string[]; teardown: string[]; run: string[] }

function readJson(file: string): z.infer<typeof schema> {
  if (!existsSync(file)) return {}
  try {
    return schema.parse(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return {}
  }
}

export function loadProjectCommands(repo: string, overrideFile: string): ProjectCommands {
  const base = readJson(join(repo, 'akari.json'))
  const local = readJson(overrideFile)
  const merged = { ...base, ...local }
  return { setup: merged.setup ?? [], teardown: merged.teardown ?? [], run: merged.run ?? [] }
}

export function commandsHash(c: ProjectCommands): string {
  return createHash('sha256').update(JSON.stringify([c.setup, c.teardown, c.run])).digest('hex')
}

export interface ScriptResult {
  ok: boolean
  failedCommand: string | null
  output: string
}

/** Corre comandos en orden con `/bin/sh -c`, sin interacción, con timeout total. */
export async function runCommands(commands: string[], cwd: string, env: Record<string, string>, timeoutMs: number): Promise<ScriptResult> {
  let output = ''
  const deadline = Date.now() + timeoutMs
  for (const cmd of commands) {
    output += `$ ${cmd}\n`
    const r = await new Promise<{ code: number | null; timedOut: boolean }>((res) => {
      const p = spawn('/bin/sh', ['-c', cmd], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
      const timer = setTimeout(() => {
        if (p.pid) void terminateTree(p.pid, 500)
        res({ code: null, timedOut: true })
      }, Math.max(0, deadline - Date.now()))
      const add = (d: Buffer) => {
        output += d.toString('utf8')
        if (output.length > 200_000) output = output.slice(-200_000)
      }
      p.stdout.on('data', add)
      p.stderr.on('data', add)
      p.on('error', (e) => {
        output += e.message + '\n'
      })
      p.on('close', (code) => {
        clearTimeout(timer)
        res({ code, timedOut: false })
      })
    })
    if (r.timedOut) return { ok: false, failedCommand: cmd, output: output + '\n(timeout)\n' }
    if (r.code !== 0) return { ok: false, failedCommand: cmd, output }
  }
  return { ok: true, failedCommand: null, output }
}
