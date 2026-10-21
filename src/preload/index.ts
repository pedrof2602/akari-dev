import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { EVENT_CHANNELS, INVOKE_NAME } from '../shared/channels'

// Puente mínimo. El principal solo atiende canales registrados y valida cada entrada con zod.
const eventSet = new Set<string>(EVENT_CHANNELS)

contextBridge.exposeInMainWorld('akari', {
  invoke(channel: string, payload?: unknown) {
    if (!INVOKE_NAME.test(channel)) return Promise.resolve({ ok: false, code: 'unknown_channel' })
    return ipcRenderer.invoke(channel, payload)
  },
  on(channel: string, cb: (payload: unknown) => void) {
    if (!eventSet.has(channel)) return () => undefined
    const listener = (_e: IpcRendererEvent, payload: unknown) => cb(payload)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  }
})
