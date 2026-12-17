import * as stylex from '@stylexjs/stylex'
import { Panel, Group, Separator } from 'react-resizable-panels'
import { Toolbar } from '@/components/layout/toolbar'
import { StatusBar } from '@/components/layout/status-bar'
import { SafariBanner } from '@/components/layout/safari-banner'
import { useMemo, useSyncExternalStore } from 'react'
import { TypstEditor } from '@/components/editor/typst-editor'
import { PreviewPanel } from '@/components/preview/preview-panel'
import { FileTree } from '@/components/sidebar/file-tree'
import { SettingsModal } from '@/components/settings/settings-modal'
import { CommandSearch } from '@/components/search/command-search'
import { ImagePreviewModal } from '@/components/preview/image-preview-modal'
import { ErrorBoundary } from '@/components/layout/error-boundary'
import { useProjectStore } from '@/stores/project-store'

function useNarrowWorkspace() {
  const media = useMemo(() => {
    const query = window.matchMedia('(max-width: 767px)')
    return {
      matches: () => query.matches,
      subscribe(notify: () => void) {
        query.addEventListener('change', notify)
        return () => query.removeEventListener('change', notify)
      },
    }
  }, [])
  return useSyncExternalStore(media.subscribe, media.matches)
}

function workspaceTitle(state: ReturnType<typeof useProjectStore.getState>) {
  return [state.currentFilePath?.replace(/^\//, ''), state.getCurrentProject()?.name, 'typsmthng']
    .filter(Boolean).join(' — ')
}

function attachWorkspace() {
  const previousTitle = document.title
  document.title = workspaceTitle(useProjectStore.getState())
  const unsubscribe = useProjectStore.subscribe((state, previous) => {
    const changedFile = state.currentFilePath !== previous.currentFilePath
    if (changedFile || state.currentProjectId !== previous.currentProjectId || state.projects !== previous.projects) {
      const title = workspaceTitle(state)
      if (document.title !== title) document.title = title
    }
    if (changedFile && state.sidebarOpen && window.matchMedia('(max-width: 767px)').matches) {
      state.setSidebarOpen(false)
    }
  })
  return () => {
    unsubscribe()
    document.title = previousTitle
  }
}

export default function WorkspaceShell() {
  const projectName = useProjectStore((s) => s.getCurrentProject()?.name)
  const file = useProjectStore((s) => s.currentFilePath)
  const sidebarOpen = useProjectStore((s) => s.sidebarOpen)
  const narrow = useNarrowWorkspace()

  return (
    <ErrorBoundary fallbackMessage="The application encountered an unexpected error.">
      <div ref={attachWorkspace} {...stylex.props(styles.element1)} style={{ background: 'var(--bg-app)' }}>
        <SafariBanner />
        <Toolbar />
        <div className={["workspace-main", stylex.props(styles.element2).className].join(' ')}>
          {narrow && sidebarOpen && (
            <div
              className="workspace-scrim"
              data-testid="workspace-scrim"
              aria-hidden="true"
              onClick={() => useProjectStore.getState().setSidebarOpen(false)}
            />
          )}
          {/* Keep mounted so expand/search/rename state survives hide/show. */}
          <div
            className={["workspace-sidebar", stylex.props(styles.element3).className].join(' ')}
            hidden={!sidebarOpen}
            inert={!sidebarOpen ? true : undefined}
            style={{
              width: sidebarOpen ? (narrow ? 'min(85vw, 320px)' : '240px') : 0,
              borderRight: sidebarOpen ? '1px solid var(--border-default)' : 'none',
              background: 'var(--bg-surface)',
            }}
          >
            <FileTree />
          </div>
          {projectName && !file ? (
            <div className="empty-project">
              <p>No file open</p>
              <button onClick={() => useProjectStore.getState().setSidebarOpen(true)}>
                Show files
              </button>
            </div>
          ) : (
            <Group
              orientation={narrow ? 'vertical' : 'horizontal'}
              className={["workspace-panels", stylex.props(styles.element4).className].join(' ')}
            >
              <Panel defaultSize={50} minSize={25}>
                <ErrorBoundary fallbackMessage="Editor crashed.">
                  <TypstEditor />
                </ErrorBoundary>
              </Panel>
              <Separator />
              <Panel defaultSize={50} minSize={25}>
                <ErrorBoundary fallbackMessage="Preview crashed.">
                  <PreviewPanel />
                </ErrorBoundary>
              </Panel>
            </Group>
          )}
        </div>
        <StatusBar />
        <SettingsModal />
        <CommandSearch />
        <ImagePreviewModal />
      </div>
    </ErrorBoundary>
  )
}

const styles = stylex.create({
  "element1": {
    "display": "flex",
    "height": "100%",
    "width": "100%",
    "flexDirection": "column"
  },
  "element2": {
    "position": "relative",
    "display": "flex",
    "minHeight": "calc(var(--spacing) * 0)",
    "flex": "1"
  },
  "element3": {
    "flexShrink": 0,
    "overflow": "hidden"
  },
  "element4": {
    "flex": "1"
  }
})
