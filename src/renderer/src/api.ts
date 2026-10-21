import type { EventChannel, InvokeChannel, IpcResult } from '../../shared/ipc'

// Cliente IPC tipado mínimo. Los errores llegan como datos con un código traducible (errors.<code>).
declare global {
  interface Window {
    akari: {
      invoke(channel: string, payload?: unknown): Promise<IpcResult<unknown>>
      on(channel: string, cb: (payload: unknown) => void): () => void
    }
  }
}

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly detail?: string
  ) {
    super(code)
  }
}

export async function call<T = unknown>(channel: InvokeChannel, payload?: unknown): Promise<T> {
  const r = await window.akari.invoke(channel, payload)
  if (!r.ok) throw new ApiError(r.code, r.detail)
  return r.data as T
}

export function on<T = unknown>(channel: EventChannel, cb: (payload: T) => void): () => void {
  return window.akari.on(channel, (p) => cb(p as T))
}
