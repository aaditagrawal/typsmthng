import * as stylex from '@stylexjs/stylex'
import { useCallback, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'

export interface ContextMenuAction {
  label: string
  icon?: React.ReactNode
  onClick: () => void
  danger?: boolean
  disabled?: boolean
  children?: ContextMenuAction[]
}

function ContextMenuPanel({
  x,
  y,
  actions,
  onClose,
  onCloseSubmenu,
}: {
  x: number
  y: number
  actions: ContextMenuAction[]
  onClose: () => void
  onCloseSubmenu?: () => void
}) {
  const [submenu, setSubmenu] = useState<{ index: number; x: number; y: number } | null>(null)
  const openSubmenuIndex = submenu?.index ?? null
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])
  const estimatedWidth = 232

  // Measure once the menu and its items are attached, before the first paint.
  const panelRef = useCallback((panel: HTMLDivElement | null) => {
    if (!panel) return
    const rect = panel.getBoundingClientRect()
    const width = rect.width || 220
    const height = rect.height
    panel.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`
    panel.style.top = `${Math.max(8, Math.min(y, window.innerHeight - height - 8))}px`

    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    const firstEnabled = itemRefs.current.find((element) => element && !element.disabled)
    firstEnabled?.focus()
    return () => {
      if (previouslyFocused && previouslyFocused.isConnected && previouslyFocused !== document.body) {
        previouslyFocused.focus()
      }
    }
  }, [x, y])

  const moveFocus = (direction: 1 | -1) => {
    const items = itemRefs.current.filter(
      (element): element is HTMLButtonElement => Boolean(element && !element.disabled),
    )
    if (items.length === 0) return
    const activeIndex = items.findIndex((element) => element === document.activeElement)
    const nextIndex = activeIndex === -1
      ? (direction === 1 ? 0 : items.length - 1)
      : (activeIndex + direction + items.length) % items.length
    items[nextIndex].focus()
  }

  const openSubmenuFor = (index: number) => {
    const trigger = itemRefs.current[index]
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const preferredLeft = rect.right - 2
    const resolvedLeft = preferredLeft + estimatedWidth <= window.innerWidth - 8
      ? preferredLeft
      : rect.left - estimatedWidth + 2

    setSubmenu({
      index,
      x: resolvedLeft,
      y: Math.max(8, Math.min(rect.top - 6, window.innerHeight - 80)),
    })
  }

  const closeSubmenu = () => {
    setSubmenu(null)
  }

  return (
    <div
      onMouseLeave={closeSubmenu}
      onMouseDown={(event) => {
        event.stopPropagation()
      }}
      onClick={(event) => {
        event.stopPropagation()
      }}
      style={{ position: 'relative' }}
    >
      <div
        ref={panelRef}
        role="menu"
        {...stylex.props(styles.element1)}
        style={{
          background: 'var(--bg-elevated)',
          border: 'none',
          borderRadius: '2px',
          fontFamily: 'var(--font-mono)',
          boxShadow: '0 10px 24px rgba(0, 0, 0, 0.22)',
          padding: '6px',
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            event.stopPropagation()
            moveFocus(1)
          } else if (event.key === 'ArrowUp') {
            event.preventDefault()
            event.stopPropagation()
            moveFocus(-1)
          } else if (event.key === 'ArrowRight') {
            const index = itemRefs.current.findIndex((element) => element === document.activeElement)
            const action = index >= 0 ? actions[index] : undefined
            if (action?.children?.length && !action.disabled) {
              event.preventDefault()
              event.stopPropagation()
              openSubmenuFor(index)
            }
          } else if (event.key === 'ArrowLeft' && onCloseSubmenu) {
            event.preventDefault()
            event.stopPropagation()
            onCloseSubmenu()
          }
        }}
      >
        {actions.map((action, index) => (
          <div key={`${action.label}-${index}`}>
            {index > 0 && (
              <div
                aria-hidden="true"
                style={{
                  height: '1px',
                  background: 'color-mix(in srgb, var(--text-tertiary) 30%, transparent)',
                  margin: '4px 0 4px 12px',
                }}
              />
            )}
            <button
              ref={(element) => {
                itemRefs.current[index] = element
              }}
              type="button"
              role="menuitem"
              disabled={action.disabled}
              aria-disabled={action.disabled || undefined}
              aria-haspopup={action.children?.length ? 'menu' : undefined}
              aria-expanded={action.children?.length ? openSubmenuIndex === index : undefined}
              {...stylex.props(styles.element2)}
              style={{
                color: action.disabled
                  ? 'var(--text-tertiary)'
                  : action.danger
                    ? 'var(--status-error)'
                    : 'var(--text-secondary)',
                fontSize: '11px',
                fontFamily: 'var(--font-mono)',
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                cursor: action.disabled ? 'not-allowed' : 'pointer',
                opacity: action.disabled ? 0.5 : 1,
                textAlign: 'left',
                background: openSubmenuIndex === index ? 'var(--bg-hover)' : 'transparent',
              }}
              onMouseDown={(event) => {
                event.stopPropagation()
              }}
              onMouseEnter={(event) => {
                if (action.disabled) return
                if (action.children?.length) {
                  openSubmenuFor(index)
                } else {
                  closeSubmenu()
                }
                event.currentTarget.style.background = 'var(--bg-hover)'
                if (!action.danger) event.currentTarget.style.color = 'var(--text-primary)'
              }}
              onMouseLeave={(event) => {
                if (openSubmenuIndex !== index) {
                  event.currentTarget.style.background = 'transparent'
                }
                if (!action.disabled && !action.danger) {
                  event.currentTarget.style.color = 'var(--text-secondary)'
                }
              }}
              onFocus={(event) => {
                if (action.disabled) return
                event.currentTarget.style.background = 'var(--bg-hover)'
                if (!action.danger) event.currentTarget.style.color = 'var(--text-primary)'
              }}
              onBlur={(event) => {
                if (openSubmenuIndex !== index) {
                  event.currentTarget.style.background = 'transparent'
                }
                if (!action.disabled && !action.danger) {
                  event.currentTarget.style.color = 'var(--text-secondary)'
                }
              }}
              onClick={() => {
                if (action.disabled) return
                if (action.children?.length) {
                  if (openSubmenuIndex === index) {
                    closeSubmenu()
                  } else {
                    openSubmenuFor(index)
                  }
                  return
                }
                action.onClick()
                onClose()
              }}
            >
              <span
                style={{
                  width: '16px',
                  minWidth: '16px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {action.icon ?? null}
              </span>
              <span style={{ flex: 1 }}>{action.label}</span>
              {action.children?.length ? <ChevronRight size={12} /> : null}
            </button>
          </div>
        ))}
      </div>

      {submenu && actions[submenu.index]?.children?.length && (
        <ContextMenuPanel
          x={submenu.x}
          y={submenu.y}
          actions={actions[submenu.index].children!}
          onClose={onClose}
          onCloseSubmenu={closeSubmenu}
        />
      )}
    </div>
  )
}

export function ContextMenu({
  x,
  y,
  actions,
  onClose,
}: {
  x: number
  y: number
  actions: ContextMenuAction[]
  onClose: () => void
}) {
  const backdropRef = useCallback(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }

    const handleWindowChange = () => onClose()

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', handleWindowChange)
    window.addEventListener('scroll', handleWindowChange, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', handleWindowChange)
      window.removeEventListener('scroll', handleWindowChange, true)
    }
  }, [onClose])

  return (
    <>
      <div
        ref={backdropRef}
        {...stylex.props(styles.element3)}
        onMouseDown={(event) => {
          event.preventDefault()
        }}
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }}
      />
      <ContextMenuPanel x={x} y={y} actions={actions} onClose={onClose} />
    </>
  )
}

const styles = stylex.create({
  "element1": {
    "position": "fixed",
    "zIndex": 50,
    "minWidth": "220px"
  },
  "element2": {
    "display": "flex",
    "width": "100%",
    "alignItems": "center",
    "gap": "calc(var(--spacing) * 3)",
    "paddingInline": "calc(var(--spacing) * 4)",
    "paddingBlock": "calc(var(--spacing) * 2)"
  },
  "element3": {
    "position": "fixed",
    "inset": "calc(var(--spacing) * 0)",
    "zIndex": 40
  }
})
