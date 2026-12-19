import { revisionOf } from '../src/lib/project-transaction.ts'

// Two tabs read the same existing manifest, then each attempts one transaction.
let initial = ''
let a = 'pending'
let b = 'pending'
let current = ''

export function load(version: 'legacy' | 'v1') {
  if (initial !== '') return
  initial = version
  current = version
}

function revision(value: string) {
  return revisionOf(value === 'deleted' ? undefined : value === 'legacy' ? {} : { revision: value })
}

// IndexedDB serializes readwrite transactions. Model the read, guard and
// commit as one step. Aborts leave the manifest untouched.
export function commit(tab: 'a' | 'b', operation: 'save' | 'delete' | 'abort') {
  if (initial === '') return
  if ((tab === 'a' ? a : b) !== 'pending') return
  const accepted = revision(current) === revision(initial) && operation !== 'abort'
  if (accepted) current = operation === 'delete' ? 'deleted' : tab
  const result = accepted ? 'accepted' : 'rejected'
  if (tab === 'a') a = result
  else b = result
}

export function noStaleCommit() {
  return !(a === 'accepted' && b === 'accepted')
}
