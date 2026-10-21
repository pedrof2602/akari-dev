import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { call, on } from '../api'

// Terminal embebida "sin marcos" (procesos-y-terminales.md FR-002..FR-005).

function themeFromCss(): Record<string, string> {
  const css = getComputedStyle(document.documentElement)
  const v = (n: string) => css.getPropertyValue(n).trim()
  const dark = document.documentElement.dataset.theme === 'dark'
  return {
    background: v('--surface'),
    foreground: v('--text'),
    cursor: v('--accent'),
    cursorAccent: v('--surface'),
    selectionBackground: dark ? '#3a4566' : '#cfdcf7',
    black: dark ? '#2c2c33' : '#1d1d1f',
    brightBlack: dark ? '#6e6e78' : '#6e6e73',
    red: dark ? '#ff7a70' : '#c2372f',
    green: dark ? '#6fcf97' : '#2d7a4f',
    yellow: dark ? '#f2b54a' : '#8a5a00',
    blue: dark ? '#7ea2ff' : '#2f62d6',
    magenta: dark ? '#ae96f0' : '#7a4fcf',
    cyan: dark ? '#5fc6d6' : '#1a7f8e',
    white: dark ? '#d4d4d8' : '#e6e6e2'
  }
}

const APP_SHORTCUTS = (e: KeyboardEvent) => e.ctrlKey && !e.shiftKey && ['k', 'n', ','].includes(e.key.toLowerCase())

export function TerminalView({ id, focusTick = 0, onActivity }: { id: string; focusTick?: number; onActivity?: () => void }) {
  const { t } = useTranslation()
  const host = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const activity = useRef(onActivity)
  activity.current = onActivity

  useEffect(() => {
    const el = host.current!
    const term = new Terminal({
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--font-mono'),
      fontSize: 13,
      lineHeight: 1.25,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: false,
      theme: themeFromCss()
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(el)
    termRef.current = term
    // WebGL para texto nítido en HiDPI; si falla, queda el renderer DOM.
    void import('@xterm/addon-webgl')
      .then(({ WebglAddon }) => {
        const gl = new WebglAddon()
        gl.onContextLoss(() => gl.dispose())
        term.loadAddon(gl)
      })
      .catch(() => undefined)

    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true
      if (APP_SHORTCUTS(e)) return false
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'c') {
        const sel = term.getSelection()
        if (sel) void call('app:copyText', { text: sel })
        return false
      }
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'v') {
        void navigator.clipboard.readText().then((txt) => term.paste(txt)).catch(() => undefined)
        return false
      }
      return true
    })

    // Escrituras agrupadas por frame para ráfagas grandes.
    let pending = ''
    let raf = 0
    const flush = () => {
      raf = 0
      term.write(pending)
      pending = ''
    }
    const off = on<{ id: string; data: string }>('term:data', (m) => {
      if (m.id !== id) return
      pending += m.data
      activity.current?.()
      if (!raf) raf = requestAnimationFrame(flush)
    })
    void call<string | null>('term:attach', { id }).then((buf) => {
      if (buf) term.write(buf)
    })
    const input = term.onData((data) => void call('term:input', { id, data }))

    let timer: ReturnType<typeof setTimeout> | undefined
    const resize = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (!el.offsetWidth) return
        fit.fit()
        void call('term:resize', { id, cols: term.cols, rows: term.rows })
      }, 50)
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()
    const themeObs = new MutationObserver(() => (term.options.theme = themeFromCss()))
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

    return () => {
      off()
      input.dispose()
      ro.disconnect()
      themeObs.disconnect()
      clearTimeout(timer)
      if (raf) cancelAnimationFrame(raf)
      term.dispose()
      termRef.current = null
    }
  }, [id])

  useEffect(() => {
    if (focusTick) termRef.current?.focus()
  }, [focusTick])

  return <div className="terminal" ref={host} role="region" aria-label={t('detail.terminalLabel')} />
}
