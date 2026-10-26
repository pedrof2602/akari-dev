import { z } from 'zod'
import { BOT_ICONS } from './bots'
import { SPECKIT_COMMANDS } from './types'
import { STAGE_INPUTS, VERDICTS } from './flows'
import { modelChoiceSchema } from './settings'

// Contrato IPC: cada canal valida su entrada con zod en el proceso principal (PROMPT, STACK: IPC mínimo y validado).

const id = z.string().min(1).max(200)
const model = modelChoiceSchema
// Rutas que devolvió `attachments:save`; el principal verifica que sean suyas antes de usarlas.
const images = z.array(z.string().min(1).max(4096)).max(6)
const stepSchema = z.object({
  id,
  name: z.string().min(1).max(120),
  model: model.nullable(),
  prompt: z.string().max(20_000),
  pause: z.boolean(),
  plan: z.boolean().optional(),
  speckit: z.enum(SPECKIT_COMMANDS).optional()
})

const skillDraft = z.object({ name: z.string().min(1).max(64), description: z.string().min(1).max(400), body: z.string().min(1).max(100_000) })

const triggerSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('at'),
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7).refine((d) => new Set(d).size === d.length),
    at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  }),
  z.object({ kind: z.literal('every'), hours: z.number().int().min(1).max(168) }),
  z.object({ kind: z.literal('after'), procedureId: id }),
  z.object({ kind: z.literal('github'), event: z.enum(['issue_label', 'pr_opened', 'pr_updated']), label: z.string().trim().min(1).max(100).optional() })
])

const flowSchema = z.object({
  id,
  name: z.string().trim().min(1).max(120),
  key: z.string().max(40).optional(),
  maxLoops: z.number().int().min(0).max(10),
  capUsd: z.number().positive().max(100_000).nullable(),
  stages: z
    .array(z.object({ id, botId: id, procedureId: id, inputs: z.array(z.enum(STAGE_INPUTS)).max(3), pauseAfter: z.boolean(), backTo: id.nullable(), readOnly: z.boolean() }))
    .min(1)
    .max(20)
})

const botSchema = z.object({
  id: id.optional(),
  projectId: id.nullable(),
  name: z.string().trim().min(1).max(60),
  icon: z.enum(BOT_ICONS),
  description: z.string().max(400),
  basePrompt: z.string().trim().min(1).max(20_000),
  suggested: model.nullable(),
  autonomy: z.enum(['read', 'ask', 'auto']),
  expert: z.object({ web: z.boolean() }),
  skills: z.array(z.string().min(1).max(200)).max(50),
  connectors: z.array(z.string().min(1).max(200)).max(50),
  monthlyCapUsd: z.number().min(0).max(100_000).nullable(),
  codexRunsCap: z.number().int().min(0).max(1000).nullable()
})

export const invokeSchemas = {
  'app:bootstrap': z.undefined(),
  'app:openExternal': z.object({ url: z.string().url().max(2000) }),
  'app:openDataDir': z.undefined(),
  'app:wipeData': z.object({ confirm: z.literal('BORRAR') }),
  'app:copyText': z.object({ text: z.string().max(200_000) }),
  'app:trayStatus': z.undefined(),
  'app:visibleTask': z.object({ taskId: id.nullable(), focused: z.boolean() }),
  'app:retryShellEnv': z.undefined(),
  'window:control': z.object({ action: z.enum(['close', 'minimize', 'toggleMaximize']) }),
  'window:state': z.undefined(),
  // Se valida el objeto fusionado completo en el principal: `.partial()` de zod 4 rellenaría con defaults.
  'settings:update': z.record(z.string().max(64), z.unknown()),
  'secrets:set': z.object({ name: z.enum(['openrouter', 'anthropic']), value: z.string().min(8).max(500) }),
  'secrets:delete': z.object({ name: z.enum(['openrouter', 'anthropic']) }),
  'secrets:status': z.undefined(),
  'tools:check': z.undefined(),
  'tools:editors': z.undefined(),
  'project:pick': z.undefined(),
  'project:inspect': z.object({ path: z.string().min(1).max(4096) }),
  'project:init': z.object({ path: z.string().min(1).max(4096) }),
  'project:add': z.object({ path: z.string().min(1).max(4096) }),
  'project:addFolder': z.object({ path: z.string().min(1).max(4096) }),
  'project:relocate': z.object({ projectId: id }),
  'project:branches': z.object({ projectId: id }),
  'project:commands': z.object({ projectId: id }),
  'task:create': z.object({
    id,
    projectId: id,
    goal: z.string().trim().min(1).max(100_000),
    model,
    baseRef: z.string().max(250).optional(),
    issueNumber: z.number().int().positive().optional(),
    images: images.optional()
  }),
  'task:list': z.undefined(),
  'task:messages': z.object({ taskId: id }),
  'task:send': z.object({ taskId: id, text: z.string().trim().min(1).max(100_000), images: images.optional() }),
  'task:pasteImages': z.object({ taskId: id, images: images.min(1) }),
  // 10 MB en base64 son ~13,4 millones de caracteres.
  'attachments:save': z.object({ name: z.string().min(1).max(200), mime: z.string().max(40), data: z.string().min(1).max(14_000_000) }),
  'task:respond': z.object({ taskId: id, requestId: z.string().max(200), decision: z.enum(['allow', 'allow_always', 'deny']) }),
  'task:stop': z.object({ taskId: id }),
  'task:resume': z.object({ taskId: id }),
  'task:startPrepared': z.object({ taskId: id }),
  'task:restartWithSummary': z.object({ taskId: id }),
  'task:reset': z.object({ taskId: id }),
  'task:switchModel': z.object({ taskId: id, model }),
  'task:review': z.object({ taskId: id, ignoreWs: z.boolean().optional() }),
  'task:acceptMerge': z.object({ taskId: id, confirmBranch: z.boolean().optional(), noVerify: z.boolean().optional() }),
  'task:acceptPr': z.object({ taskId: id, noVerify: z.boolean().optional() }),
  'task:discardInfo': z.object({ taskId: id }),
  'task:discard': z.object({ taskId: id }),
  'task:resolveConflicts': z.object({ taskId: id }),
  'task:manualMerge': z.object({ taskId: id }),
  'task:approveSetup': z.object({ taskId: id }),
  'task:retrySetup': z.object({ taskId: id }),
  'task:startAnyway': z.object({ taskId: id }),
  'task:changes': z.object({ taskId: id }),
  'task:transcript': z.object({ taskId: id }),
  'task:openEditor': z.object({ taskId: id }),
  'task:openFolder': z.object({ taskId: id }),
  'task:killOrphans': z.object({ taskId: id, pids: z.array(z.number().int().positive()).max(100) }),
  'task:recreate': z.object({ taskId: id }),
  'task:diagnostics': z.object({ taskId: id }),
  'worktree:removeStray': z.object({ path: z.string().min(1).max(4096) }),
  'term:attach': z.object({ id }),
  'term:input': z.object({ id, data: z.string().max(1_000_000) }),
  'term:resize': z.object({ id, cols: z.number().int().min(2).max(1000), rows: z.number().int().min(2).max(500) }),
  'login:open': z.object({ tool: z.enum(['claude', 'codex', 'agy', 'gh']) }),
  'login:close': z.object({ tool: z.enum(['claude', 'codex', 'agy', 'gh']) }),
  'models:list': z.object({ refresh: z.boolean().optional() }),
  'gh:issues': z.object({ projectId: id }),
  'usage:get': z.object({ provider: z.enum(['claude', 'codex', 'google', 'openrouter', 'anthropic']), refresh: z.boolean().optional() }),
  'usage:budget': z.undefined(),
  'budget:allowThisMonth': z.undefined(),
  'skills:catalog': z.object({ query: z.string().max(200) }),
  'skills:installed': z.undefined(),
  'skills:preview': z.object({ source: z.string().min(1).max(2000), path: z.string().max(1000).optional() }),
  'skills:commands': z.object({ projectId: id.optional() }),
  'skills:previewBundle': z.object({ source: z.string().min(1).max(2000) }),
  'skills:install': z.object({ previewId: id, setup: z.boolean().optional() }),
  'skills:installTool': z.object({ tool: z.enum(['pipx', 'npm']) }),
  'skills:uninstall': z.object({ name: z.string().min(1).max(200) }),
  'skills:create': skillDraft,
  'skills:own': z.object({ name: z.string().min(1).max(64) }),
  'skills:edit': skillDraft,
  'skills:toggle': z.object({ name: z.string().min(1).max(200), enabled: z.boolean() }),
  'procedures:list': z.object({ botId: id.optional() }),
  'procedures:save': z.object({ id, botId: id, name: z.string().trim().min(1).max(120), key: z.string().max(40).optional(), steps: z.array(stepSchema).min(1).max(20) }),
  'procedures:delete': z.object({ id }),
  'procedures:start': z.object({ id, procedureId: id, projectId: id, goal: z.string().trim().min(1).max(100_000), images: images.optional() }),
  'procedures:continue': z.object({ taskId: id }),
  'procedures:stop': z.object({ taskId: id }),
  'procedures:status': z.object({ taskId: id }),
  'migration:report': z.undefined(),
  'flows:list': z.undefined(),
  'flows:save': flowSchema,
  'flows:delete': z.object({ id }),
  'flows:run': z.object({ id, flowId: id, projectId: id, goal: z.string().trim().min(1).max(100_000) }),
  'flows:status': z.object({ taskId: id }),
  'flows:act': z.discriminatedUnion('action', [
    z.object({ taskId: id, action: z.enum(['approve', 'retry', 'cancel']), carry: z.string().max(50_000).optional() }),
    z.object({ taskId: id, action: z.literal('verdict'), verdict: z.enum(VERDICTS) })
  ]),
  'flows:switchModel': z.object({ taskId: id, model }),
  'flows:factory': z.undefined(),
  'flows:addFactory': z.object({ key: z.string().min(1).max(40) }),
  'flows:export': z.object({ id }),
  'flows:importPick': z.undefined(),
  'flows:importInstall': z.object({ previewId: id, projectId: id.nullable() }),
  'bots:list': z.undefined(),
  'bots:save': botSchema,
  'bots:delete': z.object({ id }),
  'bots:setPaused': z.object({ id, paused: z.boolean() }),
  'bots:pauseAll': z.object({ paused: z.boolean() }),
  'bots:test': z.object({ id, projectId: id }),
  'bots:setTrigger': z.object({
    botId: id,
    trigger: z.object({ projectId: id, procedureId: id, goal: z.string().trim().min(1).max(100_000), trigger: triggerSchema, enabled: z.boolean() }).nullable()
  }),
  'routines:missed': z.undefined(),
  'routines:resolveMissed': z.object({ routineId: id, action: z.enum(['run', 'skip']) }),
  'learnings:list': z.object({ botId: id.optional(), taskId: id.optional() }),
  'learnings:accept': z.object({ id: z.number().int().positive(), newText: z.string().max(4000).optional() }),
  'learnings:dismiss': z.object({ id: z.number().int().positive() }),
  'learnings:undo': z.object({ id: z.number().int().positive() }),
  'memory:view': z.object({ projectId: id }),
  'memory:edit': z.object({ target: z.enum(['project', 'bot', 'user']), projectId: id.nullable(), botId: id.nullable(), text: z.string().max(2200) }),
  'memory:changes': z.object({ botId: id.optional(), taskId: id.optional() }),
  'memory:accept': z.object({ id: z.number().int().positive(), newText: z.string().max(2200).optional() }),
  'memory:dismiss': z.object({ id: z.number().int().positive() }),
  'memory:undo': z.object({ id: z.number().int().positive() }),
  'memory:seen': z.object({ projectId: id, ids: z.array(z.number().int().positive()).max(200).optional() }),
  'memory:openFolder': z.object({ projectId: id.nullable() }),
  'bots:templates': z.undefined(),
  'bots:fromTemplate': z.object({ templateId: z.string().min(1).max(60), projectId: id.nullable() }),
  'bots:draft': z.object({ description: z.string().trim().min(3).max(2000) }),
  'bots:export': z.object({ id }),
  'bots:importPick': z.undefined(),
  'bots:importInstall': z.object({ previewId: id, projectId: id.nullable() }),
  'bots:approve': z.object({ id, autonomy: z.enum(['read', 'ask', 'auto']), connectors: z.array(z.string().min(1).max(200)).max(50), installSkills: z.boolean() }),
  'bots:audit': z.object({ id: id.optional() }),
  'connectors:list': z.undefined(),
  'routines:list': z.undefined(),
  'routines:save': z.object({
    id: id.optional(),
    procedureId: id,
    projectId: id,
    goal: z.string().trim().min(1).max(100_000),
    trigger: triggerSchema,
    enabled: z.boolean()
  }),
  'routines:delete': z.object({ id })
} as const

export type InvokeChannel = keyof typeof invokeSchemas
export const INVOKE_CHANNELS = Object.keys(invokeSchemas) as InvokeChannel[]

export { EVENT_CHANNELS } from './channels'
import type { EVENT_CHANNELS } from './channels'
export type EventChannel = (typeof EVENT_CHANNELS)[number]

/** Respuesta uniforme: los errores viajan como datos con un código traducible, nunca como excepciones crudas. */
export type IpcResult<T> = { ok: true; data: T } | { ok: false; code: string; detail?: string }
