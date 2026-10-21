import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { defaultSettings, settingsSchema, type Settings } from '../shared/settings'

// Spec: datos-locales.md FR-004. Escritura atómica, esquema validado, JSON corrupto apartado.

export class SettingsFile {
  private value: Settings
  /** true si al arrancar se encontró un archivo corrupto (se avisa en la interfaz). */
  readonly recoveredFromCorrupt: boolean

  constructor(private readonly file: string) {
    let corrupt = false
    let value = defaultSettings()
    if (existsSync(file)) {
      try {
        value = settingsSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
      } catch {
        corrupt = true
        renameSync(file, `${file}.corrupto-${new Date().toISOString().replace(/[:.]/g, '-')}`)
      }
    }
    this.value = value
    this.recoveredFromCorrupt = corrupt
  }

  get(): Settings {
    return this.value
  }

  update(patch: Partial<Settings>): Settings {
    this.value = settingsSchema.parse({ ...this.value, ...patch })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(this.value, null, 2), { mode: 0o600 })
    renameSync(tmp, this.file)
    return this.value
  }
}
