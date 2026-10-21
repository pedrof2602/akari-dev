import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { sep } from 'node:path'

// Utilidades de /proc (Linux). Spec: procesos-y-terminales.md FR-006/FR-007.

interface ProcInfo {
  pid: number
  ppid: number
  pgid: number
}

function readStat(pid: number): ProcInfo | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    // El nombre del proceso va entre paréntesis y puede tener espacios: se corta después del último ')'.
    const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    return { pid, ppid: Number(rest[1]), pgid: Number(rest[2]) }
  } catch {
    return null
  }
}

function allProcs(): ProcInfo[] {
  const out: ProcInfo[] = []
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue
    const p = readStat(Number(d))
    if (p) out.push(p)
  }
  return out
}

/** Descendientes de `root` (incluido) más los miembros de su grupo de procesos. */
export function processTree(root: number): number[] {
  const procs = allProcs()
  const children = new Map<number, number[]>()
  for (const p of procs) children.set(p.ppid, [...(children.get(p.ppid) ?? []), p.pid])
  const set = new Set<number>()
  const stack = [root]
  while (stack.length) {
    const pid = stack.pop()!
    if (set.has(pid)) continue
    set.add(pid)
    stack.push(...(children.get(pid) ?? []))
  }
  for (const p of procs) if (p.pgid === root) set.add(p.pid)
  return [...set]
}

/** Ancestros de este proceso (y él mismo): nunca reciben señales. */
export function protectedPids(): Set<number> {
  const set = new Set<number>([process.pid])
  let pid = process.ppid
  while (pid > 1) {
    set.add(pid)
    const s = readStat(pid)
    if (!s) break
    pid = s.ppid
  }
  return set
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export function signalTree(root: number, signal: NodeJS.Signals): void {
  const guard = protectedPids()
  const ownGroup = readStat(process.pid)?.pgid
  if (root !== ownGroup) {
    try {
      process.kill(-root, signal)
    } catch {
      /* el grupo puede no existir */
    }
  }
  for (const pid of processTree(root)) {
    if (guard.has(pid)) continue
    try {
      process.kill(pid, signal)
    } catch {
      /* ya terminó */
    }
  }
}

/** SIGHUP → 2 s → SIGTERM → 2 s → SIGKILL al árbol (FR-006). Resuelve cuando no queda nada vivo. */
export async function terminateTree(root: number, stepMs = 2000): Promise<void> {
  const remaining = () => processTree(root).filter(isAlive)
  for (const sig of ['SIGHUP', 'SIGTERM', 'SIGKILL'] as const) {
    if (!remaining().length) return
    signalTree(root, sig)
    const until = Date.now() + stepMs
    while (Date.now() < until && remaining().length) await new Promise((r) => setTimeout(r, 50))
  }
}

/** Procesos cuyo cwd está dentro de `dir` (huérfanos de una tarea, FR-007). */
export function processesInDir(dir: string): { pid: number; cmd: string }[] {
  const out: { pid: number; cmd: string }[] = []
  const prefix = dir.endsWith(sep) ? dir : dir + sep
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue
    try {
      const cwd = readlinkSync(`/proc/${d}/cwd`)
      if (cwd === dir || cwd.startsWith(prefix)) {
        const cmd = readFileSync(`/proc/${d}/cmdline`, 'utf8').split('\0').join(' ').trim()
        out.push({ pid: Number(d), cmd })
      }
    } catch {
      /* proceso de otro usuario o ya terminó */
    }
  }
  return out
}
