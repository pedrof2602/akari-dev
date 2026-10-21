// Buffer circular de texto por sesión (procesos-y-terminales.md FR-003/FR-004): nunca crece sin límite.
export class RingBuffer {
  private chunks: string[] = []
  private size = 0

  constructor(private readonly max = 2 * 1024 * 1024) {}

  push(chunk: string): void {
    this.chunks.push(chunk)
    this.size += chunk.length
    while (this.size > this.max && this.chunks.length > 1) this.size -= this.chunks.shift()!.length
    if (this.size > this.max) {
      const only = this.chunks[0]!.slice(-this.max)
      this.chunks = [only]
      this.size = only.length
    }
  }

  toString(): string {
    return this.chunks.join('')
  }
}

// Quita secuencias de control para el transcript guardado (datos-locales.md).
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b[@-Z\\-_]|[\x00-\x08\x0b-\x1f\x7f]/g
export function stripAnsi(s: string): string {
  return s.replace(/\r\n?/g, '\n').replace(ANSI, '')
}
