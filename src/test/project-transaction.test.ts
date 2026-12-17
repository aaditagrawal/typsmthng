import { createStore, get, set } from 'idb-keyval'
import { describe, expect, it } from 'vitest'
import { commitProject, ProjectConflict } from '@/lib/project-transaction'

describe('project transactions across tabs', () => {
  it('allows one simultaneous writer and keeps its manifest and assets together', async () => {
    const store = createStore(crypto.randomUUID(), 'projects')
    await set('doc', { revision: 'start' }, store)
    const save = (revision: string) => commitProject(store, 'doc', 'start', new Map<string, unknown>([
      ['bin:doc:/image.png', revision], ['doc', { revision }],
    ]), [])
    const results = await Promise.allSettled([save('one'), save('two')])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((r) => r.status === 'rejected')
    expect(rejected?.reason).toBeInstanceOf(ProjectConflict)
    const doc = await get('doc', store)
    expect(await get('bin:doc:/image.png', store)).toBe(doc.revision)
  })

  it('blocks stale deletes, stale resurrection and partial writes', async () => {
    const store = createStore(crypto.randomUUID(), 'projects')
    await set('doc', { revision: 'current' }, store)
    await expect(commitProject(store, 'doc', 'old', new Map(), ['doc'])).rejects.toThrow(ProjectConflict)
    await expect(commitProject(store, 'doc', 'current', new Map<string, unknown>([
      ['first', 'partial'], ['bad', () => {}],
    ]), [])).rejects.toThrow()
    expect(await get('first', store)).toBeUndefined()
    await commitProject(store, 'doc', 'current', new Map(), ['doc'])
    await expect(commitProject(store, 'doc', 'current', new Map([['doc', {}]]), [])).rejects.toThrow(ProjectConflict)
    expect(await get('doc', store)).toBeUndefined()
  })
})
