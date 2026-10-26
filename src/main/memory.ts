import type { MemoryOp, MemoryReason, MemoryTarget } from '../shared/memory'

// Bloque `<memoria>` que el bot deja al final de su respuesta y cómo se aplica cada operación sobre el texto de un archivo.
// Lo escribe el modelo (no es de fiar): acá solo se valida; quién aprueba lo decide `botMemory.ts`.

/** Más operaciones por bloque que estas no tiene sentido: el resto se ignora. */
const MAX_OPS = 20

const TARGETS: Record<string, MemoryTarget> = { proyecto: 'project', project: 'project', bot: 'bot', persona: 'user', user: 'user' }

/** Los otros bloques de cierre que pueden ir después de `<memoria>` (`resultado_etapa` es `RESULT_TAG` de `flowEngine.ts`). */
const CLOSING_BLOCKS = /<(aprendizaje|resultado_etapa)>[\s\S]*?<\/\1>/gi

/**
 * Operaciones del ÚLTIMO bloque `<memoria>`, solo si es lo último de la respuesta (salvo otros bloques de cierre): uno citado
 * de un issue o en un bloque de código no se aplica. `null` = destino desconocido.
 */
export function parseMemory(text: string): (MemoryOp | null)[] {
  const last = [...text.matchAll(/<memoria>([\s\S]*?)<\/memoria>/gi)].at(-1)
  if (!last || text.slice(last.index! + last[0].length).replace(CLOSING_BLOCKS, '').trim()) return []
  const block = last[1]
  if (!block) return []
  const ops: (MemoryOp | null)[] = []
  for (const m of block.matchAll(/<(agregar|reemplazar|quitar)(?:\s+destino=(?:"([^"]*)"|'([^']*)'))?\s*>([\s\S]*?)<\/\1>/gi)) {
    if (ops.length >= MAX_OPS) break
    const kind = m[1]!.toLowerCase()
    const body = m[4]!
    const dest = m[2] ?? m[3]
    const target = dest === undefined ? 'project' : TARGETS[dest.trim().toLowerCase()]
    if (kind === 'reemplazar') {
      const oldText = /<viejo>([\s\S]*?)<\/viejo>/i.exec(body)?.[1]?.trim() ?? ''
      const newText = /<nuevo>([\s\S]*?)<\/nuevo>/i.exec(body)?.[1]?.trim() ?? ''
      if (!oldText || !newText || oldText === newText) continue
      ops.push(target ? { kind: 'replace', target, oldText, newText } : null)
    } else {
      const t = body.trim()
      if (!t) continue
      ops.push(!target ? null : kind === 'agregar' ? { kind: 'add', target, text: t } : { kind: 'remove', target, oldText: t })
    }
  }
  return ops
}

/** `s` está en `text` como líneas enteras (no como parte de otra línea). */
export const wholeLines = (text: string, s: string) => `\n${text}\n`.includes(`\n${s}\n`)

/** Cuántas veces aparece `s` en `text` (0, 1 o 2 = más de una). */
function count(text: string, s: string): 0 | 1 | 2 {
  const i = text.indexOf(s)
  if (i < 0) return 0
  return text.indexOf(s, i + 1) >= 0 ? 2 : 1
}

/** El texto del archivo después de la operación, o por qué no se puede. */
export function applyOp(cur: string, op: MemoryOp, cap: number): { ok: true; text: string } | { ok: false; reason: MemoryReason } {
  let next: string
  if (op.kind === 'add') {
    if (wholeLines(cur, op.text)) return { ok: false, reason: 'duplicate' }
    next = cur.trim() ? `${cur.trimEnd()}\n${op.text}` : op.text
  } else {
    const n = count(cur, op.oldText)
    if (n === 0) return { ok: false, reason: 'not_found' }
    if (n === 2) return { ok: false, reason: 'ambiguous' }
    const i = cur.indexOf(op.oldText)
    let before = cur.slice(0, i)
    const after = cur.slice(i + op.oldText.length)
    if (op.kind === 'replace') next = before + op.newText + after
    else {
      // Quitar una línea entera no deja una línea vacía en su lugar.
      if (before.endsWith('\n') && (after.startsWith('\n') || !after)) before = before.slice(0, -1)
      next = (before + after).replace(/^\n+/, '')
    }
  }
  // Un archivo que ya pasa el tope (editado a mano) se puede achicar aunque siga pasado: si no, nadie podría consolidarlo.
  if (next.length > cap && next.length >= cur.length) return { ok: false, reason: 'full' }
  return { ok: true, text: next }
}

/** La operación que deshace a otra (para cuando el archivo cambió después y no alcanza con volver al texto anterior). */
export function invertOp(op: MemoryOp): MemoryOp {
  if (op.kind === 'add') return { kind: 'remove', target: op.target, oldText: op.text }
  if (op.kind === 'remove') return { kind: 'add', target: op.target, text: op.oldText }
  return { kind: 'replace', target: op.target, oldText: op.newText, newText: op.oldText }
}

/** Clave de una operación para no repetirla (no depende del orden de las propiedades del objeto). */
export function opKey(op: MemoryOp | null): string {
  if (!op) return 'null'
  return JSON.stringify(op.kind === 'add' ? [op.kind, op.target, op.text] : op.kind === 'replace' ? [op.kind, op.target, op.oldText, op.newText] : [op.kind, op.target, op.oldText])
}

/** Texto nuevo que trae la operación (lo que se escanea en busca de algo riesgoso). */
export const opText = (op: MemoryOp): string => (op.kind === 'add' ? op.text : op.kind === 'replace' ? op.newText : '')

/**
 * Valores de credenciales (no sus nombres: esos ya los marca `scanSkill`). Lista mínima: puede haber falsos positivos (quedan
 * pendientes, no se pierden) y claves que no detecte.
 */
const SECRET_VALUES: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{20,}/g, // Anthropic (sk-ant-), OpenRouter (sk-or-), OpenAI
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
  /\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]{5,}/g, // JWT
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S{8,}/gi
]

export const hasSecretValue = (text: string): boolean => SECRET_VALUES.some((re) => text.search(re) >= 0)

/** El texto con cada valor de credencial reemplazado por `[oculto]` (para lo que se guarda en el registro). */
export const maskSecrets = (text: string): string => SECRET_VALUES.reduce((t, re) => t.replace(re, '[oculto]'), text)
