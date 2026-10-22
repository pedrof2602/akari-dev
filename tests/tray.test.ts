import { describe, expect, it } from 'vitest'
import { hasTrayHost, hideOnClose, parseNameHasOwner } from '../src/main/tray'

describe('segundo plano (bandeja)', () => {
  it('cerrar la ventana la oculta solo con la opción activada, con bandeja visible y sin estar saliendo', () => {
    expect(hideOnClose({ trayEnabled: true, quitting: false })).toBe(true)
    expect(hideOnClose({ trayEnabled: false, quitting: false })).toBe(false)
    expect(hideOnClose({ trayEnabled: true, quitting: true })).toBe(false)
  })

  it('lee la respuesta de gdbus', () => {
    expect(parseNameHasOwner('(true,)\n')).toBe(true)
    expect(parseNameHasOwner('(false,)')).toBe(false)
    expect(parseNameHasOwner('basura')).toBeNull()
  })

  it('sin gdbus ni respuesta: se asume bandeja en todo menos en GNOME', async () => {
    const noBus = { PATH: '/nonexistent', XDG_CURRENT_DESKTOP: 'KDE' }
    expect(await hasTrayHost(noBus)).toBe(true)
    expect(await hasTrayHost({ ...noBus, XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' })).toBe(false)
  })
})
