import type { UseStore } from 'idb-keyval'
import type { Project } from '@/stores/project-store'

export class ProjectConflict extends Error {
  constructor() {
    super('This project changed in another tab.')
  }
}

// Missing, pre-revision and versioned records must be distinguishable. In
// particular, an old tab must never recreate a project another tab deleted.
export function revisionOf(record: { revision?: string } | undefined) {
  return record ? record.revision ?? 'legacy' : null
}

export function isBufferDirtyAfterSave(
  snapshot: Pick<Project, 'files'>,
  path: string | null,
  editor: { isDirty: boolean; source: string },
) {
  if (!path || !editor.isDirty) return false
  // A file opened and edited during this write may not be in the snapshot at all.
  const saved = snapshot.files.find(file => file.path === path && !file.isBinary)
  return editor.source !== saved?.content
}

export function commitProject(
  store: UseStore, id: string, expected: string | null,
  writes: Map<string, unknown>, removals: string[],
): Promise<void> {
  return store('readwrite', (records) => new Promise<void>((resolve, reject) => {
    const tx = records.transaction
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('Project write aborted'))
    const read = records.get(id)
    read.onsuccess = () => {
      if (revisionOf(read.result) !== expected) {
        reject(new ProjectConflict())
        tx.abort()
        return
      }
      try {
        for (const [key, value] of writes) records.put(value, key)
        for (const key of removals) records.delete(key)
      } catch (error) {
        reject(error)
        tx.abort()
      }
    }
  }))
}
