import * as stylex from '@stylexjs/stylex'
import { useState, useSyncExternalStore } from 'react'
import { X, RefreshCw } from 'lucide-react'

type UpdateDetail = { update: () => void }

// The service worker owns the available update. Retain its action until the
// user acknowledges it, even if React resubscribes in Strict Mode.
function createUpdateInbox() {
  let pending: UpdateDetail | null = null
  return {
    read: () => pending,
    subscribe(notify: () => void) {
      const receive = (event: Event) => {
        const detail = (event as CustomEvent<UpdateDetail>).detail
        if (typeof detail?.update !== 'function') return
        pending = { update: detail.update }
        notify()
      }
      window.addEventListener('sw-update-available', receive)
      return () => window.removeEventListener('sw-update-available', receive)
    },
  }
}

export function UpdateToast() {
  const [inbox] = useState(createUpdateInbox)
  const pending = useSyncExternalStore(inbox.subscribe, inbox.read)
  const [dismissed, dismiss] = useState<UpdateDetail | null>(null)
  if (!pending || pending === dismissed) return null

  return (
    <div
      role="status"
      {...stylex.props(styles.element1)}
      style={{
        background: 'var(--bg-elevated)',
        border: '1px solid var(--border-default)',
        color: 'var(--text-primary)',
        maxWidth: '360px',
      }}
    >
      <span {...stylex.props(styles.element2)}>New version available</span>
      <button
        onClick={() => {
          dismiss(pending)
          pending.update()
        }}
        {...stylex.props(styles.element3)}
        style={{ background: 'var(--accent)', color: '#fff' }}
      >
        <RefreshCw size={12} />
        Refresh
      </button>
      <button
        onClick={() => dismiss(pending)}
        {...stylex.props(styles.element4)}
        style={{ color: 'var(--text-tertiary)' }}
        aria-label="Dismiss update"
      >
        <X size={14} />
      </button>
    </div>
  )
}

const styles = stylex.create({
  "element1": {
    "position": "fixed",
    "right": "calc(var(--spacing) * 4)",
    "bottom": "calc(var(--spacing) * 4)",
    "zIndex": 50,
    "display": "flex",
    "alignItems": "center",
    "gap": "calc(var(--spacing) * 3)",
    "borderRadius": "var(--radius-lg)",
    "paddingInline": "calc(var(--spacing) * 4)",
    "paddingBlock": "calc(var(--spacing) * 3)",
    "--tw-shadow": "0 10px 15px -3px var(--tw-shadow-color, #0000001a), 0 4px 6px -4px var(--tw-shadow-color, #0000001a)",
    "boxShadow": "var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow)"
  },
  "element2": {
    "flex": "1",
    "fontSize": "var(--text-xs)",
    "lineHeight": "var(--tw-leading, var(--text-xs--line-height))"
  },
  "element3": {
    "display": "flex",
    "alignItems": "center",
    "gap": "calc(var(--spacing) * 1.5)",
    "borderRadius": ".25rem",
    "paddingInline": "calc(var(--spacing) * 2.5)",
    "paddingBlock": "calc(var(--spacing) * 1)",
    "fontSize": "var(--text-xs)",
    "lineHeight": "var(--tw-leading, var(--text-xs--line-height))",
    "--tw-font-weight": "var(--font-weight-medium)",
    "fontWeight": "var(--font-weight-medium)"
  },
  "element4": {
    "borderRadius": ".25rem",
    "padding": "calc(var(--spacing) * .5)"
  }
})
