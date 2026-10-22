import { accessSync, constants } from 'node:fs'
import { delimiter, join } from 'node:path'
import type { ToolCheck } from '../shared/types'
import { run, type RunResult } from './exec'
import { parseAgyModels } from './models'

// Detección de herramientas en el PATH del login shell (lanzamiento-de-agentes.md FR-023, plataforma-linux.md FR-021).

export function whichAll(bin: string, path: string | undefined): string[] {
  if (bin.includes('/')) return isExec(bin) ? [bin] : []
  const out: string[] = []
  for (const dir of (path ?? '').split(delimiter)) {
    if (!dir) continue
    const full = join(dir, bin)
    if (isExec(full) && !out.includes(full)) out.push(full)
  }
  return out
}

function isExec(p: string): boolean {
  try {
    accessSync(p, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export const INSTALL_HINTS: Record<ToolCheck['id'], string> = {
  claude: 'npm install -g @anthropic-ai/claude-code',
  codex: 'npm install -g @openai/codex',
  agy: 'https://antigravity.google/download',
  git: 'sudo dnf install git   # o: sudo apt install git',
  gh: 'sudo dnf install gh   # o: sudo apt install gh',
  editor: 'https://code.visualstudio.com/download'
}

export const EDITOR_CANDIDATES = ['code', 'codium', 'cursor', 'zed', 'subl', 'idea']

export interface ToolEnvs {
  claude: Record<string, string>
  codex: Record<string, string>
  google: Record<string, string>
  base: Record<string, string>
}

async function version(bin: string, env: Record<string, string>): Promise<string | null> {
  const r = await run(bin, ['--version'], { env, timeoutMs: 10_000 })
  return r.code === 0 ? (r.stdout.trim().split('\n')[0] ?? null) : null
}

/** Estado de login sin leer tokens: solo la salida de los comandos oficiales. */
export async function checkTools(envs: ToolEnvs, editor: string): Promise<ToolCheck[]> {
  const path = envs.base.PATH
  const one = async (id: ToolCheck['id'], bin: string, login: string[] | null, env: Record<string, string>, ok: (r: RunResult) => boolean = (r) => r.code === 0): Promise<ToolCheck> => {
    const all = whichAll(bin, path)
    const found = all[0] ?? null
    if (!found) return { id, found: false, path: null, version: null, loggedIn: null, installHint: INSTALL_HINTS[id], others: [] }
    const [v, l] = await Promise.all([
      id === 'editor' ? Promise.resolve(null) : version(found, env),
      login ? run(found, login, { env, timeoutMs: 15_000 }).then(ok) : Promise.resolve(null)
    ])
    return { id, found: true, path: found, version: v, loggedIn: l, installHint: INSTALL_HINTS[id], others: all.slice(1) }
  }
  return Promise.all([
    one('claude', 'claude', ['auth', 'status'], envs.claude),
    one('codex', 'codex', ['login', 'status'], envs.codex),
    // agy no tiene un comando de estado: con sesión, `agy models` lista los modelos de la cuenta.
    one('agy', 'agy', ['models'], envs.google, (r) => parseAgyModels(r.stdout).length > 0),
    one('git', 'git', null, envs.base),
    one('gh', 'gh', ['auth', 'status'], envs.base),
    one('editor', editor, null, envs.base)
  ])
}

export function availableEditors(path: string | undefined): string[] {
  return EDITOR_CANDIDATES.filter((e) => whichAll(e, path).length > 0)
}
