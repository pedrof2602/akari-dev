import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Check } from 'lucide-react'

// Pop-up button de macOS (HIG "Pop-up buttons"): muestra la opción elegida y abre un menú con una tilde en ella.
// Reemplaza al <select> nativo, cuyo menú en Linux no sigue el tema. Patrón accesible "select-only combobox".

export interface PopUpOption<T extends string> {
  value: T
  label: string
}

export function PopUp<T extends string>({
  value,
  options,
  onChange,
  label,
  className = ''
}: {
  value: T
  options: PopUpOption<T>[]
  onChange: (v: T) => void
  label: string
  className?: string
}) {
  const id = useId()
  const btn = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [place, setPlace] = useState<CSSProperties>({})
  const typed = useRef({ text: '', at: 0 })
  const current = options.find((o) => o.value === value) ?? options[0]
  const selectedIndex = Math.max(0, options.findIndex((o) => o.value === value))

  const show = () => {
    setActive(selectedIndex)
    setOpen(true)
  }
  const choose = (i: number) => {
    const o = options[i]
    if (o) onChange(o.value)
    setOpen(false)
    btn.current?.focus()
  }

  // Abajo del botón si entra; si no, arriba. Fijo respecto de la ventana: ningún contenedor lo recorta.
  useLayoutEffect(() => {
    if (!open || !btn.current) return
    const r = btn.current.getBoundingClientRect()
    const w = Math.max(r.width, 180)
    const h = Math.min(320, options.length * 28 + 12)
    const below = window.innerHeight - r.bottom - 8
    const top = below >= h || below >= r.top ? r.bottom + 4 : Math.max(8, r.top - h - 4)
    let left = r.left
    if (r.left + w > window.innerWidth - 8 && r.right - w >= 8) {
      left = r.right - w
    } else if (r.left + w > window.innerWidth - 8) {
      left = window.innerWidth - w - 8
    }
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8))
    setPlace({ top, left, minWidth: r.width, maxHeight: h })
  }, [open, options.length])

  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if ((e.type === 'mousedown' || e.type === 'scroll') && (e.target as Element).closest?.(`[data-popup="${id}"]`)) return
      setOpen(false)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('blur', close)
    }
  }, [open, id])

  const onKey = (e: React.KeyboardEvent) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault()
        show()
      }
      return
    }
    const last = options.length - 1
    if (e.key === 'ArrowDown') setActive((i) => Math.min(last, i + 1))
    else if (e.key === 'ArrowUp') setActive((i) => Math.max(0, i - 1))
    else if (e.key === 'Home') setActive(0)
    else if (e.key === 'End') setActive(last)
    else if (e.key === 'Enter' || e.key === ' ') choose(active)
    else if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.stopPropagation()
      setOpen(false)
      return
    } else if (e.key.length === 1) {
      // Escribir salta a la opción que empieza así, como en macOS.
      const now = Date.now()
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : '') + e.key.toLowerCase(), at: now }
      const i = options.findIndex((o) => o.label.toLowerCase().startsWith(typed.current.text))
      if (i >= 0) setActive(i)
      return
    } else return
    e.preventDefault()
  }

  return (
    <>
      <button
        ref={btn}
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        className={`popup-btn ${className}`}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKey}
      >
        <span className="truncate">{current?.label}</span>
        <svg viewBox="0 0 10 14" width="9" height="13" aria-hidden>
          <path d="M2 5l3-3 3 3M2 9l3 3 3-3" />
        </svg>
      </button>
      {open &&
        createPortal(
          <ul id={id} role="listbox" aria-label={label} className="popup-menu" style={place} data-popup={id}>
            {options.map((o, i) => (
              <li
                key={o.value}
                id={`${id}-${i}`}
                role="option"
                aria-selected={o.value === value}
                className={`popup-item ${i === active ? 'active' : ''}`}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => {
                  e.preventDefault()
                  choose(i)
                }}
              >
                <span className="popup-check" aria-hidden>
                  {o.value === value && <Check size={13} strokeWidth={2.5} />}
                </span>
                {o.label}
              </li>
            ))}
          </ul>,
          document.body
        )}
    </>
  )
}
