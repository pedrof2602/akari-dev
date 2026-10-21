import { appendFileSync, existsSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

// Spec: datos-locales.md FR-006. Logs locales con rotación (5 × 5 MB) y filtro de secretos.

const MAX = 5 * 1024 * 1024
const FILES = 5

export class Logger {
  constructor(
    private readonly dir: string,
    private readonly secrets: () => string[]
  ) {}

  redact(text: string): string {
    let out = text
    for (const s of this.secrets()) if (s.length >= 6) out = out.split(s).join('••••')
    // Formato típico de keys aunque no estén registradas todavía.
    return out.replace(/sk-(or-v1-|ant-)[A-Za-z0-9_-]{8,}/g, '••••')
  }

  write(level: 'info' | 'warn' | 'error', msg: string, extra?: unknown): void {
    const line = `${new Date().toISOString()} ${level} ${this.redact(msg + (extra === undefined ? '' : ' ' + safeJson(extra)))}\n`
    const file = join(this.dir, 'akari.log')
    try {
      if (existsSync(file) && statSync(file).size > MAX) this.rotate(file)
      appendFileSync(file, line, { mode: 0o600 })
    } catch {
      /* el log nunca rompe la app */
    }
  }

  info(msg: string, extra?: unknown): void {
    this.write('info', msg, extra)
  }
  warn(msg: string, extra?: unknown): void {
    this.write('warn', msg, extra)
  }
  error(msg: string, extra?: unknown): void {
    this.write('error', msg, extra)
  }

  private rotate(file: string): void {
    for (let i = FILES - 1; i >= 1; i--) {
      const from = i === 1 ? file : `${file}.${i - 1}`
      if (existsSync(from)) renameSync(from, `${file}.${i}`)
    }
  }
}

function safeJson(v: unknown): string {
  if (v instanceof Error) return v.message
  try {
    return JSON.stringify(v)
  } catch {
    return String(v)
  }
}
