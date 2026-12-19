import { isBufferDirtyAfterSave } from '../src/lib/project-transaction.ts'

// A dirty, synced main buffer. One save can overlap a file switch and typing.
let phase = 'ready'
let snapshot = ''
let path = '/main.typ'
let source = 'draft'
let dirty = true
let editedDuringSave = false

export function startSave() {
  if (phase !== 'ready') return
  snapshot = source
  phase = 'saving'
}

export function createAndOpenFile() {
  if (phase !== 'saving' || path !== '/main.typ') return
  path = '/new.typ'
  source = ''
  dirty = false
  editedDuringSave = false
}

export function type(text: 'draft' | 'changed') {
  if (phase !== 'saving' || source === text) return
  source = text
  dirty = true
  editedDuringSave = true
}

export function finishSave(success: boolean) {
  if (phase !== 'saving') return
  const files = [{ path: '/main.typ', content: snapshot, isBinary: false, lastModified: 1 }]
  dirty = !success || isBufferDirtyAfterSave({ files }, path, { source, isDirty: dirty })
  phase = success ? 'saved' : 'failed'
}

export function acknowledgesOnlySavedText() {
  if (phase === 'failed') return dirty
  if (phase !== 'saved') return true
  if (path === '/main.typ') return dirty === (source !== snapshot)
  return !editedDuringSave || dirty
}
