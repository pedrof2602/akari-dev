import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { DEFAULT_MAX_LOOPS, STAGE_INPUTS, type Flow, type FlowImportPreview } from '../shared/flows'
import type { AuditEntry } from '../shared/bots'
import { botBodySchema, redactSecrets, renderBotBody, type BotBody, type BotFiles } from './botFile'
import type { Store } from './db'
import type { Flows } from './flows'
import { TaskError } from './tasks'

// Exportar e importar un flujo con los bots que usa (spec: docs/specs/flujos.md §9). Las mismas reglas que un bot:
// - Exportar: cada bot sale con `botFiles.exportFile` (sin memoria, claves ni credenciales de conectores, con tachado).
// - Importar: contenido de terceros. Esquema cerrado, TODO a la vista antes de instalar, bots en solo lectura, sin
//   conectores y pendientes de aprobación. Las etapas apuntan a bots y procedimientos por posición: nada más.

const MAX_FILE = 4 * 1024 * 1024

const stageSchema = z
  .object({
    bot: z.number().int().min(0).max(19),
    procedure: z.number().int().min(0).max(9),
    inputs: z.array(z.enum(STAGE_INPUTS)).max(3),
    pauseAfter: z.boolean(),
    backTo: z.number().int().min(0).max(19).nullable(),
    readOnly: z.boolean()
  })
  .strict()

const fileSchema = z
  .object({
    format: z.literal('akari-flow'),
    version: z.literal(1),
    name: z.string().trim().min(1).max(120),
    maxLoops: z.number().int().min(0).max(10),
    capUsd: z.number().positive().max(100_000).nullable(),
    stages: z.array(stageSchema).min(1).max(20),
    bots: z.array(botBodySchema).min(1).max(20)
  })
  .strict()
  .superRefine((f, ctx) => {
    f.stages.forEach((s, i) => {
      const bot = f.bots[s.bot]
      if (!bot || !bot.procedures[s.procedure]) ctx.addIssue({ code: 'custom', message: `stage ${i}` })
      if (s.backTo !== null && s.backTo >= i) ctx.addIssue({ code: 'custom', message: `back ${i}` })
    })
  })
export type FlowFile = z.infer<typeof fileSchema>

export function renderFlowFile(f: FlowFile): string {
  return [
    `# ${f.name}`,
    '',
    '<!-- Flujo de trabajo de Akari Dev. Lo que importa es el bloque JSON de abajo; el resto es la misma información para leerla. -->',
    '```json akari-flow',
    JSON.stringify(f, null, 2),
    '```',
    '',
    '## Etapas',
    ...f.stages.map((s, i) => {
      const bot = f.bots[s.bot]!
      const back = s.backTo !== null ? ` — si necesita arreglos vuelve a la etapa ${s.backTo + 1}` : ''
      return `${i + 1}. **${bot.name}** · ${bot.procedures[s.procedure]!.name}${s.readOnly ? ' (solo lectura)' : ''}${back}`
    }),
    ...f.bots.flatMap((b) => ['', `## Bot: ${b.name}`, b.description, '', ...renderBotBody(b, '###')]),
    ''
  ].join('\n')
}

export function parseFlowFile(raw: string): FlowFile {
  if (raw.length > MAX_FILE) throw new TaskError('flow_file_invalid', 'size')
  const m = /```json akari-flow\r?\n([\s\S]*?)\r?\n```/.exec(raw)
  if (!m) throw new TaskError('flow_file_invalid', 'format')
  try {
    return fileSchema.parse(JSON.parse(m[1]!))
  } catch {
    throw new TaskError('flow_file_invalid', 'schema')
  }
}

export interface FlowFileDeps {
  store: Store
  botFiles: BotFiles
  flows: Flows
}

export function createFlowFiles(d: FlowFileDeps) {
  const previews = new Map<string, { file: FlowFile; preview: FlowImportPreview }>()
  const audit = (e: Omit<AuditEntry, 'id' | 'ts'>) => d.store.addAudit(e)

  return {
    /** Markdown del flujo y de cada bot que usa (una vez cada uno), sin memoria ni credenciales. */
    async export(flowId: string): Promise<{ filename: string; markdown: string; redactions: number }> {
      const flow = d.store.getFlow(flowId)
      if (!flow) throw new TaskError('flow_not_found')
      d.flows.validate(flow, true)
      const botIds = [...new Set(flow.stages.map((s) => s.botId))]
      let redactions = 0
      const bodies: BotBody[] = []
      for (const id of botIds) {
        const { file, redactions: n } = await d.botFiles.exportFile(id)
        const { format: _f, version: _v, ...body } = file
        bodies.push(body)
        redactions += n
      }
      const name = redactSecrets(flow.name)
      redactions += name.count
      const procIds = botIds.map((id) => d.store.listProcedures().filter((p) => p.botId === id).map((p) => p.id))
      const file: FlowFile = {
        format: 'akari-flow', version: 1, name: name.text, maxLoops: flow.maxLoops, capUsd: flow.capUsd,
        stages: flow.stages.map((s) => {
          const bot = botIds.indexOf(s.botId)
          const back = s.backTo ? flow.stages.findIndex((x) => x.id === s.backTo) : -1
          return { bot, procedure: procIds[bot]!.indexOf(s.procedureId), inputs: s.inputs, pauseAfter: s.pauseAfter, backTo: back >= 0 ? back : null, readOnly: s.readOnly }
        }),
        bots: bodies
      }
      for (const id of botIds) audit({ botId: id, action: 'export', source: 'flujo', detail: flow.name })
      const slug = flow.name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      return { filename: `${slug || 'flujo'}.akari-flow.md`, markdown: renderFlowFile(file), redactions }
    },

    /** Vista previa de TODO (etapas y cada bot completo, con sus avisos); no instala nada. */
    async preview(raw: string, source: string): Promise<FlowImportPreview> {
      const file = parseFlowFile(raw)
      const sha = createHash('sha256').update(raw).digest('hex')
      const bots = []
      for (const b of file.bots) bots.push(await d.botFiles.previewBody(b, source, sha))
      const preview: FlowImportPreview = {
        previewId: randomUUID(), source: `${source} · sha256 ${sha.slice(0, 12)}`, name: file.name, maxLoops: file.maxLoops, capUsd: file.capUsd,
        stages: file.stages.map((s) => ({ ...s, procedure: file.bots[s.bot]!.procedures[s.procedure]!.name })),
        bots
      }
      previews.set(preview.previewId, { file, preview })
      return preview
    },

    /** Instala los bots (mínimo de permisos, pendientes de aprobación) y el flujo que los une. */
    install(previewId: string, projectId: string | null): Flow {
      const p = previews.get(previewId)
      if (!p) throw new TaskError('preview_expired')
      const installed = p.preview.bots.map((b) => d.botFiles.installPreview(b.previewId, projectId, ' · flujo'))
      const ids = p.file.stages.map(() => randomUUID())
      const flow = d.flows.save({
        id: randomUUID(), name: p.file.name, maxLoops: p.file.maxLoops ?? DEFAULT_MAX_LOOPS, capUsd: p.file.capUsd,
        stages: p.file.stages.map((s, i) => ({
          id: ids[i]!, botId: installed[s.bot]!.bot.id, procedureId: installed[s.bot]!.procedures[s.procedure]!, inputs: s.inputs, pauseAfter: s.pauseAfter, backTo: s.backTo !== null ? ids[s.backTo]! : null, readOnly: s.readOnly
        }))
      })
      previews.delete(previewId)
      return flow
    }
  }
}

export type FlowFiles = ReturnType<typeof createFlowFiles>
