import { Profiler } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/stores/ui-store'
import { FileTree } from '@/components/sidebar/file-tree'
import { useProjectStore, type Project } from '@/stores/project-store'

function makeProject(): Project {
  return {
    id: 'p1',
    name: 'Test Project',
    files: [
      { path: '/main.typ', content: 'hello', isBinary: false, lastModified: 1 },
    ],
    mainFile: '/main.typ',
    createdAt: 1,
    updatedAt: 1,
  }
}

describe('FileTree', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(window, 'alert').mockImplementation(() => {})
    useProjectStore.setState({
      projects: [makeProject()],
      currentProjectId: 'p1',
      currentFilePath: '/main.typ',
      hasSelectedProject: true,
    })
  })

  it('skips text-only updates but refreshes rows when a path changes', () => {
    const onRender = vi.fn()
    render(<Profiler id="file-tree" onRender={onRender}><FileTree /></Profiler>)
    onRender.mockClear()
    const project = makeProject()
    project.files[0].content = 'revised'
    act(() => useProjectStore.setState({ projects: [project] }))
    expect(onRender).not.toHaveBeenCalled()
    act(() => useProjectStore.setState({
      projects: [{ ...project, files: [{ ...project.files[0], path: '/changed.typ' }] }],
    }))
    expect(screen.getByRole('button', { name: 'changed.typ' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'main.typ' })).not.toBeInTheDocument()
  })

  it('labels the search input for assistive tech', () => {
    render(<FileTree />)
    expect(screen.getByLabelText('Filter filenames')).toBeInTheDocument()
  })

  it('offers a pointer-accessible project search separate from filtering filenames', () => {
    render(<FileTree />)
    fireEvent.click(screen.getByRole('button', { name: 'Search project and commands' }))
    expect(useUIStore.getState().commandSearchOpen).toBe(true)
    useUIStore.getState().setCommandSearchOpen(false)
  })

  it('keeps the original and gives a repeated upload a distinct path', async () => {
    const { container } = render(<FileTree />)
    const upload = container.querySelector('input[type=file]')!
    const file = new File(['= Imported'], 'main.typ', { type: 'text/plain' })
    fireEvent.change(upload, { target: { files: [file] } })
    await waitFor(() => expect(useProjectStore.getState().currentFilePath).toBe('/main copy.typ'))
    expect(useProjectStore.getState().getCurrentProject()?.files.map((entry) => entry.content))
      .toEqual(['hello', '= Imported'])
  })

  it('rejects invalid names in the inline new-file input and cancels on blur', () => {
    const createFile = vi.fn().mockResolvedValue(undefined)
    useProjectStore.setState({ createFile })
    render(<FileTree />)

    fireEvent.click(screen.getByTitle('New file or folder'))
    fireEvent.click(screen.getByText('NEW FILE'))

    const input = screen.getByPlaceholderText('file name')
    fireEvent.change(input, { target: { value: 'a/b.typ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(window.alert).toHaveBeenCalledWith('Name cannot contain /, \\, or null characters.')
    expect(createFile).not.toHaveBeenCalled()

    // Blur with an invalid name cancels instead of submitting.
    fireEvent.blur(input)
    expect(createFile).not.toHaveBeenCalled()
    expect(screen.queryByPlaceholderText('file name')).not.toBeInTheDocument()
  })

  it('creates a file from the inline input when the name is valid', async () => {
    const createFile = vi.fn().mockResolvedValue(undefined)
    useProjectStore.setState({ createFile })
    render(<FileTree />)

    fireEvent.click(screen.getByTitle('New file or folder'))
    fireEvent.click(screen.getByText('NEW FILE'))

    const input = screen.getByPlaceholderText('file name')
    fireEvent.change(input, { target: { value: 'notes.typ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(createFile).toHaveBeenCalledWith('/notes.typ'))
  })

  it('submits a new item only once for Enter followed by blur and permits retry', async () => {
    let rejectCreate!: (error: Error) => void
    const createFile = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectCreate = reject }))
      .mockResolvedValueOnce(undefined)
    useProjectStore.setState({ createFile })
    render(<FileTree />)
    fireEvent.click(screen.getByTitle('New file or folder'))
    fireEvent.click(screen.getByText('NEW FILE'))
    const input = screen.getByPlaceholderText('file name')
    fireEvent.change(input, { target: { value: 'notes.typ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.blur(input)
    expect(createFile).toHaveBeenCalledTimes(1)
    await act(async () => rejectCreate(new Error('create failed')))
    expect(window.alert).toHaveBeenCalledWith('create failed')
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(screen.queryByPlaceholderText('file name')).not.toBeInTheDocument())
    expect(createFile).toHaveBeenCalledTimes(2)
  })

  it.each(['file', 'folder'] as const)('keeps %s rename active when its context menu closes and deduplicates Enter/blur', async (kind) => {
    let resolveRename!: () => void
    const rename = vi.fn(() => new Promise<void>((resolve) => { resolveRename = resolve }))
    const project = makeProject()
    if (kind === 'folder') project.files.push({ path: '/chapters/.folder', content: '', isBinary: false, lastModified: 1 })
    useProjectStore.setState({ projects: [project], ...(kind === 'file' ? { renameFile: rename } : { renameFolder: rename }) })
    render(<FileTree />)
    const original = kind === 'file' ? 'main.typ' : 'chapters'
    fireEvent.contextMenu(screen.getByText(original))
    fireEvent.click(screen.getByText('RENAME'))
    const input = screen.getByDisplayValue(original)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    fireEvent.change(input, { target: { value: 'renamed' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.blur(input)
    expect(rename).toHaveBeenCalledTimes(1)
    await act(async () => resolveRename())
    expect(screen.queryByDisplayValue('renamed')).not.toBeInTheDocument()
    fireEvent.contextMenu(screen.getByText(original))
    expect(screen.getByText('RENAME')).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })
})
