import { useProjectStore } from '@/stores/project-store'
import { useSettingsStore } from '@/stores/settings-store'
import { useUIStore } from '@/stores/ui-store'
import { useEditorStore } from '@/stores/editor-store'
import { applyEditorZoom, editorZoomFromKey } from '@/lib/editor-zoom'
import { isFormatShortcut, isSettingsShortcut, isSidebarShortcut } from '@/lib/workspace-shortcuts'

/** Bootstrap once per application, outside the React tree and its remounts. */
export function startApplication() {
  void useProjectStore.getState().loadProjects()
  useSettingsStore.getState().loadSettings()
  window.addEventListener('keydown', handleKeyDown)
  return () => window.removeEventListener('keydown', handleKeyDown)
}

function handleKeyDown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key === 's' && !e.defaultPrevented && useProjectStore.getState().hasSelectedProject) {
    e.preventDefault()
    const projectStore = useProjectStore.getState()
    const currentPath = projectStore.currentFilePath
    // Single save path (keymap no longer also handles Mod-s). Keep this
    // synchronous — a dynamic import here can lose saves on quick tab close.
    if (currentPath && useEditorStore.getState().editorView) {
      projectStore.updateFileContent(currentPath, useEditorStore.getState().source)
    }
    void projectStore.saveCurrentProject(true)
  }
  if ((e.metaKey || e.ctrlKey) && e.key === 'j') {
    // The editor keymap binds Mod-j too and marks the event consumed;
    // this fallback only fires when focus is outside CodeMirror. The
    // cycle logic is inlined (not imported from keybindings.ts) so the
    // eager App chunk stays free of CodeMirror/compiler modules.
    if (e.defaultPrevented) return
    e.preventDefault()
    const { theme, setTheme } = useSettingsStore.getState()
    const next = theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system'
    setTheme(next)
  }
  if (!e.defaultPrevented && useProjectStore.getState().hasSelectedProject) {
    const zoom = editorZoomFromKey(e)
    if (zoom !== null) {
      // The editor captures these keys while it is focused.
      e.preventDefault()
      applyEditorZoom(zoom)
    }
  }
  if (isSettingsShortcut(e) && useProjectStore.getState().hasSelectedProject) {
    e.preventDefault()
    useSettingsStore.getState().setSettingsOpen(true)
  }
  if (
    isFormatShortcut(e)
    && !e.defaultPrevented
    && useProjectStore.getState().hasSelectedProject
  ) {
    // The editor keymap handles this while CodeMirror is focused. The
    // event reaches the mounted editor without pulling the formatter
    // into the home bundle.
    e.preventDefault()
    window.dispatchEvent(new Event('typsmthng:format-document'))
  }
  if (isSidebarShortcut(e) && useProjectStore.getState().hasSelectedProject) {
    // Vim does not bind Ctrl+\ in this editor, matching the desktop app,
    // so the window handler toggles the file tree in every mode.
    e.preventDefault()
    const { sidebarOpen, setSidebarOpen } = useProjectStore.getState()
    setSidebarOpen(!sidebarOpen)
  }
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
    // CommandSearch only mounts in the workspace; toggling on home
    // would leak an open palette into the next project selection.
    if (!useProjectStore.getState().hasSelectedProject) return
    e.preventDefault()
    const { commandSearchOpen, setCommandSearchOpen } = useUIStore.getState()
    const nextOpen = !commandSearchOpen
    if (nextOpen) useSettingsStore.getState().setSettingsOpen(false)
    setCommandSearchOpen(nextOpen)
  }
}
