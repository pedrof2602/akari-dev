import * as pty from 'node-pty'
import { RingBuffer } from './agents/ringBuffer'
import { terminateTree } from './procTree'

// Terminales sueltas (login de Claude, Codex y GitHub en el onboarding y en Ajustes > Cuentas).

interface Term {
  proc: pty.IPty
  buf: RingBuffer
}

export class Terminals {
  private terms = new Map<string, Term>()

  constructor(
    private readonly onData: (id: string, data: string) => void,
    private readonly onExit: (id: string, code: number) => void
  ) {}

  open(id: string, file: string, args: string[], cwd: string, env: Record<string, string>): void {
    if (this.terms.has(id)) return
    const proc = pty.spawn(file, args, { name: 'xterm-256color', cols: 100, rows: 24, cwd, env })
    const t: Term = { proc, buf: new RingBuffer(512 * 1024) }
    proc.onData((d) => {
      t.buf.push(d)
      this.onData(id, d)
    })
    proc.onExit(({ exitCode }) => {
      this.terms.delete(id)
      this.onExit(id, exitCode)
    })
    this.terms.set(id, t)
  }

  has(id: string): boolean {
    return this.terms.has(id)
  }
  buffer(id: string): string | null {
    return this.terms.get(id)?.buf.toString() ?? null
  }
  write(id: string, data: string): boolean {
    const t = this.terms.get(id)
    t?.proc.write(data)
    return !!t
  }
  resize(id: string, cols: number, rows: number): boolean {
    const t = this.terms.get(id)
    t?.proc.resize(cols, rows)
    return !!t
  }
  async close(id: string): Promise<void> {
    const t = this.terms.get(id)
    if (t) await terminateTree(t.proc.pid, 500)
    this.terms.delete(id)
  }
  async closeAll(): Promise<void> {
    await Promise.all([...this.terms.keys()].map((id) => this.close(id)))
  }
}
