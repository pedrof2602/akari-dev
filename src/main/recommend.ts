import type { ModeId } from '../shared/types'

// Recomendación de modo por reglas simples y explicables, sin llamar a ningún modelo (PROMPT, MODOS).

export interface Recommendation {
  mode: ModeId
  reason: 'review' | 'design' | 'hard_bug' | 'long' | 'small' | 'tests' | 'docs' | 'rename' | 'default'
}

// Límites de palabra que entienden tildes (\b de JS solo conoce ASCII).
const w = (alts: string, suffix = '') => new RegExp(`(^|[^\\p{L}])(${alts})${suffix}`, 'iu')
const END = '(?![\\p{L}])'

const RULES: { re: RegExp; mode: ModeId; reason: Recommendation['reason'] }[] = [
  { re: w('revis[aá]|revisión|segunda opini[oó]n|audit[aá]|auditor[ií]a|review|second opinion|audit', END), mode: 'second', reason: 'review' },
  { re: w('diseñ|disen|arquitectura|architect|design|migr[aá]|migrat'), mode: 'quality', reason: 'design' },
  { re: w('(bug|error|falla|crash|rompe|broken).*(raro|dif[ií]cil|intermitente|a veces|hard|flaky|random)'), mode: 'quality', reason: 'hard_bug' },
  { re: w('tests?|pruebas?|cobertura|coverage', END), mode: 'economic', reason: 'tests' },
  { re: w('docs?|documentaci[oó]n|readme|comentarios|comments|changelog', END), mode: 'economic', reason: 'docs' },
  { re: w('renombr|rename|typo|formato|format|lint'), mode: 'economic', reason: 'rename' }
]

export function recommendMode(goal: string, economicAvailable: boolean): Recommendation {
  const text = goal.trim()
  let rec: Recommendation = { mode: 'quality', reason: 'default' }
  const hit = RULES.find((r) => r.re.test(text))
  if (hit) rec = { mode: hit.mode, reason: hit.reason }
  else if (text.length > 400 || text.split('\n').length > 6) rec = { mode: 'quality', reason: 'long' }
  else if (text.length > 0 && text.length < 80) rec = { mode: 'economic', reason: 'small' }
  // Sin key de OpenRouter, Económico no se puede usar: caer a Calidad con la misma explicación honesta.
  if (rec.mode === 'economic' && !economicAvailable) rec = { mode: 'quality', reason: 'default' }
  return rec
}
