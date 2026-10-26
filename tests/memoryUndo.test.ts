import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { BotInput } from '../src/main/bots'
import { TaskError } from '../src/main/tasks'
import { MEMORY_CAPS } from '../src/shared/memory'
import { OR, makeRepo, setup } from './helpers'

const input = (): BotInput => ({
  projectId: null, name: 'Tester', icon: 'test-tube', description: 'Prueba', basePrompt: 'Probá.', suggested: OR, autonomy: 'auto',
  expert: { web: false }, skills: [], connectors: [], monthlyCapUsd: null, codexRunsCap: null
})
const block = (...ops: string[]) => `Listo.\n<memoria>\n${ops.join('\n')}\n</memoria>`
const code = (fn: () => unknown) => {
  try {
    fn()
  } catch (e) {
    return e instanceof TaskError ? e.code : `otro: ${String(e)}`
  }
  return 'no falló'
}

async function harness() {
  const h = setup((() => undefined) as never)
  const p = await h.tm.addProject(makeRepo())
  const bot = h.bots.save(input())
  const t = await h.tm.create({ projectId: p.id, goal: 'x', model: OR, botId: bot.id })
  const file = (name: string) => join(h.memory.folder(name === 'persona.md' ? null : p.id), name)
  return { ...h, p, bot, t, file }
}

describe('memoria: deshacer', () => {
  it('deshace un cambio de perfil que la persona aceptó', async () => {
    const h = await harness()
    h.memory.edit('user', null, null, 'habla español')
    const [c] = h.memory.propose(h.bot.id, h.t.id, block('<agregar destino="persona">prefiere respuestas cortas</agregar>'))
    const acc = h.memory.accept(c!.id)
    expect(readFileSync(h.file('persona.md'), 'utf8')).toBe('habla español\nprefiere respuestas cortas')
    expect(h.memory.undo(acc.id).status).toBe('undone')
    expect(readFileSync(h.file('persona.md'), 'utf8')).toBe('habla español')
  })

  it('no se puede deshacer dos veces', async () => {
    const h = await harness()
    const [c] = h.memory.propose(h.bot.id, h.t.id, block('<agregar>a</agregar>'))
    h.memory.undo(c!.id)
    expect(code(() => h.memory.undo(c!.id))).toBe('memory_stale')
    expect(readFileSync(h.file('proyecto.md'), 'utf8')).toBe('')
  })

  it('deshace un reemplazo y una baja aunque la persona haya agregado líneas después', async () => {
    const h = await harness()
    h.memory.edit('project', h.p.id, null, 'usa npm\nsin emojis')
    const [rep] = h.memory.propose(h.bot.id, h.t.id, block('<reemplazar><viejo>usa npm</viejo><nuevo>usa pnpm</nuevo></reemplazar>'))
    expect(rep).toMatchObject({ status: 'applied' })
    writeFileSync(h.file('proyecto.md'), `${readFileSync(h.file('proyecto.md'), 'utf8')}\nlínea de la persona`)
    expect(h.memory.undo(rep!.id).status).toBe('undone')
    expect(readFileSync(h.file('proyecto.md'), 'utf8')).toBe('usa npm\nsin emojis\nlínea de la persona')
  })

  it('si la persona editó a mano lo agregado, no se borra a medias: queda obsoleto y el archivo intacto', async () => {
    const h = await harness()
    const [c] = h.memory.propose(h.bot.id, h.t.id, block('<agregar>usa pnpm test</agregar>'))
    writeFileSync(h.file('proyecto.md'), 'usa pnpm test -- --run')
    expect(code(() => h.memory.undo(c!.id))).toBe('memory_stale')
    expect(h.store.getMemoryChange(c!.id)!.status).toBe('stale')
    expect(readFileSync(h.file('proyecto.md'), 'utf8')).toBe('usa pnpm test -- --run')
  })

  it('aceptar un cambio ya descartado o ya aplicado da memory_stale', async () => {
    const h = await harness()
    const [a] = h.memory.propose(h.bot.id, h.t.id, block('<agregar>a</agregar>'))
    expect(code(() => h.memory.accept(a!.id))).toBe('memory_stale')
    const [u] = h.memory.propose(h.bot.id, h.t.id, block('<agregar destino="persona">b</agregar>'))
    h.memory.dismiss(u!.id)
    expect(code(() => h.memory.accept(u!.id))).toBe('memory_stale')
    expect(code(() => h.memory.undo(u!.id))).toBe('memory_stale')
  })
})

describe('memoria: edición manual', () => {
  it('respeta el tope de cada destino y pide proyecto/bot cuando corresponde', async () => {
    const h = await harness()
    expect(code(() => h.memory.edit('project', h.p.id, null, 'x'.repeat(MEMORY_CAPS.project + 1)))).toBe('memory_full')
    expect(code(() => h.memory.edit('bot', h.p.id, h.bot.id, 'x'.repeat(MEMORY_CAPS.bot + 1)))).toBe('memory_full')
    expect(code(() => h.memory.edit('project', null, null, 'x'))).toBe('invalid_input')
    h.memory.edit('project', h.p.id, null, 'x'.repeat(MEMORY_CAPS.project))
    expect(readFileSync(h.file('proyecto.md'), 'utf8')).toHaveLength(MEMORY_CAPS.project)
  })

  it('view muestra las tres memorias y los bots del proyecto', async () => {
    const h = await harness()
    h.memory.edit('project', h.p.id, null, 'P')
    h.memory.edit('user', null, null, 'U')
    h.memory.edit('bot', h.p.id, h.bot.id, 'B')
    const v = h.memory.view(h.p.id)
    expect(v).toMatchObject({ project: 'P', user: 'U' })
    expect(v.bots).toEqual([{ botId: h.bot.id, name: 'Tester', text: 'B' }])
  })
})
