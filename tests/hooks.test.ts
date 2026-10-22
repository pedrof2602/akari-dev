import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HookServer, writeAgyHooks, writeSessionSettings } from '../src/main/hooks'
import { createQualitySession } from '../src/main/agents/quality'
import type { AgentSignal } from '../src/main/agents/types'
import { tmp, waitFor } from './helpers'

const HOOK = resolve('resources/hook/akari-hook.cjs')
const runHook = (env: Record<string, string>, input: string) =>
  spawnSync(process.execPath, [HOOK, 'Stop'], { input, env: { ...env, ELECTRON_RUN_AS_NODE: '1', PATH: process.env.PATH ?? '' }, encoding: 'utf8', timeout: 5000 })

describe('script del hook', () => {
  it('sale con 0 y stdout vacío sin app escuchando', () => {
    const r = runHook({ AKARI_HOOK_SOCKET: join(tmp(), 'nada.sock'), AKARI_HOOK_TOKEN: 'x' }, '{"hook_event_name":"Stop"}')
    expect(r.status).toBe(0)
    expect(r.stdout).toBe('')
  })
  it('sale con 0 y stdout vacío sin variables', () => {
    const r = runHook({}, 'no json')
    expect(r.status).toBe(0)
    expect(r.stdout).toBe('')
  })
  it('entrega el evento con token válido e ignora tokens desconocidos', async () => {
    const got: { taskId: string; event: string }[] = []
    const sock = join(tmp(), 'h.sock')
    const server = new HookServer(sock, (taskId, m) => got.push({ taskId, event: m.event }))
    await server.start()
    expect(statSync(sock).mode & 0o777).toBe(0o600)
    const token = server.register('t1')
    spawnSync(process.execPath, [HOOK], { input: '{"hook_event_name":"PermissionRequest","tool_name":"Bash"}', env: { ELECTRON_RUN_AS_NODE: '1', AKARI_HOOK_SOCKET: sock, AKARI_HOOK_TOKEN: token }, timeout: 5000 })
    spawnSync(process.execPath, [HOOK], { input: '{"hook_event_name":"Stop"}', env: { ELECTRON_RUN_AS_NODE: '1', AKARI_HOOK_SOCKET: sock, AKARI_HOOK_TOKEN: 'falso' }, timeout: 5000 })
    await waitFor(() => got.length >= 1)
    await new Promise((r) => setTimeout(r, 200))
    expect(got).toEqual([{ taskId: 't1', event: 'PermissionRequest' }])
    server.revoke(token)
    server.handleLine(JSON.stringify({ token, event: 'Stop', payload: {} }))
    expect(got).toHaveLength(1)
    await server.stop()
  })
})

describe('hook de agy', () => {
  const runAgy = (ev: string, env: Record<string, string>) =>
    spawnSync(process.execPath, [HOOK, ev, 'agy'], { input: '{"conversationId":"c"}', env: { ...env, ELECTRON_RUN_AS_NODE: '1', PATH: process.env.PATH ?? '' }, encoding: 'utf8', timeout: 5000 })
  it('responde el JSON que agy exige, también fuera de Akari', () => {
    expect(runAgy('PreToolUse', {}).stdout).toBe('{"decision":"allow"}')
    expect(runAgy('Stop', { AKARI_HOOK_SOCKET: join(tmp(), 'nada.sock'), AKARI_HOOK_TOKEN: 'x' }).stdout).toBe('{"decision":"allow"}')
    expect(runAgy('PostToolUse', {}).stdout).toBe('{}')
  })
  it('entrega el evento por el argumento, porque el stdin de agy no lo trae', async () => {
    const got: string[] = []
    const sock = join(tmp(), 'a.sock')
    const server = new HookServer(sock, (_t, m) => got.push(m.event))
    await server.start()
    runAgy('Stop', { AKARI_HOOK_SOCKET: sock, AKARI_HOOK_TOKEN: server.register('t1') })
    await waitFor(() => got.length === 1)
    expect(got).toEqual(['Stop'])
    await server.stop()
  })
  it('registra sus hooks sin pisar los del usuario y no toca un archivo ilegible', () => {
    const file = join(tmp(), 'config', 'hooks.json')
    writeAgyHooks(file, 'CMD')
    writeAgyHooks(file, 'CMD')
    const cfg = JSON.parse(readFileSync(file, 'utf8'))
    expect(cfg['akari-dev'].Stop[0].command).toBe('CMD Stop agy')
    expect(cfg['akari-dev'].PreToolUse[0].hooks[0].command).toBe('CMD PreToolUse agy')
    writeFileSync(file, JSON.stringify({ mio: { Stop: [] } }))
    writeAgyHooks(file, 'CMD')
    expect(Object.keys(JSON.parse(readFileSync(file, 'utf8')))).toEqual(['mio', 'akari-dev'])
    writeFileSync(file, '{ roto')
    writeAgyHooks(file, 'CMD')
    expect(readFileSync(file, 'utf8')).toBe('{ roto')
  })
})

describe('registro de hooks por sesión', () => {
  it('solo escribe en el dir de datos, nunca en ~/.claude', () => {
    const claudeDir = join(homedir(), '.claude')
    const snapshot = () => (existsSync(claudeDir) ? readdirSync(claudeDir).map((f) => `${f}:${statSync(join(claudeDir, f)).mtimeMs}`).sort() : [])
    const before = snapshot()
    const dir = tmp()
    const file = writeSessionSettings(dir, 'sess', "ELECTRON_RUN_AS_NODE=1 '/x/electron' '/x/hook.cjs'")
    expect(file.startsWith(dir)).toBe(true)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    const json = JSON.parse(readFileSync(file, 'utf8'))
    expect(Object.keys(json)).toEqual(['hooks', 'statusLine'])
    expect(json.hooks.Stop[0].hooks[0].command).toContain('Stop')
    expect(snapshot()).toEqual(before)
  })
})

describe('señales de Calidad a partir de hooks', () => {
  it('traduce eventos oficiales a estados', () => {
    const signals: AgentSignal['type'][] = []
    // Binario inofensivo: el pty solo hace falta para tener una sesión.
    const s = createQualitySession(
      { taskId: 't', provider: 'claude', model: null, effort: null, cwd: tmp(), env: { PATH: process.env.PATH ?? '' }, binary: '/bin/cat', sessionId: 's', resumeId: null, prompt: '', settingsFile: '/dev/null' },
      { signal: (x) => signals.push(x.type), entry() {} }
    )
    s.onHook!('UserPromptSubmit', {})
    s.onHook!('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'rm -rf build' } })
    s.onHook!('Notification', { notification_type: 'idle_prompt' })
    s.onHook!('Stop', {})
    s.onHook!('StopFailure', { error: 'rate_limit' })
    s.onHook!('StopFailure', { error: 'billing_error' })
    expect(signals).toEqual(['working', 'needs_approval', 'idle', 'turn_done', 'no_quota', 'failed'])
    void s.stop()
  })
})

describe('barra de estado', () => {
  it('escribe una línea con el cupo y reenvía solo rate_limits', async () => {
    const { execFileSync } = await import('node:child_process')
    const script = join(process.cwd(), 'resources/hook/akari-hook.cjs')
    const input = JSON.stringify({ cwd: '/secreto', rate_limits: { five_hour: { used_percentage: 23.5 }, seven_day: { used_percentage: 41.2 } } })
    const out = execFileSync(process.execPath, [script, 'StatusLine'], { input, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', AKARI_HOOK_SOCKET: join(tmp(), 'no.sock'), AKARI_HOOK_TOKEN: 't' } })
    expect(out.toString()).toBe('Akari · cupo 5 h 24% · 7 d 41%\n')
  })
})

