import { isAbsolute, relative, resolve } from 'node:path'
import type { Risk } from '../shared/types'

// Spec: estado-del-agente.md FR-007. Reglas simples; sin coincidencia = "revisá" con aviso neutro.

interface Rule {
  re: RegExp
  risk: Risk
  key: string
}

const RULES: Rule[] = [
  { re: /\bsudo\b/, risk: 'danger', key: 'sudo' },
  { re: /\brm\s+(-\w*[rf]\w*\s+)/, risk: 'danger', key: 'rm_rf' },
  { re: /\brm\b/, risk: 'danger', key: 'rm' },
  { re: /\bgit\s+push\b/, risk: 'danger', key: 'git_push' },
  { re: /\bgit\s+reset\s+--hard\b/, risk: 'danger', key: 'git_reset_hard' },
  { re: /\bgit\s+rebase\b/, risk: 'danger', key: 'git_rebase' },
  { re: /\bgit\s+clean\b/, risk: 'danger', key: 'git_clean' },
  { re: /(^|\s)--force(-with-lease)?\b/, risk: 'danger', key: 'force' },
  { re: /\bchmod\s+-R\b|\bchown\s+-R\b/, risk: 'danger', key: 'chmod_r' },
  { re: /\b(curl|wget)\b/, risk: 'review', key: 'network' },
  { re: /\b(npm|pnpm|yarn|bun)\s+(i|install|add|ci)\b/, risk: 'safe', key: 'pkg_install' },
  { re: /\b(npm|pnpm|yarn|bun)\s+(run\s+)?(test|lint|typecheck|build)\b/, risk: 'safe', key: 'pkg_script' },
  { re: /\b(vitest|jest|pytest|cargo\s+test|go\s+test)\b/, risk: 'safe', key: 'tests' },
  { re: /\bgit\s+(status|diff|log|show|branch)\b/, risk: 'safe', key: 'git_read' },
  { re: /\bgit\s+(add|commit)\b/, risk: 'review', key: 'git_commit' },
  { re: /^\s*(ls|cat|head|tail|pwd|echo|wc|grep|rg|find|tree|which)\b/, risk: 'safe', key: 'read_cmd' },
  { re: /\bmkdir\b/, risk: 'review', key: 'mkdir' },
  { re: /\bmv\b/, risk: 'review', key: 'mv' }
]

const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead', 'TodoWrite', 'WebSearch'])
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])

export interface RiskResult {
  risk: Risk
  key: string | null
}

export function classifyCommand(command: string): RiskResult {
  for (const r of RULES) if (r.re.test(command)) return { risk: r.risk, key: r.key }
  return { risk: 'review', key: null }
}

/** Clasifica un pedido de permiso de un agente. `root` es el worktree de la tarea. */
export function classifyTool(tool: string, input: Record<string, unknown>, root: string): RiskResult & { action: string } {
  if (tool === 'Bash' || tool === 'command_execution') {
    const cmd = String(input.command ?? '')
    return { ...classifyCommand(cmd), action: cmd }
  }
  const file = String(input.file_path ?? input.path ?? input.notebook_path ?? '')
  if (WRITE_TOOLS.has(tool)) {
    const abs = isAbsolute(file) ? file : resolve(root, file)
    const rel = relative(root, abs)
    const outside = rel.startsWith('..') || isAbsolute(rel)
    return outside
      ? { risk: 'danger', key: 'write_outside', action: `${tool} ${file}` }
      : { risk: 'review', key: 'write_file', action: `${tool} ${rel}` }
  }
  if (READ_TOOLS.has(tool)) return { risk: 'safe', key: 'read_file', action: `${tool} ${file || String(input.pattern ?? '')}`.trim() }
  if (tool === 'WebFetch') return { risk: 'review', key: 'network', action: `${tool} ${String(input.url ?? '')}` }
  return { risk: 'review', key: null, action: tool }
}
