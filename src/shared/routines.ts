/** Próxima vez que cae `HH:MM` en alguno de `days` (0 = domingo), contando desde `from` (excluido). */
export function nextAt(days: number[], at: string, from: number): number | null {
  const [h, m] = at.split(':').map(Number) as [number, number]
  for (let i = 0; i <= 7; i++) {
    const d = new Date(from)
    d.setDate(d.getDate() + i)
    d.setHours(h, m, 0, 0)
    if (d.getTime() > from && days.includes(d.getDay())) return d.getTime()
  }
  return null
}

import type { RoutineTrigger } from './types'

const HOUR = 3_600_000

/**
 * Las próximas `count` ejecuciones de un disparador programado, desde `from` (excluido). "Cada N horas" cuenta desde
 * `base` (la última corrida; si no hubo, `from`). Los disparadores de GitHub no tienen horario: devuelven [].
 */
export function nextRuns(g: RoutineTrigger, from: number, count: number, base?: number): number[] {
  if (g.kind === 'at') {
    const out: number[] = []
    for (let t = from; out.length < count; ) {
      const n = nextAt(g.days, g.at, t)
      if (n === null) break
      out.push(n)
      t = n
    }
    return out
  }
  if (g.kind === 'every') {
    const step = g.hours * HOUR
    const first = Math.max((base ?? from) + step, from + 1)
    return Array.from({ length: count }, (_, i) => first + i * step)
  }
  return []
}

/** La ejecución más reciente que debió caer en (`since`, `now`], o null: sirve para detectar las que se perdieron. */
export function lastOccurrence(g: RoutineTrigger, since: number, now: number, base?: number): number | null {
  if (g.kind === 'every') {
    const due = (base ?? since) + g.hours * HOUR
    return due > since && due <= now ? due : null
  }
  if (g.kind !== 'at') return null
  const [h, m] = g.at.split(':').map(Number) as [number, number]
  // Hasta 15 días atrás alcanza para avisar de una ausencia larga (más allá, el aviso es el mismo).
  for (let back = 0; back <= 15; back++) {
    const d = new Date(now)
    d.setDate(d.getDate() - back)
    d.setHours(h, m, 0, 0)
    if (d.getTime() > now) continue
    if (d.getTime() <= since) break
    if (g.days.includes(d.getDay())) return d.getTime()
  }
  return null
}
