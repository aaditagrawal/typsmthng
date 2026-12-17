import * as stylex from '@stylexjs/stylex'
import { lazy, Suspense } from 'react'
import { Loader2 } from 'lucide-react'
import { useProjectStore } from '@/stores/project-store'
import { preloadWorkspaceShell } from '@/components/workspace/preload'
import { UpdateToast } from '@/components/layout/update-toast'

const HomeShell = lazy(() => import('@/components/home/home-shell'))
const WorkspaceShell = lazy(() => import('@/components/workspace/workspace-shell'))

function FullscreenLoading({ label }: { label: string }) {
  return (
    <div
      {...stylex.props(styles.element1)}
      style={{ background: 'var(--bg-app)' }}
    >
      <div {...stylex.props(styles.element2)} style={{ color: 'var(--text-tertiary)' }}>
        <Loader2 size={20} {...stylex.props(styles.element3)} />
        <span
          style={{
            fontFamily: 'var(--font-mono)',
            fontSize: '12px',
            letterSpacing: '0.05em',
            textTransform: 'uppercase',
          }}
        >
          {label}
        </span>
      </div>
    </div>
  )
}

export default function App() {
  const storageNotice = useProjectStore((s) => s.storageNotice)
  const loading = useProjectStore((s) => s.loading)
  const hasSelectedProject = useProjectStore((s) => s.hasSelectedProject)

  let content: React.ReactNode
  if (loading) {
    content = <FullscreenLoading label="Loading..." />
  } else if (!hasSelectedProject) {
    content = (
      <Suspense fallback={<FullscreenLoading label="Loading home..." />}>
        <HomeShell onPreloadWorkspace={() => { void preloadWorkspaceShell() }} />
      </Suspense>
    )
  } else {
    content = (
      <Suspense fallback={<FullscreenLoading label="Loading workspace..." />}>
        <WorkspaceShell />
      </Suspense>
    )
  }

  return (
    <>
      {content}
      {storageNotice && (
        <div className="storage-notice" role="status">
          <span>{storageNotice}</span>
          <button onClick={() => useProjectStore.setState({ storageNotice: null })}>Dismiss</button>
        </div>
      )}
      {/* Keep the listener mounted while moving between home and workspace. */}
      <UpdateToast />
    </>
  )
}

const spin = stylex.keyframes({ to: { transform: 'rotate(360deg)' } })
const styles = stylex.create({
  "element1": {
    "display": "flex",
    "height": "100%",
    "width": "100%",
    "alignItems": "center",
    "justifyContent": "center"
  },
  "element2": {
    "display": "flex",
    "flexDirection": "column",
    "alignItems": "center",
    "gap": "calc(var(--spacing) * 3)"
  },
  "element3": {
    "animationName": spin,
    "animationDuration": "var(--motion-spinner-duration)",
    "animationTimingFunction": "linear",
    "animationIterationCount": "infinite"
  }
})
