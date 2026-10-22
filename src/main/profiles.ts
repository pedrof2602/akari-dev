import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// Perfiles por API (OpenRouter, Anthropic API): carpeta de Claude Code propia, así nunca ven la sesión de la
// suscripción. Lo que sí comparten con tu Claude: las habilidades (enlaces) y, si lo activás, tus MCP.

/** Carpeta de configuración de tu Claude Code (respeta CLAUDE_CONFIG_DIR). */
export function claudeUserDir(env: Record<string, string | undefined>): string {
  return env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
}

/** Sin CLAUDE_CONFIG_DIR, Claude Code guarda los MCP de usuario en ~/.claude.json (fuera de ~/.claude). */
export function claudeUserConfigFile(env: Record<string, string | undefined>): string {
  return env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, '.claude.json') : join(homedir(), '.claude.json')
}

// "synced" son las habilidades de tu cuenta de claude.ai: no se comparten con otro proveedor.
const SKIP = (name: string) => name === 'synced' || name.startsWith('anthropic-skills') || name.startsWith('.')

/** Un enlace por habilidad de tu Claude en `<perfil>/skills` (o solo las de `only`, para un bot). Solo toca enlaces: nunca borra una carpeta real. */
export function linkUserSkills(profileDir: string, userSkillsDir: string, only?: string[]): void {
  const dest = join(profileDir, 'skills')
  mkdirSync(dest, { recursive: true })
  const want = new Set(existsSync(userSkillsDir) ? readdirSync(userSkillsDir).filter((n) => !SKIP(n) && (!only || only.includes(n))) : [])
  for (const name of readdirSync(dest)) {
    const p = join(dest, name)
    if (lstatSync(p).isSymbolicLink() && (!want.has(name) || readlinkSync(p) !== join(userSkillsDir, name))) rmSync(p, { force: true })
  }
  for (const name of want) if (!existsSync(join(dest, name)) && !isLink(join(dest, name))) symlinkSync(join(userSkillsDir, name), join(dest, name))
}

/** Las habilidades de un bot como plugin para `--plugin-dir`: con `--setting-sources ""` Claude no lee `<perfil>/skills`. */
export function writeSkillsPlugin(dir: string, userSkillsDir: string, skills: string[]): string {
  linkUserSkills(dir, userSkillsDir, skills)
  mkdirSync(join(dir, '.claude-plugin'), { recursive: true })
  writeFileSync(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'akari-bot' }))
  return dir
}

function isLink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink()
  } catch {
    return false
  }
}

/** Tus MCP de usuario (o solo los de `only`, para un bot) en un archivo 0600 para `--mcp-config`; null si no hay ninguno. Borralo al terminar la sesión. */
export function writeMcpConfig(dir: string, sessionId: string, userConfigFile: string, only?: string[]): string | null {
  let servers: unknown
  try {
    servers = (JSON.parse(readFileSync(userConfigFile, 'utf8')) as { mcpServers?: unknown }).mcpServers
  } catch {
    return null
  }
  if (servers && typeof servers === 'object' && only) servers = Object.fromEntries(Object.entries(servers).filter(([name]) => only.includes(name)))
  if (!servers || typeof servers !== 'object' || !Object.keys(servers).length) return null
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${sessionId}.mcp.json`)
  writeFileSync(file, JSON.stringify({ mcpServers: servers }), { mode: 0o600 })
  return file
}
