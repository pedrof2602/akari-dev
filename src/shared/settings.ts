import { z } from 'zod'

// El modelo y el esfuerzo terminan como argumentos del CLI: nunca pueden empezar con "-" (no inyectan flags).
export const modelChoiceSchema = z.object({
  provider: z.enum(['claude', 'codex', 'google', 'openrouter', 'anthropic']),
  model: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/@-]*$/).max(200).nullable(),
  effort: z.string().regex(/^[a-z]+$/).max(20).nullable()
})

// Ajustes en JSON (sin secretos). Cada campo tiene valor por defecto: un archivo viejo o parcial sigue siendo válido.
export const settingsSchema = z.object({
  onboarded: z.boolean().default(false),
  guide: z.enum(['guided', 'standard', 'expert']).default('standard'),
  language: z.enum(['system', 'es', 'en']).default('system'),
  theme: z.enum(['system', 'light', 'dark']).default('system'),
  /** Color de acento, los mismos de macOS. */
  accent: z.enum(['blue', 'purple', 'pink', 'red', 'orange', 'yellow', 'green', 'graphite']).default('blue'),
  /** Liquid Glass: 0 = más transparente, 100 = opaco (como Ajustes > Apariencia de macOS). */
  glass: z.number().int().min(0).max(100).default(50),
  sidebarWidth: z.number().int().min(180).max(340).default(220),
  listWidth: z.number().int().min(240).max(480).default(300),
  sidebarCollapsed: z.boolean().default(false),
  sound: z.boolean().default(true),
  /** Dejar la app en la bandeja del sistema al cerrar la ventana, para que los bots con disparador sigan corriendo. */
  trayEnabled: z.boolean().default(false),
  notifications: z.boolean().default(true),
  editor: z.string().default('code'),
  /** La tarea nueva arranca con el último modelo usado. */
  lastModel: modelChoiceSchema.default({ provider: 'claude', model: null, effort: null }),
  /** Tareas nuevas: el último modelo usado o uno fijo (`defaultModel`). */
  newTaskModel: z.enum(['last', 'fixed']).default('last'),
  defaultModel: modelChoiceSchema.default({ provider: 'claude', model: null, effort: null }),
  /** Suscripción (Claude o ChatGPT) sin cupo: esperar y preguntar, o seguir sola con `fallbackModel`. */
  onNoQuota: z.enum(['ask', 'switch']).default('ask'),
  fallbackModel: modelChoiceSchema.nullable().default(null),
  summaryModel: z.string().default('deepseek/deepseek-v4-flash'),
  monthlyBudgetUsd: z.number().min(0).default(20),
  budgetOverrideMonth: z.string().default(''),
  diffView: z.enum(['unified', 'split']).default('unified'),
  mergeStrategy: z.enum(['merge', 'squash']).default('merge'),
  inactivityMinutes: z.number().int().min(1).default(10),
  shellTimeoutSec: z.number().int().min(1).default(10),
  extraEnvAllow: z.array(z.string().regex(/^[A-Z_][A-Z0-9_]*$/)).default([]),
  apiModeEnabled: z.boolean().default(false),
  /** Pasar tus MCP de Claude Code a las tareas por API (OpenRouter, Anthropic API). Lo que devuelvan va a ese modelo. */
  shareMcpWithApi: z.boolean().default(false),
  /** Las tareas de Google (agy) arrancan con `--dangerously-skip-permissions`: nada se aprueba en su terminal. */
  googleSkipPermissions: z.boolean().default(false),
  /** A qué proveedores se manda el perfil de la persona (`persona.md`). Sin clave vale `sendsUserProfile`: todos salvo OpenRouter. */
  memoryUserProviders: z.partialRecord(modelChoiceSchema.shape.provider, z.boolean()).default({}),
  changesPanelOpen: z.boolean().default(true),
  lastProjectId: z.string().nullable().default(null),
  window: z
    .object({ width: z.number(), height: z.number(), x: z.number().optional(), y: z.number().optional() })
    .default({ width: 1280, height: 820 })
})

export type Settings = z.infer<typeof settingsSchema>
export const defaultSettings = (): Settings => settingsSchema.parse({})
