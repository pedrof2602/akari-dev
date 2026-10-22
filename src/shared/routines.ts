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
