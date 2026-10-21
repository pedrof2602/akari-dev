import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { EVENT_CHANNELS, INVOKE_CHANNELS } from '../shared/ipc'

// Puente mínimo: solo canales conocidos. La validación real ocurre en el principal (zod).
const invokeSet = new Set<string>(INVOKE_CHANNELS)
const eventSet = new Set<string>(EVENT_CHANNELS)

contextBridge.exposeInMainWorld('akari', {
  invoke(channel: string, payload?: unknown) {
    if (!invokeSet.has(channel)) return Promise.resolve({ ok: false, code: 'unknown_channel' })
    return ipcRenderer.invoke(channel, payload)
  },
  on(channel: string, cb: (payload: unknown) => void) {
    if (!eventSet.has(channel)) return () => undefined
    const listener = (_e: IpcRendererEvent, payload: unknown) => cb(payload)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  }
})
