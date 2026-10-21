import { z } from 'zod'

// Ajustes en JSON (sin secretos). Cada campo tiene valor por defecto: un archivo viejo o parcial sigue siendo válido.
export const settingsSchema = z.object({
  onboarded: z.boolean().default(false),
  guide: z.enum(['guided', 'standard', 'expert']).default('standard'),
  language: z.enum(['system', 'es', 'en']).default('system'),
  theme: z.enum(['system', 'light', 'dark']).default('system'),
  sound: z.boolean().default(true),
  notifications: z.boolean().default(true),
  editor: z.string().default('code'),
  /** La tarea nueva arranca con el último modelo usado. */
  lastModel: z
    .object({
      provider: z.enum(['claude', 'codex', 'openrouter', 'anthropic']),
      model: z.string().nullable(),
      effort: z.string().nullable()
    })
    .default({ provider: 'claude', model: null, effort: null }),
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
  changesPanelOpen: z.boolean().default(true),
  lastProjectId: z.string().nullable().default(null),
  window: z
    .object({ width: z.number(), height: z.number(), x: z.number().optional(), y: z.number().optional() })
    .default({ width: 1280, height: 820 })
})

export type Settings = z.infer<typeof settingsSchema>
export const defaultSettings = (): Settings => settingsSchema.parse({})
