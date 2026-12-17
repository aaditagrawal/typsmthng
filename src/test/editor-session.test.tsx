import { StrictMode } from 'react'
import { act, render } from '@testing-library/react'
import { undo } from '@codemirror/commands'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TypstEditor } from '@/components/editor/typst-editor'
import { useEditorStore } from '@/stores/editor-store'
import { useProjectStore, resetProjectPersistStateForTests } from '@/stores/project-store'
import { useSettingsStore } from '@/stores/settings-store'
import { forceCompile } from '@/lib/compile-manager'

vi.mock('@/lib/compile-manager', () => ({
  ensureCompilerReady: vi.fn(),
  requestCompile: vi.fn(),
  forceCompile: vi.fn(),
}))

describe('editor sessions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetProjectPersistStateForTests()
    useProjectStore.setState({
      currentProjectId: 'session',
      currentFilePath: '/one.typ',
      projects: [{
        id: 'session', name: 'Session', mainFile: '/one.typ', createdAt: 1, updatedAt: 1,
        files: ['one', 'two'].map((name) => ({
          path: '/' + name + '.typ', content: name, isBinary: false, lastModified: 1,
        })),
      }],
    })
  })

  it('keeps one editor through settings updates and flushes edits to the departing file', () => {
    const mounted = render(<StrictMode><TypstEditor /></StrictMode>)
    const view = useEditorStore.getState().editorView!
    expect(mounted.container.querySelectorAll('.cm-editor')).toHaveLength(1)
    act(() => {
      view.dispatch({ changes: { from: 3, insert: '!' } })
      useSettingsStore.setState({ lineNumbers: false, fontSize: 18 })
    })
    expect(useEditorStore.getState().editorView).toBe(view)
    expect(view.state.doc.toString()).toBe('one!')
    vi.mocked(forceCompile).mockClear()
    act(() => useProjectStore.getState().selectFile('/two.typ'))
    expect(forceCompile).toHaveBeenCalledExactlyOnceWith('two', '/two.typ')
    expect(useProjectStore.getState().getCurrentProject()?.files[0].content).toBe('one!')
    expect(view.state.doc.toString()).toBe('two')
    expect(undo(view)).toBe(false)
    act(() => view.dispatch({ changes: { from: 3, insert: '?' } }))
    mounted.unmount()
    expect(useProjectStore.getState().getCurrentProject()?.files[1].content).toBe('two?')
    expect(useEditorStore.getState().editorView).toBeNull()
    expect(useEditorStore.getState().flushPendingSync).toBeNull()
    useProjectStore.getState().selectFile('/one.typ')
    expect(forceCompile).toHaveBeenCalledTimes(1)
    resetProjectPersistStateForTests()
  })
})
