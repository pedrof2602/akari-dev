import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { call } from '../api'
import { attempt } from '../lib'
import { useStore } from '../store'
import type { ModelChoice, Recipe, RecipeNode } from '../../../shared/types'
import { ModelPicker, modelLabel } from './ModelPicker'
import { ProviderDot } from './ui'
import { PopUp } from './PopUp'

export function useRecipes(): { recipes: Recipe[] | null; reload: () => Promise<void>; save: (r: Recipe) => Promise<void> } {
  const [recipes, setRecipes] = useState<Recipe[] | null>(null)
  const reload = useCallback(async () => setRecipes((await attempt(() => call<Recipe[]>('recipes:list'))) ?? []), [])
  useEffect(() => void reload(), [reload])
  const save = useCallback(
    async (r: Recipe) => {
      setRecipes((list) => list?.map((x) => (x.id === r.id ? r : x)) ?? list)
      await attempt(() => call('recipes:save', { id: r.id, name: r.name, nodes: r.nodes, edges: r.edges }))
      await reload()
    },
    [reload]
  )
  return { recipes, reload, save }
}

/** Las incluidas se traducen; las propias muestran el nombre que les pusiste. */
export const recipeName = (t: TFunction, r: Pick<Recipe, 'id' | 'name' | 'builtin'>) => (r.builtin ? t(`recipes.builtin.${r.id}`, { defaultValue: r.name }) : r.name)
/** Nombre de un paso: el que tiene guardado (se edita en el editor; las incluidas vienen en español). */
export const stepName = (_t: TFunction, _recipeId: string, n: Pick<RecipeNode, 'name'>) => n.name

/** El modelo con el que corre un paso: el suyo, el modo del bot dueño de la receta o el de tareas nuevas. */
export function useStepModel(m: ModelChoice | null, botMode: ModelChoice | null = null): ModelChoice {
  const s = useStore((x) => x.settings)
  return m ?? botMode ?? (s.newTaskModel === 'fixed' ? s.defaultModel : s.lastModel)
}

export function StepModelLabel({ model, botMode = null }: { model: ModelChoice | null; botMode?: ModelChoice | null }) {
  const { t } = useTranslation()
  const resolved = useStepModel(model, botMode)
  return (
    <span className="model-name" title={model ? undefined : t('recipes.usesDefault')}>
      <ProviderDot provider={resolved.provider} />
      {modelLabel(t, resolved)}
      {!model && <span className="muted"> · {t('recipes.default')}</span>}
    </span>
  )
}

/** Modelo de un paso: "el de tareas nuevas" o uno propio con el selector de siempre. */
export function StepModelField({ value, onChange, label, botMode = null }: { value: ModelChoice | null; onChange: (m: ModelChoice | null) => void; label: string; botMode?: ModelChoice | null }) {
  const { t } = useTranslation()
  const resolved = useStepModel(value, botMode)
  return (
    <div className="step-model">
      <PopUp
        label={label}
        value={value ? 'custom' : 'default'}
        onChange={(v) => onChange(v === 'default' ? null : resolved)}
        options={[
          { value: 'default', label: t(botMode ? 'recipes.modelBotDefault' : 'recipes.modelDefault', { model: modelLabel(t, resolved) }) },
          { value: 'custom', label: t('recipes.modelCustom') }
        ]}
      />
      {value && <ModelPicker value={value} onChange={onChange} label={label} />}
    </div>
  )
}

export function RunField({ value, onChange, label }: { value: RecipeNode['run']; onChange: (r: RecipeNode['run']) => void; label: string }) {
  const { t } = useTranslation()
  return (
    <PopUp
      label={label}
      value={value}
      onChange={onChange}
      options={[
        { value: 'solo', label: t('recipes.runSolo') },
        { value: 'interactive', label: t('recipes.runInteractive') }
      ]}
    />
  )
}
