import type { StageInput } from '../shared/flows'

// Flujos de fábrica (spec: docs/specs/flujos.md §10). Cada etapa nombra una plantilla de bot y la clave de uno de sus
// procedimientos (`botTemplates.ts`); al agregarlo se usan los bots de plantilla que ya tengas o se crean.

export interface FlowTemplateStage {
  template: string
  procedure: string
  inputs: StageInput[]
  /** Índice de la etapa a la que vuelve con «necesita_arreglos». */
  backTo?: number
  readOnly?: boolean
}

export interface FlowTemplate {
  key: string
  es: string
  en: string
  stages: FlowTemplateStage[]
}

const ALL: StageInput[] = ['objetivo', 'resultado_anterior', 'diff']

export const FLOW_TEMPLATES: FlowTemplate[] = [
  {
    key: 'full-feature', es: 'Funcionalidad completa', en: 'Full feature',
    stages: [
      { template: 'developer', procedure: 'implement', inputs: ['objetivo', 'resultado_anterior'] },
      { template: 'tester', procedure: 'write-tests', inputs: ALL, backTo: 0 },
      { template: 'reviewer', procedure: 'review', inputs: ALL, backTo: 0, readOnly: true },
      { template: 'security', procedure: 'audit', inputs: ['objetivo', 'diff'], backTo: 0, readOnly: true }
    ]
  },
  {
    key: 'bugfix-review', es: 'Arreglo de bug con revisión', en: 'Bug fix with review',
    stages: [
      { template: 'developer', procedure: 'fix-bug', inputs: ['objetivo', 'resultado_anterior'] },
      { template: 'tester', procedure: 'write-tests', inputs: ALL, backTo: 0 },
      { template: 'reviewer', procedure: 'review', inputs: ALL, backTo: 0, readOnly: true }
    ]
  },
  {
    key: 'full-audit', es: 'Auditoría completa', en: 'Full audit',
    stages: [
      { template: 'security', procedure: 'audit', inputs: ['objetivo'], readOnly: true },
      { template: 'reviewer', procedure: 'review', inputs: ['objetivo', 'resultado_anterior'], readOnly: true },
      // El único que escribe: el informe.
      { template: 'documenter', procedure: 'write-report', inputs: ['objetivo', 'resultado_anterior'] }
    ]
  },
  {
    key: 'document-project', es: 'Documentar un proyecto', en: 'Document a project',
    stages: [
      { template: 'researcher', procedure: 'explore-project', inputs: ['objetivo'], readOnly: true },
      { template: 'documenter', procedure: 'document', inputs: ['objetivo', 'resultado_anterior'] }
    ]
  }
]
