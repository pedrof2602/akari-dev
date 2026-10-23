import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { waitFor } from './helpers'
import { StreamJsonParser, streamJsonArgs } from '../src/main/agents/streamJson'
import { CodexParser, codexArgs } from '../src/main/agents/codex'
import { createGoogleSession, googleArgs } from '../src/main/agents/google'
import { qualityArgs } from '../src/main/agents/quality'
import type { AgentSignal } from '../src/main/agents/types'
import type { ChatEntry } from '../src/shared/types'

const collect = () => {
  const entries: ChatEntry[] = []
  const signals: AgentSignal[] = []
  return { entries, signals, cb: { entry: (e: ChatEntry) => entries.push(e), signal: (s: AgentSignal) => signals.push(s) } }
}

describe('stream-json (Económico)', () => {
  it('convierte mensajes en chat, permisos y costo', () => {
    const c = collect()
    const replies: [string, string][] = []
    const p = new StreamJsonParser('/wt', c.cb, () => false, (id, d) => replies.push([id, d]))
    p.handle({ type: 'system', subtype: 'init', session_id: 'abc' })
    p.handle({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'Hola' }, { type: 'tool_use', id: 'tu1', name: 'Edit', input: { file_path: '/wt/a.ts' } }] } })
    p.handle({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'git push' }, tool_use_id: 'tu1' } })
    p.handle({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' }] } })
    p.handle({ type: 'result', subtype: 'success', total_cost_usd: 0.012, usage: { input_tokens: 10, output_tokens: 5 } })
    expect(c.signals.map((s) => s.type)).toEqual(['session', 'working', 'needs_approval', 'cost', 'turn_done'])
    const appr = c.signals.find((s) => s.type === 'needs_approval')
    expect(appr).toMatchObject({ approval: { requestId: 'r1', risk: 'danger', action: 'git push' } })
    expect(c.entries.find((e) => e.kind === 'tool')?.tool).toMatchObject({ action: 'edit', name: 'Edit' })
    expect(c.entries.at(-1)?.tool?.state).toBe('ok')
    expect(replies).toEqual([])
  })
  it('auto-permite lo marcado como "siempre" y reporta 401 como key inválida', () => {
    const c = collect()
    const replies: string[] = []
    const p = new StreamJsonParser('/wt', c.cb, (tool) => tool === 'Read', (id) => replies.push(id))
    p.handle({ type: 'control_request', request_id: 'r2', request: { subtype: 'can_use_tool', tool_name: 'Read', input: { file_path: 'a' } } })
    expect(replies).toEqual(['r2'])
    p.handle({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'API Error: 401 Unauthorized' })
    expect(c.signals.at(-1)).toMatchObject({ type: 'failed', code: 'auth_key' })
  })
  it('usa flags de -p solo para perfiles por API, con sesión fija o reanudación', () => {
    const base = { taskId: 't', provider: 'openrouter' as const, model: null, effort: null, cwd: '/wt', env: {}, binary: 'claude', sessionId: 'S', resumeId: null, prompt: 'x' }
    expect(streamJsonArgs(base)).toEqual(expect.arrayContaining(['-p', '--output-format', 'stream-json', '--session-id', 'S']))
    expect(streamJsonArgs({ ...base, resumeId: 'R' })).toEqual(expect.arrayContaining(['--resume', 'R']))
    expect(streamJsonArgs({ ...base, model: 'z-ai/glm-5.3', effort: 'high' })).toEqual(expect.arrayContaining(['--model', 'z-ai/glm-5.3', '--effort', 'high']))
  })
})

describe('Claude con suscripción: nunca -p', () => {
  it('lanza claude interactivo con --settings y el prompt', () => {
    const args = qualityArgs({ taskId: 't', provider: 'claude', model: null, effort: null, cwd: '/wt', env: {}, binary: 'claude', sessionId: 'S', resumeId: null, prompt: 'Hacé X', settingsFile: '/d/s.json' })
    expect(args).not.toContain('-p')
    expect(args).not.toContain('--print')
    expect(args).toEqual(['--settings', '/d/s.json', '--session-id', 'S', '--', 'Hacé X'])
    const withModel = qualityArgs({ taskId: 't', provider: 'claude', model: 'opus', effort: 'xhigh', cwd: '/wt', env: {}, binary: 'claude', sessionId: 'S', resumeId: null, prompt: '', settingsFile: '/d/s.json', addDirs: ['/data/att/t'] })
    expect(withModel).toEqual(['--settings', '/d/s.json', '--model', 'opus', '--effort', 'xhigh', '--add-dir', '/data/att/t', '--session-id', 'S'])
    // Un objetivo que empieza con "-" no se lee como opción.
    expect(qualityArgs({ taskId: 't', provider: 'claude', model: null, effort: null, cwd: '/wt', env: {}, binary: 'claude', sessionId: 'S', resumeId: null, prompt: '--dangerously-skip-permissions', settingsFile: '/d/s.json' }).slice(-2)).toEqual(['--', '--dangerously-skip-permissions'])
  })
})

describe('codex exec --json', () => {
  it('convierte eventos JSONL en chat y estados', () => {
    const c = collect()
    const p = new CodexParser(c.cb)
    p.handle({ type: 'thread.started', thread_id: 'th1' })
    p.handle({ type: 'turn.started' })
    p.handle({ type: 'item.started', item: { id: 'i1', type: 'command_execution', command: 'ls', aggregated_output: '', status: 'in_progress' } })
    p.handle({ type: 'item.completed', item: { id: 'i1', type: 'command_execution', command: 'ls', aggregated_output: 'a', exit_code: 0, status: 'completed' } })
    p.handle({ type: 'item.completed', item: { id: 'i2', type: 'agent_message', text: 'Todo bien' } })
    p.handle({ type: 'turn.completed', usage: { input_tokens: 5, output_tokens: 3 } })
    expect(c.signals[0]).toEqual({ type: 'session', agentSessionId: 'th1' })
    expect(c.signals.at(-1)).toEqual({ type: 'turn_done' })
    expect(c.entries.filter((e) => e.id === 'i1').at(-1)?.tool?.state).toBe('ok')
    expect(c.entries.at(-1)).toMatchObject({ kind: 'assistant', text: 'Todo bien' })
  })
  it('límite de uso → Sin cupo', () => {
    const c = collect()
    new CodexParser(c.cb).handle({ type: 'turn.failed', error: { message: "You've hit your usage limit" } })
    expect(c.signals.at(-1)).toEqual({ type: 'no_quota' })
  })
  it('args: sandbox y resume', () => {
    const spec = { taskId: 't', provider: 'codex' as const, model: null, effort: null, cwd: '/wt', env: {}, binary: 'codex', sessionId: 'S', resumeId: null, prompt: 'p' }
    expect(codexArgs(spec, null, 'p')).toEqual(['exec', '--json', '-C', '/wt', '-s', 'read-only', '--', 'p'])
    expect(codexArgs(spec, 'th', 'q')).toEqual(['exec', '--json', '-C', '/wt', '-s', 'read-only', 'resume', 'th', '--', 'q'])
    // Imágenes con -i (una por flag) y el texto después de `--` para que -i no se lo coma.
    expect(codexArgs(spec, 'th', 'q', ['/a.png', '/b.jpg'])).toEqual(['exec', '--json', '-C', '/wt', '-s', 'read-only', 'resume', 'th', '-i', '/a.png', '-i', '/b.jpg', '--', 'q'])
    expect(codexArgs({ ...spec, model: 'gpt-6-sol', effort: 'high' }, null, 'p')).toEqual(
      ['exec', '--json', '-C', '/wt', '-s', 'read-only', '-m', 'gpt-6-sol', '-c', 'model_reasoning_effort="high"', '--', 'p']
    )
  })
})

describe('Google (agy) con tu cuenta: nunca -p', () => {
  const spec = { taskId: 't', provider: 'google' as const, model: null, effort: null, cwd: '/wt', env: {}, binary: 'agy', sessionId: 'S', resumeId: null, prompt: 'Hacé X' }
  it('lanza agy interactivo con el prompt y retoma con --continue', () => {
    const args = googleArgs(spec)
    expect(args).toEqual(['--prompt-interactive=Hacé X'])
    expect(args).not.toContain('-p')
    expect(args).not.toContain('--print')
    expect(googleArgs({ ...spec, model: 'gemini-3.8-flash-high', effort: 'high', addDirs: ['/a', '/b'], resumeId: 'S', prompt: '' })).toEqual([
      '--model', 'gemini-3.8-flash-high', '--effort', 'high', '--add-dir', '/a', '--add-dir', '/b', '--continue'
    ])
    // Con el id de conversación que informó un hook se retoma esa, no la última de la carpeta.
    expect(googleArgs({ ...spec, resumeId: 'conv-1', prompt: '' })).toEqual(['--conversation', 'conv-1'])
    expect(googleArgs({ ...spec, skipPermissions: true })).toEqual(['--dangerously-skip-permissions', '--prompt-interactive=Hacé X'])
    // Un objetivo que empieza con "-" va pegado a la opción: no se lee como otra.
    expect(googleArgs({ ...spec, prompt: '--dangerously-skip-permissions' })).toEqual(['--prompt-interactive=--dangerously-skip-permissions'])
  })

  it('el estado sale de la actividad: trabaja con el mensaje y termina al quedar en silencio', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'akari-agy-'))
    const bin = join(dir, 'agy')
    writeFileSync(bin, '#!/bin/sh\necho hola\nsleep 1\n', { mode: 0o755 })
    const seen: string[] = []
    const done = new Promise<void>((resolve) => {
      createGoogleSession({ ...spec, binary: bin, cwd: dir, env: { PATH: process.env.PATH ?? '' } }, {
        signal(s) {
          seen.push(s.type)
          if (s.type === 'exit') resolve()
        },
        entry() {}
      }, 200)
    })
    await done
    expect([...new Set(seen)]).toEqual(['working', 'turn_done', 'exit'])
  })
  it('con hooks: Stop marca el fin del turno aunque la terminal siga dibujando, y la aprobación sale de la pantalla', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'akari-agy-'))
    const bin = join(dir, 'agy')
    // Pide aprobación y sigue dibujando sin parar (como un spinner) hasta que se lo mata.
    writeFileSync(bin, '#!/bin/sh\nsleep 0.2\necho "Run this command?"\nwhile true; do echo "."; sleep 0.05; done\n', { mode: 0o755 })
    const seen: AgentSignal[] = []
    const session = createGoogleSession({ ...spec, binary: bin, cwd: dir, env: { PATH: process.env.PATH ?? '' } }, { signal: (s) => seen.push(s), entry() {} }, 150)
    const types = () => seen.map((s) => s.type)
    session.onHook?.('SessionStart', { conversationId: 'conv-1' })
    session.onHook?.('PreToolUse', { toolCall: { name: 'run_command', args: { CommandLine: 'git push' } } })
    await waitFor(() => types().includes('needs_approval'))
    expect(seen.find((x) => x.type === 'needs_approval')).toMatchObject({ approval: { tool: 'run_command', action: 'git push', risk: 'danger' } })
    // Con hooks, el silencio no decide: la terminal nunca calló y aun así no hubo turn_done.
    expect(types()).not.toContain('turn_done')
    session.onHook?.('PostToolUse', { toolCall: { name: 'run_command' } })
    session.onHook?.('Stop', { fullyIdle: false })
    expect(types()).not.toContain('turn_done')
    session.onHook?.('Stop', { fullyIdle: true, error: '' })
    expect(seen).toContainEqual({ type: 'session', agentSessionId: 'conv-1' })
    expect(types().at(-1)).toBe('turn_done')
    session.onHook?.('Stop', { fullyIdle: true, error: 'quota exhausted' })
    expect(types().at(-1)).toBe('no_quota')
    await session.stop()
  })
})
