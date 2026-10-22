import { run } from './exec'

// Segundo plano: con la opción activada (apagada por defecto), cerrar la ventana la oculta y los disparadores de los bots
// siguen corriendo; "Salir" desde la bandeja cierra de verdad. Sin la opción, cerrar la ventana cierra la app.
// Si el escritorio no muestra bandeja, no se oculta nada: ocultar la ventana sin ícono dejaría la app inalcanzable.

/** ¿Cerrar la ventana debe ocultarla en lugar de cerrar la app? */
export function hideOnClose(o: { trayEnabled: boolean; quitting: boolean }): boolean {
  return o.trayEnabled && !o.quitting
}

/** Interpreta la respuesta de `gdbus call … NameHasOwner`: "(true,)" o "(false,)". */
export function parseNameHasOwner(out: string): boolean | null {
  const m = /\((true|false),?\)/.exec(out)
  return m ? m[1] === 'true' : null
}

/**
 * ¿Hay quien muestre íconos de bandeja? Electron usa StatusNotifierItem: hace falta un `org.kde.StatusNotifierWatcher` en el
 * bus de sesión (KDE lo trae; GNOME solo con la extensión AppIndicator activa y funcionando). Sin `gdbus` no se puede saber:
 * se asume que hay en todo menos en GNOME.
 */
export async function hasTrayHost(env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const r = await run('gdbus', ['call', '--session', '--dest', 'org.freedesktop.DBus', '--object-path', '/org/freedesktop/DBus', '--method', 'org.freedesktop.DBus.NameHasOwner', 'org.kde.StatusNotifierWatcher'], { env, timeoutMs: 3000 })
  const has = r.code === 0 ? parseNameHasOwner(r.stdout) : null
  return has ?? !/gnome/i.test(env.XDG_CURRENT_DESKTOP ?? '')
}
