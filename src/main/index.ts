import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BrowserWindow, Menu, Tray, app, dialog, ipcMain, nativeImage, screen } from 'electron'
import { invokeSchemas, INVOKE_CHANNELS, type IpcResult } from '../shared/ipc'
import { createApp, type AppContext } from './app'
import { FutureDatabaseError, revertFlowsFile } from './db'
import { t } from './i18n'
import { ensurePaths, resolvePaths } from './paths'
import { hasTrayHost, hideOnClose } from './tray'
import { TaskError } from './tasks'

// Proceso principal. Spec: plataforma-linux.md (ventana, instancia única, cierre) y datos-locales.md.

app.commandLine.appendSwitch('class', 'akari-dev')
// Tests e2e: nunca tocar el llavero real del usuario.
if (process.env.AKARI_E2E === '1') app.commandLine.appendSwitch('password-store', 'basic')
const paths = resolvePaths()
ensurePaths(paths)
// Electron guarda su caché en userData: se aloja dentro de las rutas XDG propias (FR-005).
app.setPath('userData', join(paths.cache, 'electron'))
app.setPath('sessionData', join(paths.cache, 'electron'))
// El candado vive en userData: una instancia por carpeta de datos (AKARI_DATA_DIR no choca con la app real).
if (!app.requestSingleInstanceLock()) app.quit()

let ctx: AppContext | null = null
let win: BrowserWindow | null = null
let quitting = false
let tray: Tray | null = null

const here = dirname(fileURLToPath(import.meta.url))
const isDev = !app.isPackaged && !!process.env.ELECTRON_RENDERER_URL
const hookScript = app.isPackaged ? join(process.resourcesPath, 'hook', 'akari-hook.cjs') : join(app.getAppPath(), 'resources', 'hook', 'akari-hook.cjs')

function registerIpc(c: AppContext): void {
  for (const channel of INVOKE_CHANNELS) {
    ipcMain.handle(channel, async (event, payload): Promise<IpcResult<unknown>> => {
      // Solo la ventana propia puede hablar con el principal.
      const url = event.senderFrame?.url ?? ''
      if (!(url.startsWith('file://') || (isDev && url.startsWith(process.env.ELECTRON_RENDERER_URL!)))) return { ok: false, code: 'forbidden' }
      const parsed = invokeSchemas[channel].safeParse(payload)
      if (!parsed.success) return { ok: false, code: 'invalid_input' }
      try {
        const handler = c.handlers[channel] as (i: unknown) => unknown
        return { ok: true, data: (await handler(parsed.data)) ?? null }
      } catch (e) {
        const err = e as Error
        if (!(e instanceof TaskError)) c.log.error(`ipc ${channel}`, err.stack ?? err.message)
        return { ok: false, code: e instanceof TaskError ? e.code : 'unexpected', detail: c.log.redact(e instanceof TaskError ? (e.detail ?? '') : err.message) }
      }
    })
  }
}

function createWindow(c: AppContext): BrowserWindow {
  const s = c.settings.get()
  const area = screen.getPrimaryDisplay().workAreaSize
  const w = new BrowserWindow({
    width: Math.min(s.window.width, area.width),
    height: Math.min(s.window.height, area.height),
    x: s.window.x,
    y: s.window.y,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Akari Dev',
    icon: join(app.getAppPath(), 'resources', 'icon.png'),
    // Ventana propia estilo macOS: sin marco del sistema; transparente para que las esquinas redondeadas se vean.
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  })
  w.once('ready-to-show', () => w.show())
  // La interfaz cambia según el estado de la ventana (HIG: la activa y la inactiva se distinguen).
  const state = () => c.send('window:state', { focused: w.isFocused(), maximized: w.isMaximized() || w.isFullScreen() })
  for (const ev of ['focus', 'blur', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen'] as const) w.on(ev as 'focus', state)
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', (e, url) => {
    if (!isDev || !url.startsWith(process.env.ELECTRON_RENDERER_URL!)) e.preventDefault()
  })
  // Cerrar con tareas trabajando: un solo diálogo, con la ventana visible detrás (procesos-y-terminales.md H3).
  w.on('close', (e) => {
    if (quitting) return
    // Con la bandeja activada, cerrar oculta la ventana: los bots con disparador siguen corriendo.
    if (hideOnClose({ trayEnabled: c.settings.get().trayEnabled && !!tray, quitting })) {
      e.preventDefault()
      w.hide()
      return
    }
    const n = c.tasks.activeCount()
    // e2e: sin diálogo nativo (bloquea el cierre y nadie lo contesta).
    if (n > 0 && process.env.AKARI_E2E !== '1') {
      const lang = c.lang()
      const choice = dialog.showMessageBoxSync(w, {
        type: 'warning',
        buttons: [t(lang, 'quit.cancel'), t(lang, 'quit.confirm')],
        defaultId: 0,
        cancelId: 0,
        title: 'Akari Dev',
        message: t(lang, 'quit.message', { count: n }),
        detail: t(lang, 'quit.detail')
      })
      if (choice !== 1) {
        e.preventDefault()
        return
      }
    }
    if (!w.isMaximized() && !w.isMinimized()) c.settings.update({ window: w.getBounds() })
    quitting = true
  })
  if (isDev) void w.loadURL(process.env.ELECTRON_RENDERER_URL!)
  else void w.loadFile(join(here, '../renderer/index.html'))
  return w
}

function showWindow(): void {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

/** Crea o quita el ícono de la bandeja según el ajuste (y solo si el escritorio tiene dónde mostrarlo). */
async function syncTray(c: AppContext): Promise<void> {
  const on = c.settings.get().trayEnabled && (await hasTrayHost())
  if (!on && tray) {
    tray.destroy()
    tray = null
  }
  if (!on || tray) return
  try {
    tray = new Tray(nativeImage.createFromPath(join(app.getAppPath(), 'resources', 'icon.png')).resize({ width: 22, height: 22 }))
  } catch {
    // Sin bandeja disponible: la opción no hace nada y cerrar la ventana cierra la app, como siempre.
    return
  }
  const lang = c.lang()
  tray.setToolTip('Akari Dev')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: t(lang, 'tray.open'), click: showWindow },
      { label: t(lang, 'tray.pauseAll'), click: () => c.pauseAllBots(true) },
      { label: t(lang, 'tray.resumeAll'), click: () => c.pauseAllBots(false) },
      { type: 'separator' },
      {
        label: t(lang, 'tray.quit'),
        click: () => {
          // Sale por el camino de siempre (incluido el aviso si hay tareas trabajando).
          tray?.destroy()
          tray = null
          showWindow()
          win?.close()
        }
      }
    ])
  )
  tray.on('click', showWindow)
}

// Una segunda instancia (por ejemplo, desde el lanzador) trae la ventana de vuelta, también si estaba oculta en la bandeja.
app.on('second-instance', showWindow)

app.whenReady().then(() => {
  // Volver a una versión anterior: deshace la migración de flujos (v10) y sale (docs/ASSUMPTIONS.md §6).
  if (process.env.AKARI_REVERT_FLOWS === '1') {
    const done = revertFlowsFile(paths.db)
    console.warn(done ? 'Base de datos devuelta a v9.' : 'La base no está en v10: no hay nada que deshacer.')
    app.exit(0)
    return
  }
  try {
    ctx = createApp(paths, hookScript)
  } catch (e) {
    if (e instanceof FutureDatabaseError) {
      dialog.showErrorBox('Akari Dev', 'Estos datos son de una versión más nueva de Akari Dev. / This data is from a newer Akari Dev version.')
    } else dialog.showErrorBox('Akari Dev', (e as Error).message)
    app.exit(1)
    return
  }
  registerIpc(ctx)
  win = createWindow(ctx)
  ctx.setWindow(win)
  void syncTray(ctx)
  ctx.onSettings(() => ctx && void syncTray(ctx))
  // Si la extensión de bandeja se activa después, al volver a la ventana se vuelve a mirar.
  win.on('focus', () => ctx && void syncTray(ctx))
  win.on('closed', () => {
    win = null
    ctx?.setWindow(null)
  })
})

// Cerrar la última ventana cierra la app y no deja procesos (FR-031, SC-004).
app.on('window-all-closed', () => {
  quitting = true
  void (ctx?.shutdown() ?? Promise.resolve()).finally(() => app.exit(0))
})
