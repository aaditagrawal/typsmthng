import { useCallback } from 'react'

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Dialog accessibility helper: moves focus into the panel on open, traps Tab
 * within it, closes on Escape, and restores focus to the invoking element on
 * close. The panel element should have `tabIndex={-1}` so it can receive
 * initial focus, plus `role="dialog"`, `aria-modal="true"` and an aria-label.
 */
export function useDialogRef(onClose: () => void) {
  return useCallback((panel: HTMLDivElement | null) => {
    if (!panel) return
    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    if (!panel.contains(document.activeElement)) {
      const target = panel.querySelector<HTMLElement>('[data-initial-focus]') ?? panel
      target.focus()
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!event.defaultPrevented) onClose()
        return
      }
      if (event.key !== 'Tab') return

      const focusables = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
      if (focusables.length === 0) {
        event.preventDefault()
        panel.focus()
        return
      }

      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const active = document.activeElement
      if (event.shiftKey) {
        if (active === first || active === panel || !panel.contains(active)) {
          event.preventDefault()
          last.focus()
        }
      } else if (active === last || !panel.contains(active)) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      if (previouslyFocused?.isConnected && previouslyFocused !== document.body
        && (panel.contains(document.activeElement) || document.activeElement === document.body)) {
        previouslyFocused.focus()
      }
    }
  }, [onClose])
}
