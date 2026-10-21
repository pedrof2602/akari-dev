import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

// Spec: plataforma-linux.md FR-010/FR-011. Keys cifradas con safeStorage en un archivo 0600.
// Sin llavero real (backend basic_text) no se persiste nada: la key vive solo en memoria durante la sesión.

export type SecretName = 'openrouter' | 'anthropic'

export interface Cipher {
  isEncryptionAvailable(): boolean
  /** Backend en Linux: 'basic_text' significa sin cifrado real. */
  backend(): string
  encrypt(plain: string): Buffer
  decrypt(data: Buffer): string
}

export class SecretStore {
  private memory = new Map<SecretName, string>()
  /** Copia descifrada del archivo: se lee una vez, no en cada log. */
  private disk: Partial<Record<SecretName, string>> | null = null

  constructor(
    private readonly file: string,
    private readonly cipher: Cipher
  ) {}

  /** true si las keys se pueden guardar en disco de forma segura. */
  canPersist(): boolean {
    if (!this.cipher.isEncryptionAvailable()) return false
    const b = this.cipher.backend()
    return b !== 'basic_text' && b !== 'unknown'
  }

  private readAll(): Partial<Record<SecretName, string>> {
    if (this.disk) return this.disk
    if (!existsSync(this.file) || !this.canPersist()) return {}
    try {
      this.disk = JSON.parse(this.cipher.decrypt(readFileSync(this.file))) as Partial<Record<SecretName, string>>
    } catch {
      this.disk = {}
    }
    return this.disk
  }

  get(name: SecretName): string | undefined {
    return this.memory.get(name) ?? this.readAll()[name]
  }

  has(name: SecretName): boolean {
    return !!this.get(name)
  }

  /** Devuelve 'saved' (cifrada en disco) o 'session' (solo en memoria por falta de llavero). */
  set(name: SecretName, value: string): 'saved' | 'session' {
    if (!this.canPersist()) {
      this.memory.set(name, value)
      return 'session'
    }
    const all = { ...this.readAll(), [name]: value }
    this.write(all)
    this.memory.delete(name)
    return 'saved'
  }

  delete(name: SecretName): void {
    this.memory.delete(name)
    if (!this.canPersist()) return
    const all = { ...this.readAll() }
    delete all[name]
    this.write(all)
  }

  /** Valores conocidos, para el filtro de logs. */
  values(): string[] {
    return [...this.memory.values(), ...Object.values(this.readAll())].filter((v): v is string => !!v)
  }

  private write(all: Partial<Record<SecretName, string>>): void {
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, this.cipher.encrypt(JSON.stringify(all)), { mode: 0o600 })
    renameSync(tmp, this.file)
    this.disk = all
  }
}
