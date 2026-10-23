import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { BOT_ICONS, botSlug, type AuditEntry, type Bot, type BotPending, type ImportPreview } from '../shared/bots'
import { modelChoiceSchema } from '../shared/settings'
import { SPECKIT_COMMANDS, type Procedure } from '../shared/types'
import { freeBotName } from './bots'
import type { Store } from './db'
import { parseGitHubUrl, scanSkill } from './skills'
import { TaskError } from './tasks'

// Exportar e importar bots como un archivo único y legible (Markdown). Spec: docs/specs/bots.md §4.
// - Exportar: solo lo que define al bot (prompt, permisos, procedimientos, habilidades propias). Nunca memoria, claves, tokens
//   ni credenciales de conectores (los conectores salen por nombre); además se tacha cualquier cosa con forma de secreto.
// - Importar: contenido de terceros. Se valida con un esquema cerrado, se muestra TODO antes de instalar y el bot arranca
//   en solo lectura y sin conectores hasta que la persona apruebe.

const MAX_FILE = 1024 * 1024
const text = (n: number) => z.string().max(n)
// v1 (hasta la versión con "recetas"): pasos con `run`. Se siguen importando.
const stepV1 = z.object({ name: z.string().min(1).max(120), run: z.enum(['interactive', 'solo']), model: modelChoiceSchema.nullable(), prompt: text(20_000) }).strict()
const stepSchema = z
  .object({ name: z.string().min(1).max(120), model: modelChoiceSchema.nullable(), prompt: text(20_000), pause: z.boolean(), plan: z.boolean().optional(), speckit: z.enum(SPECKIT_COMMANDS).optional() })
  .strict()
const procedureSchema = z.object({ name: z.string().min(1).max(120), key: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(), steps: z.array(stepSchema).min(1).max(20) }).strict()
/** Lo que define a un bot, sin el encabezado del archivo (un flujo exportado lo repite por cada bot). */
export const botBodySchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    icon: z.string().max(40),
    description: text(400),
    basePrompt: z.string().trim().min(1).max(20_000),
    autonomy: z.enum(['read', 'ask', 'auto']),
    expert: z.object({ web: z.boolean() }).strict(),
    suggested: modelChoiceSchema.nullable(),
    skills: z.array(z.string().min(1).max(200)).max(50),
    /** De dónde se instaló cada una de `skills`: solo enlaces https de GitHub (es contenido de terceros). */
    skillSources: z.record(z.string(), z.string().max(500).refine((u) => !!parseGitHubUrl(u))).optional(),
    ownSkills: z.array(z.object({ name: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/), description: z.string().min(1).max(400), body: z.string().min(1).max(100_000) }).strict()).max(20),
    connectors: z.array(z.string().min(1).max(200)).max(50),
    procedures: z.array(procedureSchema).max(10)
  })
  .strict()
export type BotBody = z.infer<typeof botBodySchema>
const fileV2 = botBodySchema.extend({ format: z.literal('akari-bot'), version: z.literal(2) }).strict()
const fileV1 = botBodySchema
  .omit({ procedures: true })
  .extend({ format: z.literal('akari-bot'), version: z.literal(1), recipes: z.array(z.object({ name: z.string().min(1).max(120), steps: z.array(stepV1).min(1).max(20) }).strict()).max(10) })
  .strict()
export type BotFile = z.infer<typeof fileV2>

const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/g,
  /\b(?:api[_-]?key|token|secret|password|passwd)\b\s*[:=]\s*['"]?[A-Za-z0-9_\-./+=]{12,}['"]?/gi
]

/** Tacha lo que tiene forma de secreto y cualquiera de las claves guardadas en la app. */
export function redactSecrets(input: string, known: readonly string[] = []): { text: string; count: number } {
  let count = 0
  let out = input
  for (const v of known) {
    if (v.length >= 8 && out.includes(v)) {
      count += out.split(v).length - 1
      out = out.split(v).join('[REDACTADO]')
    }
  }
  for (const re of SECRET_PATTERNS) out = out.replace(re, () => (count++, '[REDACTADO]'))
  return { text: out, count }
}

/** El archivo que se exporta: una lista cerrada de campos; no hay por dónde colar memoria ni credenciales. */
export function buildBotFile(bot: Bot, procedures: Procedure[], ownSkills: BotFile['ownSkills'], known: readonly string[], skillSources: Record<string, string> = {}): { file: BotFile; redactions: number } {
  let redactions = 0
  const clean = (s: string) => {
    const r = redactSecrets(s, known)
    redactions += r.count
    return r.text
  }
  const file: BotFile = {
    format: 'akari-bot',
    version: 2,
    name: bot.name,
    icon: bot.icon,
    description: clean(bot.description),
    basePrompt: clean(bot.basePrompt),
    autonomy: bot.autonomy,
    expert: { web: bot.expert.web },
    suggested: bot.suggested,
    skills: bot.skills,
    ...(Object.keys(skillSources).length ? { skillSources } : {}),
    ownSkills: ownSkills.map((s) => ({ name: s.name, description: clean(s.description), body: clean(s.body) })),
    connectors: bot.connectors,
    procedures: procedures.map((p) => ({
      name: clean(p.name),
      ...(p.key ? { key: p.key } : {}),
      steps: p.steps.map((n) => ({ name: clean(n.name), model: n.model, prompt: clean(n.prompt), pause: n.pause, ...(n.plan ? { plan: true } : {}), ...(n.speckit ? { speckit: n.speckit } : {}) }))
    }))
  }
  return { file, redactions }
}

const LEVEL = { read: 'solo lectura', ask: 'propone y pregunta', auto: 'autónomo dentro de su carpeta' } as const

/** Markdown legible con el encabezado de metadatos (JSON) que lee el importador. */
export function renderBotFile(f: BotFile): string {
  return [
    `# ${f.name}`,
    '',
    f.description,
    '',
    '<!-- Archivo de bot de Akari Dev. Lo que importa es el bloque JSON de abajo; el resto es la misma información para leerla. -->',
    '```json akari-bot',
    JSON.stringify(f, null, 2),
    '```',
    '',
    ...renderBotBody(f, '##')
  ].join('\n')
}

/** La parte legible de un bot (también va dentro de un flujo exportado, un nivel más abajo). */
export function renderBotBody(f: BotBody, h: string): string[] {
  return [
    `${h} Permisos`,
    `Nivel: ${LEVEL[f.autonomy]}. Conectores pedidos: ${f.connectors.length ? f.connectors.join(', ') : 'ninguno'}. Habilidades: ${[...f.skills.map((n) => (f.skillSources?.[n] ? `${n} (${f.skillSources[n]})` : n)), ...f.ownSkills.map((s) => s.name)].join(', ') || 'ninguna'}.`,
    '',
    `${h} Prompt base`,
    f.basePrompt,
    '',
    ...f.procedures.flatMap((r) => ['', `${h} Procedimiento: ${r.name}`, ...r.steps.map((s, i) => `${i + 1}. **${s.name}** (${s.pause ? 'espera tu aprobación' : 'sigue solo'})\n\n${s.prompt}`)]),
    ...f.ownSkills.flatMap((s) => ['', `${h} Habilidad propia: ${s.name}`, s.description, '', s.body]),
    ''
  ]
}

/** v1 → v2: `run` pasa a `pause`. */
function upgrade(raw: unknown): BotFile {
  const v = (raw as { version?: unknown })?.version
  if (v === 2) return fileV2.parse(raw)
  const { recipes, ...rest } = fileV1.parse(raw)
  return { ...rest, version: 2, procedures: recipes.map((r) => ({ name: r.name, steps: r.steps.map(({ run, ...st }) => ({ ...st, pause: run === 'interactive' })) })) }
}

/** Lee un archivo de terceros: solo el bloque JSON, contra un esquema cerrado. */
export function parseBotFile(raw: string): BotFile {
  if (raw.length > MAX_FILE) throw new TaskError('bot_file_invalid', 'size')
  const m = /```json akari-bot\r?\n([\s\S]*?)\r?\n```/.exec(raw)
  if (!m) throw new TaskError('bot_file_invalid', 'format')
  try {
    return upgrade(JSON.parse(m[1]!))
  } catch {
    throw new TaskError('bot_file_invalid', 'schema')
  }
}

/** Comandos, scripts y patrones sospechosos, mirando todo el texto del archivo (no se ejecuta nada). */
export function findWarnings(f: BotBody): ImportPreview['warnings'] {
  const parts = [
    { path: 'prompt base', text: f.basePrompt },
    ...f.procedures.flatMap((r) => r.steps.map((s) => ({ path: `${r.name} › ${s.name}`, text: s.prompt }))),
    ...f.ownSkills.map((s) => ({ path: `habilidad ${s.name}`, text: s.body }))
  ]
  const found = scanSkill(parts).map((x) => ({ severity: x.severity, key: x.key, where: x.file, line: x.line }))
  // Un bloque de código con shell es un script aunque ninguna regla lo marque.
  for (const p of parts) {
    const block = /```(?:sh|bash|zsh|shell|console)\b[^\n]*\n([\s\S]*?)```/i.exec(p.text)
    if (block) found.push({ severity: 'warn', key: 'script', where: p.path, line: (block[1] ?? '').trim().split('\n')[0]!.slice(0, 200) })
  }
  return found
}

export interface BotFileDeps {
  store: Store
  /** Nombres de las habilidades creadas en la app y su contenido (para exportarlas). */
  ownSkill: (name: string) => Promise<{ description: string; body: string } | null>
  installSkill: (s: BotPending['ownSkills'][number]) => Promise<'installed' | 'exists'>
  /** Valores de las claves guardadas: no pueden salir en un archivo. */
  secretValues: () => readonly string[]
  /** Servidores MCP que tiene el usuario (solo nombres). */
  connectorNames: () => Promise<string[]>
  /** Enlace de GitHub desde el que instalaste una habilidad (null si la pusiste a mano o es de antes de guardarlo). */
  skillSource: (name: string) => string | null
  /** Busca en el catálogo una habilidad con exactamente ese nombre: su enlace, o null. */
  findSkill: (name: string) => Promise<string | null>
  /** Nombres de las habilidades que tenés instaladas. */
  installedSkills: () => Promise<string[]>
}

export function createBotFiles(d: BotFileDeps) {
  const previews = new Map<string, ImportPreview & { file: BotBody; sha: string }>()
  const audit = (e: Omit<AuditEntry, 'id' | 'ts'>) => d.store.addAudit(e)
  const must = (id: string): Bot => {
    const b = d.store.getBot(id)
    if (!b) throw new TaskError('bot_not_found')
    return b
  }

  /** Lo que define al bot, sin memoria ni credenciales (también lo usa la exportación de flujos). */
  async function exportFile(botId: string): Promise<{ file: BotFile; redactions: number }> {
    const b = must(botId)
    const own: BotFile['ownSkills'] = []
    for (const name of b.skills) {
      const s = await d.ownSkill(name)
      if (s) own.push({ name, ...s })
    }
    const procedures = d.store.listProcedures().filter((r) => r.botId === b.id)
    // Las habilidades propias viajan completas; el resto, por nombre y con el enlace desde el que las instalaste.
    const library = b.skills.filter((n) => !own.some((o) => o.name === n))
    const sources = Object.fromEntries(library.flatMap((n) => (d.skillSource(n) ? [[n, d.skillSource(n)!]] : [])))
    return buildBotFile({ ...b, skills: library }, procedures, own, d.secretValues(), sources)
  }

  /** Vista previa de un bot ya validado: guarda lo leído para instalarlo después; no instala nada. */
  async function previewBody(file: BotBody, source: string, sha: string): Promise<ImportPreview> {
    const have = await d.installedSkills()
    // Sin origen en el archivo, se busca por nombre en el catálogo y se avisa que puede no ser la misma.
    const librarySkills = await Promise.all(
      file.skills.map(async (name) => {
        const given = file.skillSources?.[name] ?? null
        const found = given ? null : await d.findSkill(name).catch(() => null)
        return { name, source: given ?? found, guessed: !given && !!found, installed: have.includes(name) }
      })
    )
    const preview: ImportPreview = {
      previewId: randomUUID(),
      source: `${source} · sha256 ${sha.slice(0, 12)}`,
      name: file.name,
      icon: (BOT_ICONS as readonly string[]).includes(file.icon) ? file.icon : 'bot',
      description: file.description,
      basePrompt: file.basePrompt,
      autonomy: file.autonomy,
      expert: file.expert,
      suggested: file.suggested,
      skills: file.skills,
      librarySkills,
      ownSkills: file.ownSkills,
      connectors: file.connectors,
      procedures: file.procedures,
      warnings: findWarnings(file)
    }
    previews.set(preview.previewId, { ...preview, file, sha })
    return preview
  }

  /** Instala con el nivel más bajo y sin conectores ni habilidades; lo pedido queda pendiente de aprobación. Devuelve los ids de sus procedimientos por nombre. */
  function installPreview(previewId: string, projectId: string | null, via = ''): { bot: Bot; procedures: Map<string, string> } {
    const p = previews.get(previewId)
    if (!p) throw new TaskError('preview_expired')
    if (projectId && !d.store.getProject(projectId)) throw new TaskError('project_not_found')
    const id = randomUUID()
    d.store.saveBot({
      // Un nombre sin letras ni números no se puede nombrar con @.
      id, projectId, name: freeBotName(d.store, botSlug(p.name) ? p.name : 'Bot'), icon: p.icon, description: p.description, basePrompt: p.basePrompt, suggested: p.suggested,
      autonomy: 'read', expert: p.expert, skills: [], connectors: [], monthlyCapUsd: null, codexRunsCap: null,
      paused: false, pausedReason: null, origin: 'import', approved: false
    })
    d.store.setBotPending(id, { autonomy: p.autonomy, connectors: p.connectors, ownSkills: p.ownSkills, skills: p.librarySkills.map(({ installed: _, ...s }) => s) })
    const procedures = new Map<string, string>()
    for (const r of p.procedures) {
      const pid = randomUUID()
      d.store.saveProcedure({ id: pid, name: r.name, botId: id, ...(r.key ? { key: r.key } : {}), steps: r.steps.map((s) => ({ id: randomUUID(), ...s })) })
      if (!procedures.has(r.name)) procedures.set(r.name, pid)
    }
    previews.delete(previewId)
    audit({ botId: id, action: 'import', source: `${p.source}${via}`, detail: `${p.warnings.length} avisos` })
    return { bot: must(id), procedures }
  }

  return {
    exportFile,
    previewBody,
    installPreview,

    /** Markdown del bot, sin memoria ni credenciales. */
    async export(botId: string): Promise<{ filename: string; markdown: string; redactions: number }> {
      const b = must(botId)
      const { file, redactions } = await exportFile(botId)
      audit({ botId: b.id, action: 'export', source: 'archivo', detail: `${redactions} tachados` })
      return { filename: `${botSlug(b.name) || 'bot'}.akari-bot.md`, markdown: renderBotFile(file), redactions }
    },

    /** Lee un archivo y arma la vista previa con TODO su contenido; no instala nada. */
    async preview(raw: string, source: string): Promise<ImportPreview> {
      return previewBody(parseBotFile(raw), source, createHash('sha256').update(raw).digest('hex'))
    },

    install(previewId: string, projectId: string | null): Bot {
      return installPreview(previewId, projectId).bot
    },

    /** La persona aprueba (o ajusta) lo que el bot importado pedía. */
    async approve(id: string, grant: { autonomy: Bot['autonomy']; connectors: string[]; installSkills: boolean }): Promise<Bot> {
      const b = must(id)
      const pending = b.pending
      if (!pending) throw new TaskError('bot_not_pending')
      const skills = [...b.skills]
      if (grant.installSkills) {
        for (const s of pending.ownSkills) if ((await d.installSkill(s)) === 'installed') skills.push(s.name)
      }
      // Las de biblioteca que usaba: se asignan las que tengas instaladas ahora (las que no, se pueden sumar después en el formulario).
      const have = await d.installedSkills()
      const library = (pending.skills ?? []).map((s) => s.name).filter((n) => have.includes(n) && !skills.includes(n))
      skills.push(...library)
      // Solo se conceden conectores que el archivo pedía.
      const connectors = grant.connectors.filter((c) => pending.connectors.includes(c))
      d.store.saveBot({ ...b, autonomy: grant.autonomy, connectors, skills, approved: true })
      d.store.setBotPending(id, null)
      audit({ botId: id, action: 'approve', source: 'persona', detail: `nivel ${grant.autonomy}; conectores: ${connectors.join(', ') || 'ninguno'}; habilidades: ${grant.installSkills ? pending.ownSkills.map((s) => s.name).join(', ') || 'ninguna' : 'no instaladas'}; de biblioteca: ${library.join(', ') || 'ninguna'}` })
      return must(id)
    },

    audit: (botId?: string) => d.store.listAudit(botId),
    connectorNames: d.connectorNames
  }
}

export type BotFiles = ReturnType<typeof createBotFiles>
