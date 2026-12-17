import { create } from 'zustand'
// Type-only: erased at compile time, does not pull CodeMirror into the home graph.
import type { EditorView } from '@codemirror/view'

export type SaveStatus = 'saved' | 'saving' | 'unsaved'

export interface EditorJump {
  path: string
  line: number
  column: number
}

interface EditorState {
  source: string
  isDirty: boolean
  saveStatus: SaveStatus
  showSaveConfirmation: boolean
  flushPendingSync: (() => void) | null
  editorView: EditorView | null
  lastUserEditAt: number
  editorJump: EditorJump | null
  setSource: (source: string) => void
  setDirty: (dirty: boolean) => void
  setEditorView: (view: EditorView | null, flushPendingSync?: () => void) => void
  requestEditorJump: (jump: EditorJump) => void
  clearEditorJump: () => void
}

export const useEditorStore = create<EditorState>((set) => ({
  source: '',
  showSaveConfirmation: false,
  isDirty: false,
  saveStatus: 'saved',
  flushPendingSync: null,
  editorView: null,
  lastUserEditAt: 0,
  editorJump: null,

  setSource: (source) => {
    set({ source, showSaveConfirmation: false, isDirty: true, saveStatus: 'unsaved', lastUserEditAt: Date.now() })
  },

  setDirty: (isDirty) => set({
    isDirty,
    saveStatus: isDirty ? 'unsaved' : 'saved',
  }),
  setEditorView: (editorView, flushPendingSync) => set({
    editorView, flushPendingSync: flushPendingSync ?? null, showSaveConfirmation: false,
  }),
  requestEditorJump: (editorJump) => set({ editorJump }),
  clearEditorJump: () => set({ editorJump: null }),
}))
