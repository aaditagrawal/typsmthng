import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { EditorView } from '@codemirror/view'
import type { Text } from '@codemirror/state'
import { useProjectStore } from '@/stores/project-store'
import { useCompileStore } from '@/stores/compile-store'
import { getAiConfig, useAiStore } from '@/stores/ai-store'
import { getProjectFileIndex } from '@/lib/file-index'
import { registerAiInlineTrigger, unregisterAiInlineTrigger } from '@/lib/ai/inline-trigger'
import { streamCompletion, providerUrl } from '@/lib/ai/provider'
import { buildSystemPrompt, buildEditPrompt, stripCodeFences, CONTEXT_WINDOW_CHARS } from '@/lib/ai/prompts'
import '../ai-editing.css'

interface Anchor {
  view: EditorView
  /** CodeMirror Text is immutable. Even a same-length edit invalidates these offsets. */
  doc: Text
  from: number
  to: number
  projectId: string | null
  path: string | null
  x: number
  y: number
}

function current(anchor: Anchor) {
  const { currentProjectId, currentFilePath } = useProjectStore.getState()
  return anchor.projectId === currentProjectId && anchor.path === currentFilePath
    && anchor.view.state.doc === anchor.doc && !anchor.view.state.readOnly
}

function placePanel(panel: HTMLDivElement, anchor: Anchor) {
  const viewport = window.visualViewport
  const width = viewport?.width ?? window.innerWidth
  const height = viewport?.height ?? window.innerHeight
  const left = viewport?.offsetLeft ?? 0
  const top = viewport?.offsetTop ?? 0
  const margin = 8
  panel.style.maxWidth = Math.max(0, width - 2 * margin) + 'px'
  panel.style.maxHeight = Math.max(0, height - 2 * margin) + 'px'
  const rect = panel.getBoundingClientRect()
  panel.style.left = Math.max(left + margin, Math.min(anchor.x, left + width - margin - rect.width)) + 'px'
  panel.style.top = Math.max(top + margin, Math.min(anchor.y, top + height - margin - rect.height)) + 'px'
}

export function AiInlinePanel() {
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  const [instruction, setInstruction] = useState('')
  const [includeContext, setIncludeContext] = useState(false)
  const [status, setStatus] = useState<'input' | 'streaming' | 'done' | 'error'>('input')
  const [output, setOutput] = useState('')
  const [error, setError] = useState('')
  const panelRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const requestRef = useRef<AbortController | null>(null)
  const baseUrl = useAiStore((s) => s.baseUrl)

  const reset = useCallback(() => {
    const request = requestRef.current
    requestRef.current = null
    request?.abort()
    setStatus('input')
    setOutput('')
    setError('')
  }, [])

  const close = useCallback(() => {
    reset()
    setAnchor(null)
    setInstruction('')
    setIncludeContext(false)
  }, [reset])

  useEffect(() => {
    const open = (view: EditorView) => {
      if (!useAiStore.getState().enabled || view.state.readOnly) return false
      if (requestRef.current) {
        inputRef.current?.focus()
        return true
      }
      close()
      const { from, to, head } = view.state.selection.main
      const { currentProjectId, currentFilePath } = useProjectStore.getState()
      const coords = view.coordsAtPos(head)
      const fallback = view.dom.getBoundingClientRect()
      setAnchor({
        view, doc: view.state.doc, from, to, projectId: currentProjectId, path: currentFilePath,
        x: coords?.left ?? fallback.left + 24,
        y: coords ? coords.bottom + 8 : fallback.top + 48,
      })
      return true
    }
    registerAiInlineTrigger(open)
    // A provider or file switch must never redirect an already open edit.
    const stopSettings = useAiStore.subscribe(close)
    const stopProject = useProjectStore.subscribe((next, previous) => {
      if (next.currentFilePath !== previous.currentFilePath || next.currentProjectId !== previous.currentProjectId) close()
    })
    return () => {
      unregisterAiInlineTrigger(open)
      stopSettings()
      stopProject()
      requestRef.current?.abort()
      requestRef.current = null
    }
  }, [close])

  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel || !anchor) return
    inputRef.current?.focus({ preventScroll: true })
    const reposition = () => placePanel(panel, anchor)
    reposition()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reposition)
    observer?.observe(panel)
    const viewport = window.visualViewport
    window.addEventListener('resize', reposition)
    viewport?.addEventListener('resize', reposition)
    viewport?.addEventListener('scroll', reposition)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', reposition)
      viewport?.removeEventListener('resize', reposition)
      viewport?.removeEventListener('scroll', reposition)
    }
  }, [anchor])

  useEffect(() => {
    const preview = previewRef.current
    if (preview) preview.scrollTop = preview.scrollHeight
  }, [output])

  if (!anchor) return null
  const { view, doc, from, to, path } = anchor
  const busy = status === 'streaming'
  const done = status === 'done'
  const insertion = from === to
  const destination = providerUrl(baseUrl)?.origin
  const submit = async () => {
    if (!useAiStore.getState().enabled) return close()
    if (!instruction.trim() || requestRef.current) return
    const config = getAiConfig()
    if (!destination || !config.model) {
      setError('Configure a valid AI base URL and model in Settings first.')
      setStatus('error')
      return
    }
    if (!current(anchor)) {
      setStatus('error')
      setError('The document changed. Reopen AI editing before sending a request.')
      return
    }

    const userPrompt = buildEditPrompt({
      instruction: instruction.trim(),
      selection: doc.sliceString(from, to),
      filePath: includeContext ? path : null,
      before: includeContext ? doc.sliceString(Math.max(0, from - CONTEXT_WINDOW_CHARS - 1), from) : '',
      after: includeContext ? doc.sliceString(to, Math.min(doc.length, to + CONTEXT_WINDOW_CHARS + 1)) : '',
      filePaths: includeContext
        ? getProjectFileIndex(useProjectStore.getState().getCurrentProject()).searchablePathEntries.map((f) => f.path)
        : [],
      diagnostics: includeContext
        ? useCompileStore.getState().diagnostics.filter((d) => !d.path || d.path === path)
        : [],
    })
    const request = new AbortController()
    requestRef.current = request
    setStatus('streaming')
    setError('')
    setOutput('')
    inputRef.current?.focus({ preventScroll: true })
    try {
      const full = await streamCompletion({
        config, userPrompt, system: buildSystemPrompt(), signal: request.signal,
        onDelta: (text) => {
          if (requestRef.current === request) setOutput((prev) => prev + text)
        },
      })
      if (requestRef.current !== request) return
      const result = stripCodeFences(full).replace(/\r\n?/g, '\n')
      if (!result) throw new Error('The model returned an empty result.')
      setOutput(result)
      setStatus('done')
    } catch (err) {
      if (requestRef.current !== request) return
      setStatus('error')
      setOutput('')
      setError(err instanceof Error ? err.message : 'Request failed.')
    } finally {
      if (requestRef.current === request) requestRef.current = null
    }
  }

  const dismiss = () => {
    if (requestRef.current) {
      reset()
      inputRef.current?.focus()
    } else {
      close()
      view.focus()
    }
  }

  const accept = () => {
    if (!done || !output || requestRef.current || !useAiStore.getState().enabled) return
    if (!current(anchor)) {
      setStatus('error')
      setOutput('')
      setError('The document changed while editing. Your text was left untouched.')
      return
    }
    view.dispatch({
      changes: { from, to, insert: output },
      selection: { anchor: from + output.length },
      scrollIntoView: true,
    })
    dismiss()
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      dismiss()
    } else if (event.key === 'Enter' && event.target === inputRef.current) {
      event.preventDefault()
      if (done && (event.metaKey || event.ctrlKey)) accept()
      else if (!busy && !done) void submit()
    }
  }

  return createPortal(
    <div role="dialog" aria-label="AI edit" ref={panelRef} className="ai-panel" onKeyDown={handleKeyDown}>
      <div className="ai-heading">
        <span>{insertion ? 'Insert at cursor' : 'Replace selection'}</span>
        <span role="status">{busy ? 'Generating…' : done ? 'Review suggestion' : 'AI edit'}</span>
      </div>
      <input
        ref={inputRef}
        type="text"
        value={instruction}
        onChange={(e) => {
          if (busy) return
          reset()
          setInstruction(e.target.value)
        }}
        aria-label="AI edit instruction"
        aria-describedby="ai-sharing"
        placeholder={insertion ? 'Continue this section…' : 'Describe the change…'}
        readOnly={busy}
        className="ai-input"
      />
      <div id="ai-sharing" className="ai-caption">
        {destination
          ? <>Sends your instruction{!insertion && ' and selected text'} to <strong>{destination}</strong>.</>
          : 'Set a trusted provider URL in Settings.'}
      </div>
      <label className="ai-check">
        <input type="checkbox" checked={includeContext} disabled={busy || done}
          onChange={(e) => setIncludeContext(e.target.checked)} />
        Share nearby text (6,000 characters each side), the current path, up to 50 file paths and 10 diagnostics
      </label>
      {output && <div ref={previewRef} className="ai-preview">{output}</div>}
      {error && <div role="alert" className="ai-error">{error}</div>}
      <div className="ai-actions">
        <button type="button" onClick={dismiss} className="ai-btn">
          {busy ? 'Stop' : done ? 'Reject' : 'Cancel'} · Esc
        </button>
        {done ? (
          <button type="button" onClick={accept} className="ai-btn ai-primary">
            Accept · {navigator.platform.includes('Mac') ? '⌘' : 'Ctrl+'}↵
          </button>
        ) : (
          <button type="button" onClick={() => void submit()} disabled={busy || !instruction.trim()}
            className="ai-btn ai-primary">
            {status === 'error' ? 'Retry' : 'Generate'} · ↵
          </button>
        )}
      </div>
    </div>,
    document.body,
  )
}
