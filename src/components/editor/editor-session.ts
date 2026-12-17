import { EditorView, lineNumbers, highlightActiveLine, highlightActiveLineGutter, keymap } from '@codemirror/view'
import { EditorState, Compartment, Transaction } from '@codemirror/state'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, indentOnInput, syntaxHighlighting, defaultHighlightStyle } from '@codemirror/language'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search'
import { typst } from 'codemirror-lang-typst'
import { indentationMarkers } from '@replit/codemirror-indentation-markers'
import { useUIStore } from '@/stores/ui-store'
import { useEditorStore } from '@/stores/editor-store'
import { useProjectStore } from '@/stores/project-store'
import { useSettingsStore } from '@/stores/settings-store'
import { SAMPLE_DOCUMENT } from '@/lib/sample-document'
import { createEditorTheme } from './theme'
import { requestCompile, forceCompile, ensureCompilerReady } from '@/lib/compile-manager'
import { typstKeymap } from '@/lib/keybindings'
import { sourceHighlightField } from '@/lib/editor-highlight'
import { centeredCaretScrollTop } from '@/lib/centered-scrolling'
import { revealPosition } from '@/lib/editor-jump'
import { formatEditorDocument } from '@/lib/format-document'
import { diagnosticField, setDiagnostics } from '@/lib/editor-diagnostics'
import { useCompileStore } from '@/stores/compile-store'
import {
  applyEditorZoom,
  createWheelZoomAccumulator,
  editorZoomFromKey,
} from '@/lib/editor-zoom'

// Compartments for live reconfiguration
const historyCompartment = new Compartment()
const themeCompartment = new Compartment()
const vimCompartment = new Compartment()
const lineNumbersCompartment = new Compartment()
const lineWrappingCompartment = new Compartment()
const fontSizeCompartment = new Compartment()
const PROJECT_SYNC_DELAY_MS = 800
let vimWriteCommandRegistered = false

function fontSizeExtension(fontSize: number) {
  return EditorView.theme({
    '&': { fontSize: `${fontSize}px` },
  })
}

function centerEditorCaret(view: EditorView) {
  if (!useSettingsStore.getState().centeredScrolling) return
  const head = view.state.selection.main.head
  const block = view.lineBlockAt(head)
  const viewport = view.scrollDOM.clientHeight
  if (viewport <= 0) return
  const maxScroll = Math.max(0, view.scrollDOM.scrollHeight - viewport)
  const next = Math.min(maxScroll, centeredCaretScrollTop(block.top, block.height, viewport))
  if (Math.abs(view.scrollDOM.scrollTop - next) < 1) return
  view.scrollDOM.scrollTop = next
}

// Per-file cursor/scroll state, keyed by `${projectId}\n${path}` so equal
// paths in different projects never collide. Module-level so positions
// survive editor remounts (e.g. leaving the workspace and coming back).
interface SavedViewState {
  anchor: number
  head: number
  scrollTop: number
}
const savedViewStates = new Map<string, SavedViewState>()

function viewStateKey(projectId: string, path: string): string {
  return `${projectId}\n${path}`
}

/** Copy CodeMirror's authoritative buffer into the project before persistence. */
function saveLiveEditorBuffer(view: EditorView | null, manual = true) {
  if (!view) return
  const projectStore = useProjectStore.getState()
  const path = projectStore.currentFilePath
  if (path) {
    projectStore.updateFileContent(path, view.state.doc.toString())
  }
  void projectStore.saveCurrentProject(manual)
}

function createProjectSync() {
  let queued: {
    timer: ReturnType<typeof setTimeout>
    projectId: string
    path: string
    source: string
    // Stored content of the file when this pending run began, used to
    // re-identify the document if its path is renamed before the flush.
    baseContent: string | null
  } | null = null

  function flush() {
    const pending = queued
    if (!pending) return
    clearTimeout(pending.timer)
    queued = null

    // Target the project id captured at edit time so a later project switch
    // cannot apply this buffer to the wrong document.
    const projectStore = useProjectStore.getState()
    const project = projectStore.projects.find((p) => p.id === pending.projectId)
    if (project && !project.files.some((f) => f.path === pending.path)) {
      // The captured path vanished mid-sync — typically the file (or an
      // ancestor folder) was renamed. If the now-current file still holds
      // the content this buffer grew from, it is the same document under a
      // new path; write there instead of silently dropping the edits.
      const currentPath = projectStore.currentFilePath
      const currentFile =
        currentPath && projectStore.currentProjectId === pending.projectId
          ? project.files.find((f) => f.path === currentPath && !f.isBinary)
          : undefined
      if (
        currentFile &&
        pending.baseContent !== null &&
        currentFile.content === pending.baseContent &&
        currentFile.content !== pending.source
      ) {
        projectStore.updateProjectFileContent(pending.projectId, currentFile.path, pending.source)
      }
      return
    }

    projectStore.updateProjectFileContent(
      pending.projectId,
      pending.path,
      pending.source,
    )
  }

  function schedule(path: string, source: string, projectId: string) {
    const previous = queued
    let baseContent: string | null
    if (previous && previous.projectId === projectId && previous.path === path) {
      baseContent = previous.baseContent
    } else {
      const project = useProjectStore.getState().projects.find((p) => p.id === projectId)
      const file = project?.files.find((f) => f.path === path && !f.isBinary)
      baseContent = file ? file.content : null
    }
    if (previous) clearTimeout(previous.timer)
    queued = {
      projectId, path, source, baseContent,
      timer: setTimeout(flush, PROJECT_SYNC_DELAY_MS),
    }
  }
  return { flush, schedule }
}

function bindEditorEvents(node: HTMLDivElement, view: EditorView, flush: () => void) {
  const format = () => { void formatEditorDocument(view) }
  window.addEventListener('typsmthng:format-document', format)
  const wheel = createWheelZoomAccumulator()
  const onWheel = (event: WheelEvent) => {
    if (!event.ctrlKey && !event.metaKey) {
      wheel.reset()
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const steps = wheel.push(event.deltaY, event.deltaMode)
    if (steps !== 0) applyEditorZoom(steps)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const zoom = editorZoomFromKey(event)
    if (zoom === null) return
    event.preventDefault()
    event.stopPropagation()
    applyEditorZoom(zoom)
  }
  node.addEventListener('wheel', onWheel, { capture: true, passive: false })
  node.addEventListener('keydown', onKeyDown, true)

  const saveBeforeLeaving = () => {
    flush()
    saveLiveEditorBuffer(view, false)
  }
  const handleVisibilityChange = () => {
    if (document.visibilityState !== 'visible') {
      saveBeforeLeaving()
    }
  }
  document.addEventListener('visibilitychange', handleVisibilityChange)
  window.addEventListener('pagehide', saveBeforeLeaving)
  return () => {
    window.removeEventListener('typsmthng:format-document', format)
    node.removeEventListener('wheel', onWheel, true)
    node.removeEventListener('keydown', onKeyDown, true)
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    window.removeEventListener('pagehide', saveBeforeLeaving)
  }
}

function bindEditorSettings(view: EditorView) {
  let themeFrame: number | undefined
  let vimRevision = 0

  function configureVim(enabled: boolean) {
    const revision = ++vimRevision
    if (!enabled) {
      view.dispatch({ effects: vimCompartment.reconfigure([]) })
      return
    }
    void import('@replit/codemirror-vim').then(({ Vim, vim }) => {
      if (revision !== vimRevision) return
      if (!vimWriteCommandRegistered) {
        Vim.defineEx('write', 'w', () => saveLiveEditorBuffer(useEditorStore.getState().editorView))
        vimWriteCommandRegistered = true
      }
      view.dispatch({ effects: vimCompartment.reconfigure(vim()) })
    })
  }

  const settings = useSettingsStore.getState()
  if (settings.vimMode) configureVim(true)
  if (settings.centeredScrolling) centerEditorCaret(view)
  const stopSettings = useSettingsStore.subscribe((next, prev) => {
    const effects = []
    if (next.lineNumbers !== prev.lineNumbers) {
      effects.push(lineNumbersCompartment.reconfigure(next.lineNumbers ? lineNumbers() : []))
    }
    if (next.lineWrapping !== prev.lineWrapping) {
      effects.push(lineWrappingCompartment.reconfigure(next.lineWrapping ? EditorView.lineWrapping : []))
    }
    if (next.fontSize !== prev.fontSize) {
      effects.push(fontSizeCompartment.reconfigure(fontSizeExtension(next.fontSize)))
    }
    if (effects.length) view.dispatch({ effects })
    if (next.vimMode !== prev.vimMode) configureVim(next.vimMode)
    if (next.centeredScrolling && !prev.centeredScrolling) centerEditorCaret(view)
  })
  // Theme shortcuts can fire inside a CodeMirror update. Dispatch on the next frame.
  const stopTheme = useUIStore.subscribe((next, prev) => {
    if (next.resolvedTheme === prev.resolvedTheme) return
    if (themeFrame !== undefined) cancelAnimationFrame(themeFrame)
    themeFrame = requestAnimationFrame(() => {
      themeFrame = undefined
      view.dispatch({ effects: themeCompartment.reconfigure(createEditorTheme(next.resolvedTheme)) })
    })
  })
  return () => {
    stopSettings()
    stopTheme()
    vimRevision++
    if (themeFrame !== undefined) cancelAnimationFrame(themeFrame)
  }
}

function bindDiagnostics(view: EditorView) {
  let empty = true
  function update({ diagnostics }: ReturnType<typeof useCompileStore.getState>) {
    const path = useProjectStore.getState().currentFilePath
    const relevant = diagnostics.filter((d) => !d.path || d.path === path)
    if (!relevant.length && empty) return
    empty = !relevant.length
    view.dispatch({ effects: setDiagnostics.of(relevant) })
  }
  update(useCompileStore.getState())
  return useCompileStore.subscribe((next, prev) => {
    if (next.diagnostics !== prev.diagnostics) update(next)
  })
}

/** One CodeMirror session per mounted host. Store changes update the view
 * directly, without recreating its DOM or its history on a React render. */
export function mountEditor(host: HTMLDivElement | null) {
  if (!host) return
  const sync = createProjectSync()
  let swapping = false
  let caretFrame: number | undefined
  ensureCompilerReady()

  // Get initial content from project store
  const project = useProjectStore.getState().getCurrentProject()
  const filePath = useProjectStore.getState().currentFilePath
  const file = project?.files.find((f) => f.path === filePath)
  // An existing-but-empty file must open empty, not show the sample doc.
  const initialDoc = file ? file.content : SAMPLE_DOCUMENT
  const settings = useSettingsStore.getState()
  let displayedKey = project && filePath ? viewStateKey(project.id, filePath) : null

  const state = EditorState.create({
    doc: initialDoc,
    extensions: [
      lineNumbersCompartment.of(settings.lineNumbers ? lineNumbers() : []),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      historyCompartment.of(history()),
      bracketMatching(),
      closeBrackets(),
      indentOnInput(),
      highlightSelectionMatches(),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      lineWrappingCompartment.of(settings.lineWrapping ? EditorView.lineWrapping : []),
      fontSizeCompartment.of(fontSizeExtension(settings.fontSize)),
      typst(),
      indentationMarkers({
        hideFirstIndent: false,
        colors: {
          light: 'rgba(0, 0, 0, 0.1)',
          dark: 'rgba(255, 255, 255, 0.1)',
          activeLight: 'rgba(0, 0, 0, 0.18)',
          activeDark: 'rgba(255, 255, 255, 0.18)',
        },
        thickness: 1,
      }),
      // Vim is loaded on demand so workspace boot skips ~193KB when disabled.
      vimCompartment.of([]),
      themeCompartment.of(createEditorTheme(useUIStore.getState().resolvedTheme)),
      sourceHighlightField,
      diagnosticField,
      keymap.of([
        indentWithTab,
        ...typstKeymap,
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
      ]),
      EditorView.updateListener.of((update) => {
        if (update.selectionSet) {
          const pos = update.view.state.selection.main.head
          const line = update.view.state.doc.lineAt(pos)
          useUIStore.getState().setCursorPosition(line.number, pos - line.from + 1)
        }
        if (update.docChanged) {
          const source = update.state.doc.toString()

          // Programmatic document swaps (file navigation) should not mark dirty
          // or enqueue extra compile/sync work.
          if (swapping) {
            swapping = false
            useEditorStore.setState({ source, isDirty: false, saveStatus: 'saved' })
            return
          }

          // Update editor store
          useEditorStore.getState().setSource(source)
          // Sync back to project store
          const { currentFilePath: path, currentProjectId: projectId } = useProjectStore.getState()
          if (path && projectId) {
            sync.schedule(path, source, projectId)
          }
          requestCompile(source, path)
        }
        // Caret movement recenters. A user scroll does not move the caret,
        // so it leaves the viewport where the reader put it.
        if (
          (update.selectionSet || update.docChanged)
          && useSettingsStore.getState().centeredScrolling
        ) {
          if (caretFrame !== undefined) cancelAnimationFrame(caretFrame)
          caretFrame = requestAnimationFrame(() => {
            caretFrame = undefined
            centerEditorCaret(update.view)
          })
        }
      }),
    ],
  })

  const view = new EditorView({ state, parent: host })
  useEditorStore.getState().setEditorView(view, sync.flush)

  function rememberLocation() {
    if (!displayedKey) return
    const { anchor, head } = view.state.selection.main
    savedViewStates.set(displayedKey, { anchor, head, scrollTop: view.scrollDOM.scrollTop })
  }

  function restoreLocation(path: string | null) {
    const jump = useEditorStore.getState().editorJump
    if (jump && jump.path === path) {
      revealPosition(view, jump.line, jump.column)
      useEditorStore.getState().clearEditorJump()
      return
    }
    const saved = displayedKey && savedViewStates.get(displayedKey)
    if (!saved) return
    const length = view.state.doc.length
    view.dispatch({
      selection: { anchor: Math.min(saved.anchor, length), head: Math.min(saved.head, length) },
    })
    view.scrollDOM.scrollTop = saved.scrollTop
  }

  restoreLocation(filePath)
  const pos = view.state.selection.main.head
  const line = view.state.doc.lineAt(pos)
  useUIStore.getState().setCursorPosition(line.number, pos - line.from + 1)
  useEditorStore.setState({ source: initialDoc, isDirty: false, saveStatus: 'saved' })
  const unbindEvents = bindEditorEvents(host, view, sync.flush)
  const stopSettings = bindEditorSettings(view)
  const stopDiagnostics = bindDiagnostics(view)
  const stopNavigation = useProjectStore.subscribe((next, prev) => {
    const { currentFilePath, currentProjectId } = next
    if (currentFilePath === prev.currentFilePath && currentProjectId === prev.currentProjectId) return
    sync.flush()
    if (!currentFilePath || !currentProjectId) return
    const nextKey = viewStateKey(currentProjectId, currentFilePath)
    if (nextKey === displayedKey) return
    const file = next.getCurrentProject()?.files.find((f) => f.path === currentFilePath)
    if (!file) return
    rememberLocation()
    displayedKey = nextKey
    const currentContent = view.state.doc.toString()
    // Identical text in different files still has different undo and import context.
    useEditorStore.setState({ showSaveConfirmation: false })
    view.dispatch({ effects: historyCompartment.reconfigure([]) })
    view.dispatch({ effects: historyCompartment.reconfigure(history()) })
    useCompileStore.getState().clearPreview()
    if (currentContent !== file.content) {
      // Replace entire document content without polluting undo history.
      swapping = true
      view.dispatch({
        changes: {
          from: 0,
          to: view.state.doc.length,
          insert: file.content,
        },
        annotations: [Transaction.addToHistory.of(false)],
      })
    } else {
      useEditorStore.setState({ source: file.content, isDirty: false, saveStatus: 'saved' })
    }
    void forceCompile(file.content, currentFilePath)

    restoreLocation(currentFilePath)
  })
  void forceCompile(initialDoc, filePath)

  return () => {
    stopNavigation()
    stopDiagnostics()
    stopSettings()
    unbindEvents()
    if (caretFrame !== undefined) cancelAnimationFrame(caretFrame)
    sync.flush()
    rememberLocation()
    view.destroy()
    if (useEditorStore.getState().editorView === view) useEditorStore.getState().setEditorView(null)
  }
}
