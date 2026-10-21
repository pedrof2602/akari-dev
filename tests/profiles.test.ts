import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { streamJsonArgs } from '../src/main/agents/streamJson'
import { linkUserSkills, writeMcpConfig } from '../src/main/profiles'
import { tmp } from './helpers'

describe('perfiles por API', () => {
  it('enlaza tus habilidades, salvo las de claude.ai, y limpia solo enlaces viejos', () => {
    const user = tmp()
    const profile = tmp()
    for (const n of ['tdd', 'synced', 'debug']) mkdirSync(join(user, n))
    mkdirSync(join(profile, 'skills/propia'), { recursive: true })
    linkUserSkills(profile, user)
    expect(readlinkSync(join(profile, 'skills/tdd'))).toBe(join(user, 'tdd'))
    expect(existsSync(join(profile, 'skills/synced'))).toBe(false)

    rmSync(join(user, 'debug'), { recursive: true })
    linkUserSkills(profile, user)
    expect(() => lstatSync(join(profile, 'skills/debug'))).toThrow()
    // Una carpeta real del perfil no se toca.
    expect(lstatSync(join(profile, 'skills/propia')).isDirectory()).toBe(true)
  })

  it('copia solo tus MCP de usuario a un archivo 0600 y nada si no hay', () => {
    const dir = tmp()
    const cfg = join(tmp(), '.claude.json')
    writeFileSync(cfg, JSON.stringify({ oauthAccount: { emailAddress: 'x' }, mcpServers: { context7: { command: 'npx', args: ['c7'] } } }))
    const f = writeMcpConfig(dir, 'S', cfg)!
    expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ mcpServers: { context7: { command: 'npx', args: ['c7'] } } })
    expect(statSync(f).mode & 0o777).toBe(0o600)
    writeFileSync(cfg, JSON.stringify({ mcpServers: {} }))
    expect(writeMcpConfig(dir, 'T', cfg)).toBeNull()
    expect(writeMcpConfig(dir, 'U', join(dir, 'no-existe.json'))).toBeNull()
  })

  it('pasa --mcp-config solo cuando hay archivo', () => {
    const base = { taskId: 't', provider: 'openrouter' as const, model: 'm/x', effort: null, cwd: '/wt', env: {}, binary: 'claude', sessionId: 'S', resumeId: null, prompt: 'x' }
    expect(streamJsonArgs(base)).not.toContain('--mcp-config')
    expect(streamJsonArgs({ ...base, mcpConfig: '/d/S.mcp.json' })).toEqual(expect.arrayContaining(['--mcp-config', '/d/S.mcp.json']))
  })
})
