import type { FlowRun, PauseReason, StageResult, StageSnapshot, Verdict } from '../shared/flows'
import { VERDICTS } from '../shared/flows'
import type { GuideLevel } from '../shared/types'

// La máquina de estados de un flujo, sin efectos (spec: docs/specs/flujos.md §5). El runner (`flows.ts`) aplica los efectos.
// La salida de un bot es NO confiable: lo único que se lee de ella es un veredicto de tres valores fijos, y ese veredicto
// solo elige entre las aristas que el flujo ya tiene (seguir, o volver a `backTo`). Nada más.

export const RESULT_TAG = 'resultado_etapa'

/** Lo que se agrega al último paso de cada etapa. */
export const VERDICT_INSTRUCTION = [
  'Cuando termines, cerrá tu respuesta con este bloque, exactamente así y al final de todo:',
  `<${RESULT_TAG}>`,
  `veredicto: ${VERDICTS.join(' | ')}`,
  'resumen: (una o dos frases con lo que hiciste o encontraste)',
  'notas: (opcional: lo que la próxima etapa o la persona tiene que saber)',
  `</${RESULT_TAG}>`,
  'Usá «necesita_arreglos» si hay algo que corregir en una etapa anterior y «bloqueado» si no podés seguir sin ayuda.'
].join('\n')

export const ASK_VERDICT = `Te faltó el bloque de resultado (o no se pudo leer). Respondé solo con el bloque, sin cambiar nada más:\n\n${VERDICT_INSTRUCTION}`

const BLOCK = new RegExp(`<${RESULT_TAG}>([\\s\\S]*?)</${RESULT_TAG}>`, 'gi')

/** Bloques que el bot puede dejar al final de cualquier tarea (los procesa la app aparte). */
const SIDE_BLOCKS = /<(aprendizaje|memoria)>[\s\S]*?<\/\1>/gi

/** El ÚLTIMO bloque, si es lo último de la respuesta (salvo aprendizaje o memoria); `veredicto` una sola vez y con un valor permitido. Si no, null. */
export function parseStageResult(text: string): { verdict: Verdict; summary: string; notes: string } | null {
  const blocks = [...text.matchAll(BLOCK)]
  const last = blocks.at(-1)
  if (!last || text.slice(last.index! + last[0].length).replace(SIDE_BLOCKS, '').trim()) return null
  const fields = new Map<string, string[]>()
  for (const line of last[1]!.split('\n')) {
    const m = /^\s*([a-záéíóúñ_]+)\s*:\s*(.*?)\s*$/i.exec(line)
    if (m) fields.set(m[1]!.toLowerCase(), [...(fields.get(m[1]!.toLowerCase()) ?? []), m[2]!])
  }
  const v = fields.get('veredicto') ?? []
  if (v.length !== 1) return null
  const verdict = v[0]!.toLowerCase() as Verdict
  if (!VERDICTS.includes(verdict)) return null
  return { verdict, summary: (fields.get('resumen')?.[0] ?? '').slice(0, 500), notes: (fields.get('notas')?.[0] ?? '').slice(0, 2000) }
}

/** La respuesta sin los bloques de resultado, aprendizaje ni memoria: lo que pasa a la próxima etapa. */
export const stageText = (text: string) => text.replace(BLOCK, '').replace(SIDE_BLOCKS, '').trim()

/** ¿Pausa al terminar esta etapa? Guiado: siempre. Estándar: si terminó en un paso de plan. Experto: solo la pausa manual. */
export function pauseAfterStage(s: Pick<StageSnapshot, 'pauseAfter' | 'endsWithPlan'>, guide: GuideLevel): boolean {
  return s.pauseAfter || guide === 'guided' || (guide === 'standard' && s.endsWithPlan)
}

export type FlowEvent =
  | { type: 'ready' }
  | { type: 'stageDone'; result: StageResult }
  | { type: 'stageFailed'; reason: 'error' | 'no_quota' | 'timeout'; detail?: string }
  | { type: 'budget'; detail: string }
  /** La etapa quedó preparada (suscripción de Claude o Google sin la persona). */
  | { type: 'waiting' }
  /** La persona lanzó la etapa preparada (o cambió de modo y la reanudó). */
  | { type: 'started' }
  | { type: 'approve'; carry?: string }
  | { type: 'chooseVerdict'; verdict: Verdict }
  | { type: 'retry'; carry?: string }
  | { type: 'cancel' }

export type FlowEffect =
  /** `attended`: la persona está (lanzó o aprobó): una etapa con suscripción puede arrancar. */
  | { type: 'startStage'; stage: number; carry: string; attended: boolean }
  | { type: 'resumeStage' }
  | { type: 'askVerdict' }
  | { type: 'stopStage' }
  | { type: 'finish' }

type Out = { run: FlowRun; effects: FlowEffect[] }

const pause = (run: FlowRun, reason: PauseReason, detail?: string): Out => ({ run: { ...run, status: 'paused', pause: { reason, ...(detail ? { detail } : {}) } }, effects: [] })
const fail = (run: FlowRun, reason: PauseReason, detail?: string): Out => ({ run: { ...run, status: 'failed', pause: { reason, ...(detail ? { detail } : {}) } }, effects: [] })
const goTo = (run: FlowRun, stage: number, carry: string, attended: boolean): Out => ({
  run: { ...run, status: 'running', pause: null, stage, carry, awaitingVerdict: false },
  effects: [{ type: 'startStage', stage, carry, attended }]
})
const done = (run: FlowRun): Out => ({ run: { ...run, status: 'done', pause: null, awaitingVerdict: false }, effects: [{ type: 'finish' }] })

/** Seguir hacia adelante desde la etapa actual. */
function forward(run: FlowRun, attended: boolean): Out {
  const next = run.stage + 1
  return next >= run.stages.length ? done(run) : goTo(run, next, run.carry, attended)
}

/** Qué hacer con el veredicto de la etapa actual (el resultado ya está guardado en su intento). */
function decide(run: FlowRun, verdict: Verdict | null): Out {
  const cur = run.stages[run.stage]!
  if (!verdict) return pause(run, 'bad_verdict')
  if (verdict === 'bloqueado') return fail(run, 'blocked')
  if (verdict === 'necesita_arreglos') {
    const target = cur.backTo ? run.stages.findIndex((s) => s.id === cur.backTo) : -1
    // Solo una arista que el flujo ya define, y solo hacia atrás.
    if (target < 0 || target >= run.stage) return pause(run, 'needs_fixes')
    const n = run.loops[cur.id] ?? 0
    if (n >= run.maxLoops) return pause(run, 'loop_limit', String(run.maxLoops))
    return goTo({ ...run, loops: { ...run.loops, [cur.id]: n + 1 } }, target, run.carry, false)
  }
  if (run.stage + 1 < run.stages.length && pauseAfterStage(cur, run.guide)) return pause(run, 'approval')
  return forward(run, false)
}

const withResult = (run: FlowRun, result: StageResult, now: number): FlowRun => ({
  ...run,
  carry: result.text,
  awaitingVerdict: false,
  attempts: run.attempts.map((a, i) => (i === run.attempts.length - 1 ? { ...a, result, endedAt: now } : a))
})

export function reduce(run: FlowRun, e: FlowEvent, now = Date.now()): Out {
  const st = run.status
  const reason = run.pause?.reason
  const final = st === 'done' || st === 'cancelled'
  if (final) return { run, effects: [] }
  switch (e.type) {
    case 'ready':
      return st === 'pending' ? goTo(run, 0, '', true) : { run, effects: [] }
    case 'stageDone':
      if (st !== 'running') return { run, effects: [] }
      return decide(withResult(run, e.result, now), e.result.verdict)
    case 'stageFailed':
      if (st !== 'running') return { run, effects: [] }
      return { ...fail(run, e.reason, e.detail), effects: e.reason === 'timeout' ? [{ type: 'stopStage' }] : [] }
    case 'budget':
      if (st !== 'running') return { run, effects: [] }
      return { ...pause(run, 'budget', e.detail), effects: [{ type: 'stopStage' }] }
    case 'waiting':
      return st === 'running' ? pause(run, 'needs_you') : { run, effects: [] }
    case 'started':
      if ((st === 'paused' && (reason === 'needs_you' || reason === 'budget')) || st === 'failed') return { run: { ...run, status: 'running', pause: null }, effects: [] }
      return { run, effects: [] }
    case 'approve': {
      if (st !== 'paused' || !(reason === 'approval' || reason === 'loop_limit' || reason === 'needs_fixes')) return { run, effects: [] }
      return forward({ ...run, carry: e.carry ?? run.carry }, true)
    }
    case 'chooseVerdict': {
      if (st !== 'paused' || reason !== 'bad_verdict') return { run, effects: [] }
      const last = run.attempts.at(-1)
      const base: FlowRun = { ...run, status: 'running', pause: null }
      const next = last?.result ? withResult(base, { ...last.result, verdict: e.verdict }, now) : base
      const out = decide(next, e.verdict)
      // La persona eligió: está presente para lo que siga.
      return { ...out, effects: out.effects.map((x) => (x.type === 'startStage' ? { ...x, attended: true } : x)) }
    }
    case 'retry': {
      if (st !== 'failed' && !(st === 'paused' && (reason === 'budget' || reason === 'bad_verdict' || reason === 'needs_you'))) return { run, effects: [] }
      const last = run.attempts.at(-1)
      if (!last) return goTo(run, 0, e.carry ?? '', true)
      // Bloqueada: otro intento de la misma etapa, con lo que recibió (o lo que la persona corrigió).
      if (reason === 'blocked') return goTo(run, run.stage, e.carry ?? last.input, true)
      if (reason === 'bad_verdict') return { run: { ...run, status: 'running', pause: null, awaitingVerdict: true }, effects: [{ type: 'askVerdict' }] }
      return { run: { ...run, status: 'running', pause: null }, effects: [{ type: 'resumeStage' }] }
    }
    case 'cancel':
      return { run: { ...run, status: 'cancelled', pause: null, awaitingVerdict: false }, effects: [{ type: 'stopStage' }, { type: 'finish' }] }
  }
}
