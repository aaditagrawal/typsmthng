import * as stylex from '@stylexjs/stylex'
import { useSyncExternalStore } from 'react'
import { getZoomBadge, subscribeZoomBadge } from '@/lib/editor-zoom'
import { mountEditor } from './editor-session'

export function TypstEditor() {
  const zoomBadge = useSyncExternalStore(subscribeZoomBadge, getZoomBadge)
  return (
    <div
      ref={mountEditor}
      {...stylex.props(styles.element1)}
      style={{ background: 'var(--bg-surface)', position: 'relative' }}
    >
      {zoomBadge && (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            right: '18px',
            bottom: '14px',
            zIndex: 5,
            pointerEvents: 'none',
            padding: '4px 8px',
            borderRadius: '2px',
            border: '1px solid var(--border-strong)',
            background: 'var(--bg-elevated)',
            color: 'var(--text-primary)',
            fontFamily: 'var(--font-mono)',
            fontSize: '12px',
            letterSpacing: '0.04em',
          }}
        >
          {zoomBadge}
        </div>
      )}
    </div>
  )
}

const styles = stylex.create({
  "element1": {
    "height": "100%",
    "width": "100%",
    "overflow": "hidden"
  }
})
