import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Menu } from '../src/renderer/src/components/ui'

describe('Menu', () => {
  it('el botón de "…" solo muestra el icono: la etiqueta queda para lectores de pantalla', () => {
    const html = renderToStaticMarkup(createElement(Menu, { label: 'Más opciones: Desarrollador', trigger: createElement('i'), items: [] }))
    expect(html).toContain('<span class="sr-only">Más opciones: Desarrollador</span>')
  })
})
