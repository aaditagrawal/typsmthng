import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { AiInlinePanel } from '@/components/editor/ai-inline-panel'
import { AiSettingsSection } from '@/components/settings/ai-settings-section'
import { triggerAiInline } from '@/lib/ai/inline-trigger'
import { streamCompletion, testConnection } from '@/lib/ai/provider'
import { useProjectStore } from '@/stores/project-store'
import { useAiStore } from '@/stores/ai-store'
import { useCompileStore } from '@/stores/compile-store'

vi.mock('@/lib/ai/provider', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/ai/provider')>(),
  streamCompletion: vi.fn(),
  testConnection: vi.fn(),
}))

const stream = vi.mocked(streamCompletion)
const probe = vi.mocked(testConnection)
const content = 'private text needle needle more secrets'
const start = content.indexOf('needle')
let view: EditorView

beforeEach(() => {
  useAiStore.setState({
    ...useAiStore.getInitialState(), enabled: true, loaded: true,
    baseUrl: 'http://localhost:11434/v1', model: 'local',
  })
  useProjectStore.setState({
    currentProjectId: 'demo', currentFilePath: '/note.typ',
    projects: [{
      id: 'demo', name: 'Example', mainFile: '/note.typ', createdAt: 1, updatedAt: 1,
      files: ['/note.typ', '/sensitive.typ', '/.typsmthng/internal'].map((path) => ({
        path, content, isBinary: false, lastModified: 1,
      })),
    }],
  })
  useCompileStore.setState({
    diagnostics: ['/note.typ', '/sensitive.typ'].map((path) => ({
      path, severity: 'error', range: '1:1', message: 'diagnostic from ' + path,
    })),
  })
  view = new EditorView({
    state: EditorState.create({ doc: content, selection: { anchor: start, head: start + 6 } }),
    parent: document.body,
  })
  vi.spyOn(view, 'coordsAtPos').mockReturnValue({ left: 900, right: 900, top: 600, bottom: 610 })
  stream.mockReset().mockResolvedValue('new')
  probe.mockReset()
})

afterEach(() => {
  cleanup()
  view.destroy()
  vi.restoreAllMocks()
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function open() {
  act(() => { expect(triggerAiInline(view)).toBe(true) })
  const input = screen.getByRole('textbox', { name: 'AI edit instruction' })
  expect(input).toHaveFocus()
  fireEvent.change(input, { target: { value: 'Change this' } })
  return input
}

function generate() {
  const button = screen.getByRole('button', { name: /Generate/ })
  button.focus()
  fireEvent.click(button)
}

function acceptButton() {
  return screen.findByRole('button', { name: /Accept/ })
}

describe('AI inline edits', () => {
  it('shares only the selection by default, requires per-edit consent, and shows the destination', async () => {
    render(<StrictMode><AiInlinePanel /></StrictMode>)
    const input = open()
    expect(screen.getByText('http://localhost:11434')).toBeInTheDocument()
    fireEvent.keyDown(input, { key: 'Enter' })
    await acceptButton()
    const first = stream.mock.calls[0][0].userPrompt
    expect(first).toContain('needle')
    expect(first).toContain('Change this')
    expect(first).not.toMatch(/private text|more secrets|note\.typ|sensitive\.typ|diagnostic/)
    fireEvent.click(screen.getByRole('button', { name: /Reject/ }))
    open()
    fireEvent.click(screen.getByRole('checkbox'))
    generate()
    await acceptButton()
    const shared = stream.mock.calls[1][0].userPrompt
    expect(shared).toContain('private text')
    expect(shared).toContain('more secrets')
    expect(shared).toContain('/sensitive.typ')
    expect(shared).toContain('diagnostic from /note.typ')
    expect(shared).not.toContain('diagnostic from /sensitive.typ')
    expect(shared).not.toContain('/.typsmthng/')
    fireEvent.click(screen.getByRole('button', { name: /Reject/ }))
    open()
    expect(screen.getByRole('checkbox')).not.toBeChecked()
  })

  it('blocks submission if an unrelated character changed before Generate', () => {
    render(<AiInlinePanel />)
    open()
    view.dispatch({ changes: { from: 0, to: 1, insert: 'P' } })
    generate()
    expect(stream).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('document changed')
  })

  it.each(['replacement', 'insertion'])('refuses a stale %s after a same-length edit elsewhere', async (kind) => {
    if (kind === 'insertion') view.dispatch({ selection: { anchor: start } })
    render(<AiInlinePanel />)
    open()
    generate()
    const accept = await acceptButton()
    view.dispatch({ changes: { from: 0, to: 1, insert: 'P' } })
    fireEvent.click(accept)
    expect(screen.getByRole('alert')).toHaveTextContent('left untouched')
    expect(view.state.doc.toString()).toBe('P' + content.slice(1))
  })

  it('retains focus during generation and ignores a cancelled response after retry', async () => {
    const late = deferred<string>()
    stream.mockReturnValueOnce(late.promise)
    render(<AiInlinePanel />)
    const input = open()
    generate()
    expect(input).toHaveFocus()
    expect(input).toHaveAttribute('readonly')
    const request = stream.mock.calls[0][0]
    act(() => request.onDelta('partial'))
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(request.signal.aborted).toBe(true)
    expect(input).toHaveFocus()
    expect(input).not.toHaveAttribute('readonly')
    expect(screen.queryByText('partial')).toBeNull()
    generate()
    await acceptButton()
    await act(async () => { request.onDelta('stale'); late.resolve('obsolete') })
    expect(input).toHaveFocus()
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true })
    expect(view.state.doc.toString()).toBe(content.replace('needle', 'new'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('leaves Enter on the dialog buttons to native activation without submitting again', async () => {
    render(<AiInlinePanel />)
    open()
    expect(fireEvent.keyDown(screen.getByRole('button', { name: /Cancel/ }), { key: 'Enter' })).toBe(true)
    expect(stream).not.toHaveBeenCalled()
    generate()
    const accept = await acceptButton()
    const reject = screen.getByRole('button', { name: /Reject/ })
    for (const button of [accept, reject]) {
      button.focus()
      expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true)
    }
    fireEvent.click(reject)
    expect(stream).toHaveBeenCalledTimes(1)
    expect(view.state.doc.toString()).toBe(content)
  })

  it('closes a pending edit on disabling AI and refuses to reopen', () => {
    render(<AiInlinePanel />)
    open()
    act(() => useAiStore.setState({ enabled: false }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(triggerAiInline(view)).toBe(false)
    expect(stream).not.toHaveBeenCalled()
  })

  it.each(['disable', 'change provider', 'change file', 'unmount'])('aborts on %s and discards late data', async (action) => {
    const pending = deferred<string>()
    stream.mockReturnValueOnce(pending.promise)
    const { unmount } = render(<AiInlinePanel />)
    open()
    generate()
    act(() => {
      if (action === 'disable') useAiStore.setState({ enabled: false })
      if (action === 'change provider') useAiStore.setState({ baseUrl: 'http://localhost:9000' })
      if (action === 'change file') useProjectStore.setState({ currentFilePath: '/sensitive.typ' })
      if (action === 'unmount') unmount()
    })
    expect(stream.mock.calls[0][0].signal.aborted).toBe(true)
    await act(async () => pending.resolve('ignored'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(view.state.doc.toString()).toBe(content)
  })

  it('gives a configuration error without contacting an unconfigured server', () => {
    useAiStore.setState({ baseUrl: '' })
    render(<AiInlinePanel />)
    open()
    generate()
    expect(screen.getByRole('alert')).toHaveTextContent('Configure')
    expect(stream).not.toHaveBeenCalled()
  })
})

describe('AI settings', () => {
  it('aborts a stale connection test on configuration changes and unmount', async () => {
    const stale = deferred<{ ok: boolean; message: string }>()
    probe.mockReturnValueOnce(stale.promise).mockReturnValueOnce(new Promise(() => {}))
    const { unmount } = render(<AiSettingsSection />)
    expect(screen.getByRole('switch', { name: 'AI Editing' })).toBeChecked()
    fireEvent.click(screen.getByText('Test connection'))
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'another' } })
    expect(probe.mock.calls[0][1]?.aborted).toBe(true)
    await act(async () => stale.resolve({ ok: true, message: 'old result' }))
    expect(screen.queryByText('old result')).toBeNull()
    fireEvent.click(screen.getByText('Test connection'))
    unmount()
    expect(probe.mock.calls[1][1]?.aborted).toBe(true)
  })
})
