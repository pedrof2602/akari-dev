import { spawn } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { isAlive, processTree, terminateTree } from '../src/main/procTree'

describe('cierre ordenado del árbol de procesos', () => {
  it('termina un hijo que ignora SIGHUP en menos de 5 s', async () => {
    const p = spawn('/bin/sh', ['-c', "trap '' HUP; sleep 60 & wait"], { detached: true, stdio: 'ignore' })
    await new Promise((r) => setTimeout(r, 200))
    const tree = processTree(p.pid!)
    expect(tree.length).toBeGreaterThanOrEqual(2)
    const t0 = Date.now()
    await terminateTree(p.pid!)
    expect(Date.now() - t0).toBeLessThan(5000)
    expect(tree.filter(isAlive)).toEqual([])
  })
  it('nunca alcanza procesos fuera del árbol', async () => {
    const outside = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
    const inside = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
    await terminateTree(inside.pid!, 300)
    expect(isAlive(outside.pid!)).toBe(true)
    expect(isAlive(process.pid)).toBe(true)
    outside.kill('SIGKILL')
  })
})
