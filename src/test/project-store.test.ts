import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { SAMPLE_DOCUMENT } from '@/lib/sample-document'

type IdbSetCall = {
  key: string
  val: unknown
  resolve: () => void
  reject: (err: unknown) => void
}

// Mock idb-keyval before importing project store
vi.mock('idb-keyval', () => {
  const store = new Map<string, unknown>()
  const delayedKeys = new Set<string>()
  const failedKeyPrefixes = new Map<string, unknown>()
  const pendingSets: IdbSetCall[] = []

  return {
    createStore: () => 'mock-store',
    get: vi.fn(async (key: string) => store.get(key)),
    entries: vi.fn(async () => Array.from(store.entries())),
    set: vi.fn(async (key: string, val: unknown) => {
      for (const [prefix, error] of failedKeyPrefixes) {
        if (key.startsWith(prefix)) throw error
      }
      if (!delayedKeys.has(key)) {
        store.set(key, val)
        return
      }
      await new Promise<void>((resolve, reject) => {
        pendingSets.push({
          key,
          val,
          resolve: () => {
            store.set(key, val)
            resolve()
          },
          reject,
        })
      })
    }),
    del: vi.fn(async (key: string) => { store.delete(key) }),
    keys: vi.fn(async () => Array.from(store.keys())),
    __store: store,
    __pendingSets: pendingSets,
    __delayKeys: (...keys: string[]) => {
      delayedKeys.clear()
      for (const key of keys) delayedKeys.add(key)
    },
    __clearDelayKeys: () => { delayedKeys.clear() },
    __failKeyPrefix: (prefix: string, error: unknown) => { failedKeyPrefixes.set(prefix, error) },
    __clearFailures: () => { failedKeyPrefixes.clear() },
    __flushPendingSets: () => {
      const queued = pendingSets.splice(0, pendingSets.length)
      for (const call of queued) call.resolve()
    },
  }
})

// Preserve the controllable per-key delays and quota failures for race tests.
// The actual read/write transaction is covered with fake-indexeddb separately.
vi.mock('@/lib/project-transaction', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/project-transaction')>()
  return {
    ...real,
    commitProject: async (_store: unknown, id: string, expected: string | null,
      writes: Map<string, unknown>, removals: string[]) => {
      if (real.revisionOf(mockIdb.__store.get(id) as { revision?: string } | undefined) !== expected) {
        throw new real.ProjectConflict()
      }
      for (const [key, value] of writes) await idbKeyval.set(key, value)
      for (const key of removals) await idbKeyval.del(key)
    },
  }
})

import { useProjectStore, resetProjectPersistStateForTests } from '@/stores/project-store'
import * as idbKeyval from 'idb-keyval'

type MockIdb = typeof idbKeyval & {
  __store: Map<string, unknown>
  __pendingSets: IdbSetCall[]
  __delayKeys: (...keys: string[]) => void
  __clearDelayKeys: () => void
  __failKeyPrefix: (prefix: string, error: unknown) => void
  __clearFailures: () => void
  __flushPendingSets: () => void
}

const mockIdb = idbKeyval as MockIdb

describe('Project Store', () => {
  beforeEach(() => {
    vi.useRealTimers()
    resetProjectPersistStateForTests()
    mockIdb.__clearDelayKeys()
    mockIdb.__clearFailures()
    mockIdb.__flushPendingSets()

    // Clear the mock idb store
    mockIdb.__store.clear()

    // Reset zustand store state between tests
    useProjectStore.setState({
      projects: [],
      homeWorkspaces: [],
      projectWorkspaceAssignments: {},
      selectedHomeWorkspaceId: null,
      currentProjectId: null,
      currentFilePath: null,
      sidebarOpen: false,
      loading: true,
      hasSelectedProject: false,
      saveError: null,
    })
  })

  afterEach(() => {
    resetProjectPersistStateForTests()
    mockIdb.__clearDelayKeys()
    mockIdb.__clearFailures()
    mockIdb.__flushPendingSets()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('should load projects and create default if empty', async () => {
    await useProjectStore.getState().loadProjects()
    const state = useProjectStore.getState()

    expect(state.loading).toBe(false)
    expect(state.projects).toHaveLength(1)
    expect(state.projects[0].id).toBe('default')
    expect(state.projects[0].name).toBe('My Document')
    expect(state.currentProjectId).toBeNull()
    expect(state.currentFilePath).toBeNull()
    expect(state.hasSelectedProject).toBe(false)
  })

  it('default project should contain SAMPLE_DOCUMENT', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    const project = useProjectStore.getState().getCurrentProject()

    expect(project).toBeDefined()
    const mainFile = project!.files.find((f) => f.path === '/main.typ')
    expect(mainFile).toBeDefined()
    expect(mainFile!.content).toBe(SAMPLE_DOCUMENT)
  })

  it('should create a new project', async () => {
    await useProjectStore.getState().loadProjects()
    const { id } = await useProjectStore.getState().createProject('Test Project')

    const state = useProjectStore.getState()
    expect(state.projects).toHaveLength(2)
    expect(state.currentProjectId).toBe(id)
    expect(state.currentFilePath).toBe('/main.typ')

    const project = state.projects.find((p) => p.id === id)
    expect(project?.name).toBe('Test Project')
    expect(project?.files).toHaveLength(1)
  })

  it('should create a project from scaffold data', async () => {
    await useProjectStore.getState().loadProjects()

    const { id } = await useProjectStore.getState().createProject('Scaffolded', {
      mainFile: '/paper.typ',
      templateMeta: {
        source: 'typst-universe',
        resolvedSpec: '@preview/aero-check:0.1.1',
        templateEntrypoint: 'paper.typ',
        layoutLocked: true,
        createdAt: 123,
      },
      files: [
        { path: '/paper.typ', content: '= Paper\\n', isBinary: false },
        { path: '/refs.bib', content: '@book{x, title={X}}', isBinary: false },
      ],
    })

    const project = useProjectStore.getState().projects.find((p) => p.id === id)
    expect(project).toBeDefined()
    expect(project?.mainFile).toBe('/paper.typ')
    expect(project?.templateMeta?.layoutLocked).toBe(true)
    expect(project?.files.map((f) => f.path).sort()).toEqual(['/paper.typ', '/refs.bib'])
    expect(useProjectStore.getState().currentFilePath).toBe('/paper.typ')
  })

  it('should select a file', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectFile('/other.typ')
    expect(useProjectStore.getState().currentFilePath).toBe('/other.typ')
  })

  it('should create a file in current project', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    await useProjectStore.getState().createFile('/helpers.typ', '// helpers')

    const project = useProjectStore.getState().getCurrentProject()
    expect(project?.files).toHaveLength(2)
    expect(project?.files.find((f) => f.path === '/helpers.typ')?.content).toBe('// helpers')
    expect(useProjectStore.getState().currentFilePath).toBe('/helpers.typ')
  })

  it('should create files in batch and select the last created file', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    await useProjectStore.getState().createFilesBatch([
      { path: '/a.typ', content: '= A' },
      { path: '/b.typ', content: '= B' },
    ])

    const project = useProjectStore.getState().getCurrentProject()
    expect(project?.files.find((f) => f.path === '/a.typ')?.content).toBe('= A')
    expect(project?.files.find((f) => f.path === '/b.typ')?.content).toBe('= B')
    expect(useProjectStore.getState().currentFilePath).toBe('/b.typ')
  })

  it('should add binary files in batch', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    await useProjectStore.getState().addBinaryFilesBatch([
      { path: '/img/a.png', data: new Uint8Array([1, 2]) },
      { path: '/img/b.png', data: new Uint8Array([3, 4, 5]) },
    ])

    const project = useProjectStore.getState().getCurrentProject()
    expect(project?.files.find((f) => f.path === '/img/a.png')?.isBinary).toBe(true)
    expect(project?.files.find((f) => f.path === '/img/b.png')?.binaryData?.length).toBe(3)
  })

  it('should update file content', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    useProjectStore.getState().updateFileContent('/main.typ', 'new content')

    const project = useProjectStore.getState().getCurrentProject()
    const mainFile = project?.files.find((f) => f.path === '/main.typ')
    expect(mainFile?.content).toBe('new content')
  })

  it('keeps a stale tab from overwriting another save and forks only after an edit', async () => {
    const store = useProjectStore.getState()
    await store.loadProjects()
    store.selectProject('default')
    const original = store.getCurrentProject()!
    const remote = { ...original, revision: 'another-tab', files: [{ ...original.files[0], content: '= Remote' }] }
    mockIdb.__store.set('default', remote)
    await store.saveCurrentProject(true)
    expect(mockIdb.__store.get('default')).toBe(remote)
    expect(useProjectStore.getState().storageNotice).toContain('Another tab')
    store.updateFileContent('/main.typ', '= Local')
    await store.saveCurrentProject(true)
    const copy = store.getCurrentProject()!
    expect(copy.id).not.toBe('default')
    expect(copy.files[0].content).toBe('= Local')
    expect(mockIdb.__store.get('default')).toBe(remote)
    expect(mockIdb.__store.has(copy.id)).toBe(true)
    expect(localStorage.getItem('typsmthng-recovery-journal')).toBeNull()
    await store.loadProjects()
    expect(useProjectStore.getState().projects.map((project) => project.files[0].content).sort())
      .toEqual(['= Local', '= Remote'])
  })

  it('recovers an older journal separately from the newer version on disk', async () => {
    const store = useProjectStore.getState()
    await store.loadProjects()
    store.selectProject('default')
    store.updateFileContent('/main.typ', '= Local')
    const original = store.getCurrentProject()!
    mockIdb.__store.set('default', { ...original, revision: 'another-tab', files: [{ ...original.files[0], content: '= Remote' }] })
    await store.loadProjects()
    const projects = useProjectStore.getState().projects
    expect(projects.find((p) => p.id === 'default')?.files[0].content).toBe('= Remote')
    expect(projects.find((p) => p.id !== 'default')?.files[0].content).toBe('= Local')
  })

  it('opens the recovered draft even when another tab renamed its file before restart', async () => {
    const store = useProjectStore.getState()
    await store.loadProjects()
    store.selectProject('default')
    store.updateFileContent('/main.typ', '= Published')
    await store.saveCurrentProject()
    const { revision } = mockIdb.__store.get('default') as { revision: string }
    const key = 'typsmthng-recovery-journal'
    localStorage.setItem(key, JSON.stringify([{
      projectId: 'default', path: '/main.typ', writer: 'other-tab', revision, content: '= Unfinished',
    }]))
    window.dispatchEvent(new StorageEvent('storage', { key }))
    await store.renameFile('/main.typ', '/deck.typ')
    await store.loadProjects()
    await store.loadProjects()
    const projects = useProjectStore.getState().projects
    expect(projects).toHaveLength(2)
    expect(projects.find((p) => p.id === 'default')?.files.map((f) => f.path)).toEqual(['/deck.typ'])
    const copy = projects.find((p) => p.id !== 'default')!
    expect(copy.files.find((f) => f.path === copy.mainFile)?.content).toBe('= Unfinished')
    expect(copy.files.find((f) => f.path === '/deck.typ')?.content).toBe('= Published')
    expect(localStorage.getItem('typsmthng-recovery-journal')).toBeNull()
  })

  it('keeps an intentionally blank main file blank and refuses duplicate creation', async () => {
    const store = useProjectStore.getState()
    await store.loadProjects()
    store.selectProject('default')
    await expect(store.createFile('/main.typ')).rejects.toThrow(/already exists/)
    expect(store.getCurrentProject()?.files[0].content).toBe(SAMPLE_DOCUMENT)
    store.updateFileContent('/main.typ', '')
    await store.saveCurrentProject()
    await store.loadProjects()
    expect(useProjectStore.getState().projects[0].files[0].content).toBe('')
  })

  it('recovers editor content journaled before a debounced IDB save', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    useProjectStore.getState().updateFileContent('/main.typ', '= Recovered immediately')

    await useProjectStore.getState().loadProjects()

    const recovered = useProjectStore.getState().projects
      .find((project) => project.id === 'default')
      ?.files.find((file) => file.path === '/main.typ')
    expect(recovered?.content).toBe('= Recovered immediately')
    expect(localStorage.getItem('typsmthng-recovery-journal')).toBeNull()
    const persisted = mockIdb.__store.get('default') as { files: Array<{ path: string; content: string }> }
    expect(persisted.files.find((file) => file.path === '/main.typ')?.content)
      .toBe('= Recovered immediately')
  })

  it('discards a recovery journal that no longer points to a live project file', async () => {
    localStorage.setItem('typsmthng-recovery-journal', JSON.stringify({
      projectId: 'deleted-project',
      path: '/main.typ',
      content: '= stale',
    }))

    await useProjectStore.getState().loadProjects()

    expect(useProjectStore.getState().projects[0].files[0].content).toBe(SAMPLE_DOCUMENT)
    expect(localStorage.getItem('typsmthng-recovery-journal')).toBeNull()
  })

  it('should delete a file', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    await useProjectStore.getState().createFile('/temp.typ', 'temp')
    expect(useProjectStore.getState().getCurrentProject()?.files).toHaveLength(2)

    await useProjectStore.getState().deleteFile('/temp.typ')
    expect(useProjectStore.getState().getCurrentProject()?.files).toHaveLength(1)
  })

  it('should rename a file', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    useProjectStore.getState().selectFile('/main.typ')
    await useProjectStore.getState().renameFile('/main.typ', '/document.typ')

    const project = useProjectStore.getState().getCurrentProject()
    expect(project?.files[0].path).toBe('/document.typ')
    expect(useProjectStore.getState().currentFilePath).toBe('/document.typ')
  })

  it('rejects renaming a file over an existing file without mutation', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    await useProjectStore.getState().createFile('/existing.typ', '= keep me')
    const before = useProjectStore.getState().getCurrentProject()

    await expect(
      useProjectStore.getState().renameFile('/main.typ', '/existing.typ'),
    ).rejects.toThrow('already exists')

    const after = useProjectStore.getState().getCurrentProject()
    expect(after).toEqual(before)
    expect(after?.files.find((f) => f.path === '/main.typ')?.content).toBe(SAMPLE_DOCUMENT)
    expect(after?.files.find((f) => f.path === '/existing.typ')?.content).toBe('= keep me')
  })

  it.each([
    ['/a', '/b/x'], ['/a', '/b/x/y'], ['/a', '/b/.folder'],
    ['/a/x', '/b'], ['/a/x/y', '/b'], ['/a/.folder', '/b'],
    ['/a/x', '/b/x/y'], ['/a/x/y', '/b/x'],
  ])('keeps files and folders distinct when renaming %s into a tree containing %s', async (path, other) => {
    const store = useProjectStore.getState()
    await store.loadProjects()
    store.selectProject('default')
    await store.createFilesBatch([{ path, content: 'source' }, { path: other, content: 'destination' }])
    store.selectFile('/main.typ')
    const before = store.getCurrentProject()

    const rename = path === '/a' ? store.renameFile('/a', '/b') : store.renameFolder('/a', '/b')
    await expect(rename).rejects.toThrow('already exists')
    expect(store.getCurrentProject()).toBe(before)
    expect(useProjectStore.getState().currentFilePath).toBe('/main.typ')
  })

  it('can merge non-overlapping folders without treating shared name prefixes as conflicts', async () => {
    const store = useProjectStore.getState()
    await store.loadProjects()
    store.selectProject('default')
    await store.createFilesBatch([{ path: '/b/xy', content: 'keep' }, { path: '/a/x', content: 'move' }])
    await store.renameFolder('/a', '/b')
    expect(useProjectStore.getState().currentFilePath).toBe('/b/x')
    expect(store.getCurrentProject()?.files.map(f => f.path)).toEqual(['/main.typ', '/b/xy', '/b/x'])
  })

  it('rejects renaming a folder when a descendant target exists without mutation', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    await useProjectStore.getState().createFile('/source/note.typ', '= source')
    await useProjectStore.getState().createFile('/destination/note.typ', '= destination')
    const before = useProjectStore.getState().getCurrentProject()

    await expect(
      useProjectStore.getState().renameFolder('/source', '/destination'),
    ).rejects.toThrow('already exists')

    const after = useProjectStore.getState().getCurrentProject()
    expect(after).toEqual(before)
    expect(after?.files.find((f) => f.path === '/source/note.typ')?.content).toBe('= source')
    expect(after?.files.find((f) => f.path === '/destination/note.typ')?.content).toBe('= destination')
  })

  it('should toggle sidebar', () => {
    expect(useProjectStore.getState().sidebarOpen).toBe(false)
    useProjectStore.getState().setSidebarOpen(true)
    expect(useProjectStore.getState().sidebarOpen).toBe(true)
  })

  it('getCurrentProject should return current project', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    const project = useProjectStore.getState().getCurrentProject()
    expect(project?.id).toBe('default')
    expect(project?.name).toBe('My Document')
  })

  it('should migrate old default projects with empty content to SAMPLE_DOCUMENT', async () => {
    // Simulate an old project saved to IDB with empty content
    mockIdb.__store.set('default', {
      id: 'default',
      name: 'My Document',
      files: [{
        path: '/main.typ',
        content: '', // Old empty content
        isBinary: false,
        lastModified: 1000,
      }],
      mainFile: '/main.typ',
      createdAt: 1000,
      updatedAt: 1000,
    })

    await useProjectStore.getState().loadProjects()
    expect(useProjectStore.getState().loading).toBe(false)

    // Migration must hit IDB before first paint completes (loading cleared).
    const persisted = mockIdb.__store.get('default') as {
      files: Array<{ path: string; content: string }>
    }
    expect(persisted.files.find((f) => f.path === '/main.typ')?.content).toBe(SAMPLE_DOCUMENT)

    useProjectStore.getState().selectProject('default')
    const project = useProjectStore.getState().getCurrentProject()
    const mainFile = project?.files.find((f) => f.path === '/main.typ')

    // Content should have been migrated to SAMPLE_DOCUMENT
    expect(mainFile?.content).toBe(SAMPLE_DOCUMENT)
  })

  it('does not migrate intentional empty mains on non-default projects', async () => {
    mockIdb.__store.set('project-user', {
      id: 'project-user',
      name: 'Blank',
      files: [{
        path: '/main.typ',
        content: '',
        isBinary: false,
        lastModified: 1000,
      }],
      mainFile: '/main.typ',
      createdAt: 1000,
      updatedAt: 1000,
    })

    await useProjectStore.getState().loadProjects()
    const project = useProjectStore.getState().projects.find((p) => p.id === 'project-user')
    expect(project?.files.find((f) => f.path === '/main.typ')?.content).toBe('')
  })

  it('should NOT overwrite existing non-empty content during migration', async () => {
    mockIdb.__store.set('default', {
      id: 'default',
      name: 'My Document',
      files: [{
        path: '/main.typ',
        content: '= My Custom Content',
        isBinary: false,
        lastModified: 1000,
      }],
      mainFile: '/main.typ',
      createdAt: 1000,
      updatedAt: 1000,
    })

    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    const project = useProjectStore.getState().getCurrentProject()
    const mainFile = project?.files.find((f) => f.path === '/main.typ')

    // Content should be preserved
    expect(mainFile?.content).toBe('= My Custom Content')
  })

  it('should create and persist home workspaces with assignments', async () => {
    await useProjectStore.getState().loadProjects()
    const { id: projectId } = await useProjectStore.getState().createProject('Grouped Project')

    const workspaceId = await useProjectStore.getState().createHomeWorkspace('Requirements', [projectId])

    const state = useProjectStore.getState()
    expect(state.homeWorkspaces).toEqual([
      expect.objectContaining({ id: workspaceId, name: 'Requirements' }),
    ])
    expect(state.projectWorkspaceAssignments[projectId]).toBe(workspaceId)
    expect(state.selectedHomeWorkspaceId).toBe(workspaceId)
  })

  it('should clear assignments when a workspace is deleted', async () => {
    await useProjectStore.getState().loadProjects()
    const { id: projectId } = await useProjectStore.getState().createProject('Client Brief')
    const workspaceId = await useProjectStore.getState().createHomeWorkspace('Client Docs', [projectId])

    await useProjectStore.getState().deleteHomeWorkspace(workspaceId)

    const state = useProjectStore.getState()
    expect(state.homeWorkspaces).toHaveLength(0)
    expect(state.projectWorkspaceAssignments[projectId]).toBeUndefined()
    expect(state.selectedHomeWorkspaceId).toBeNull()
  })

  it('should restore the selected home workspace after reload', async () => {
    await useProjectStore.getState().loadProjects()
    const { id: projectId } = await useProjectStore.getState().createProject('Persistent Workspace Project')
    const workspaceId = await useProjectStore.getState().createHomeWorkspace('Persistent Workspace', [projectId])

    await useProjectStore.getState().setSelectedHomeWorkspace(workspaceId)

    useProjectStore.setState({
      projects: [],
      homeWorkspaces: [],
      projectWorkspaceAssignments: {},
      selectedHomeWorkspaceId: null,
      currentProjectId: null,
      currentFilePath: null,
      sidebarOpen: false,
      loading: true,
      hasSelectedProject: false,
    })

    await useProjectStore.getState().loadProjects()

    const state = useProjectStore.getState()
    expect(state.homeWorkspaces).toEqual([
      expect.objectContaining({ id: workspaceId, name: 'Persistent Workspace' }),
    ])
    expect(state.projectWorkspaceAssignments[projectId]).toBe(workspaceId)
    expect(state.selectedHomeWorkspaceId).toBe(workspaceId)
  })

  it('flushes pending autosave for the previous project when switching projects', async () => {
    await useProjectStore.getState().loadProjects()
    const { id: projectA } = await useProjectStore.getState().createProject('Project A')
    // Ensure distinct project ids when Date.now() is later frozen by fake timers.
    await new Promise((resolve) => setTimeout(resolve, 2))
    const { id: projectB } = await useProjectStore.getState().createProject('Project B')

    vi.useFakeTimers()
    useProjectStore.getState().selectProject(projectA)
    useProjectStore.getState().updateFileContent('/main.typ', '= edits for A')

    // Switch before the 2s debounce fires — previously this caused saveCurrentProject
    // to persist B (or nothing useful) and drop A's pending write.
    useProjectStore.getState().selectProject(projectB)
    await Promise.resolve()
    await Promise.resolve()

    const savedA = mockIdb.__store.get(projectA) as { files: Array<{ content: string }> } | undefined
    expect(savedA?.files.find((f) => f.content === '= edits for A')).toBeTruthy()

    // Advancing timers must not overwrite A with B's content.
    await vi.advanceTimersByTimeAsync(2500)
    const savedAAfter = mockIdb.__store.get(projectA) as { files: Array<{ content: string }> } | undefined
    expect(savedAAfter?.files.some((f) => f.content === '= edits for A')).toBe(true)
  })

  it('persists rename for a non-current project', async () => {
    await useProjectStore.getState().loadProjects()
    const { id: otherId } = await useProjectStore.getState().createProject('Other')
    useProjectStore.getState().selectProject('default')

    await useProjectStore.getState().renameProject(otherId, 'Renamed Other')

    const saved = mockIdb.__store.get(otherId) as { name: string } | undefined
    expect(saved?.name).toBe('Renamed Other')
    expect(useProjectStore.getState().projects.find((p) => p.id === otherId)?.name).toBe('Renamed Other')
  })

  it('does not resurrect a project deleted during an in-flight save', async () => {
    await useProjectStore.getState().loadProjects()
    const { id } = await useProjectStore.getState().createProject('Doomed')
    useProjectStore.getState().selectProject(id)

    mockIdb.__delayKeys(id)
    const savePromise = useProjectStore.getState().saveProject(id)

    // Poll until the delayed idbSet is queued (microtask timing varies).
    for (let i = 0; i < 20 && !mockIdb.__pendingSets.some((call) => call.key === id); i++) {
      await Promise.resolve()
    }
    expect(mockIdb.__pendingSets.some((call) => call.key === id)).toBe(true)

    await useProjectStore.getState().deleteProject(id)
    expect(mockIdb.__store.has(id)).toBe(false)

    mockIdb.__flushPendingSets()
    mockIdb.__clearDelayKeys()
    await savePromise

    expect(mockIdb.__store.has(id)).toBe(false)
    expect(useProjectStore.getState().projects.find((p) => p.id === id)).toBeUndefined()
  }, 5_000)

  it('autosave after delete does not write the deleted project back', async () => {
    await useProjectStore.getState().loadProjects()
    const { id } = await useProjectStore.getState().createProject('Temp')
    useProjectStore.getState().selectProject(id)

    vi.useFakeTimers()
    useProjectStore.getState().updateFileContent('/main.typ', '= pending')

    // deleteProject is real-async (IDB); run it with real timers.
    vi.useRealTimers()
    await useProjectStore.getState().deleteProject(id)

    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(2500)
    await Promise.resolve()

    expect(mockIdb.__store.has(id)).toBe(false)
  })

  it('creates unique project ids under rapid create calls', async () => {
    await useProjectStore.getState().loadProjects()
    const results = await Promise.all([
      useProjectStore.getState().createProject('A', undefined, { select: false }),
      useProjectStore.getState().createProject('B', undefined, { select: false }),
      useProjectStore.getState().createProject('C', undefined, { select: false }),
    ])
    expect(new Set(results.map((result) => result.id)).size).toBe(3)
    expect(results.every((result) => result.persisted && mockIdb.__store.has(result.id))).toBe(true)
    expect(useProjectStore.getState().hasSelectedProject).toBe(false)
  })

  it('assigns new projects to the selected home workspace', async () => {
    await useProjectStore.getState().loadProjects()
    const workspaceId = await useProjectStore.getState().createHomeWorkspace('Active')
    await useProjectStore.getState().setSelectedHomeWorkspace(workspaceId)

    const { id: projectId } = await useProjectStore.getState().createProject('In Workspace')
    expect(useProjectStore.getState().projectWorkspaceAssignments[projectId]).toBe(workspaceId)

    const homeMeta = mockIdb.__store.get('home-meta') as {
      projectWorkspaceAssignments: Record<string, string>
    }
    expect(homeMeta.projectWorkspaceAssignments[projectId]).toBe(workspaceId)
  })

  it('persists editor buffer for the previous project on selectProject', async () => {
    const { useEditorStore } = await import('@/stores/editor-store')
    await useProjectStore.getState().loadProjects()
    const { id: projectA } = await useProjectStore.getState().createProject('A')
    const { id: projectB } = await useProjectStore.getState().createProject('B')

    useProjectStore.getState().selectProject(projectA)
    useEditorStore.setState({ source: '= live A buffer', isDirty: true, saveStatus: 'unsaved' })

    useProjectStore.getState().selectProject(projectB)
    await Promise.resolve()
    await Promise.resolve()

    const savedA = mockIdb.__store.get(projectA) as { files: Array<{ content: string }> }
    expect(savedA.files.some((f) => f.content === '= live A buffer')).toBe(true)
  })

  it('retargets currentFilePath when the main file is deleted', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    await useProjectStore.getState().createFile('/other.typ', '= other')
    useProjectStore.getState().selectFile('/main.typ')

    await useProjectStore.getState().deleteFile('/main.typ')

    const project = useProjectStore.getState().getCurrentProject()
    expect(project?.mainFile).toBe('/other.typ')
    expect(useProjectStore.getState().currentFilePath).toBe('/other.typ')
  })

  it('retargets mainFile and currentFilePath when their folder is deleted', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    await useProjectStore.getState().renameFile('/main.typ', '/removed/main.typ')
    await useProjectStore.getState().createFile('/remaining.typ', '= remaining')
    useProjectStore.getState().selectFile('/removed/main.typ')

    await useProjectStore.getState().deleteFolder('/removed')

    const project = useProjectStore.getState().getCurrentProject()
    expect(project?.files.map((f) => f.path)).toEqual(['/remaining.typ'])
    expect(project?.mainFile).toBe('/remaining.typ')
    expect(useProjectStore.getState().currentFilePath).toBe('/remaining.typ')
  })

  it('clears file pointers when deleting the only populated folder', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    await useProjectStore.getState().renameFile('/main.typ', '/only/main.typ')

    await useProjectStore.getState().deleteFolder('/only')

    const project = useProjectStore.getState().getCurrentProject()
    expect(project?.files).toEqual([])
    expect(project?.mainFile).toBe('')
    expect(useProjectStore.getState().currentFilePath).toBeNull()
  })

  it('does not select an empty-folder placeholder after deleting the main folder', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    await useProjectStore.getState().renameFile('/main.typ', '/removed/main.typ')
    await useProjectStore.getState().createFolder('/empty')

    await useProjectStore.getState().deleteFolder('/removed')

    const project = useProjectStore.getState().getCurrentProject()
    expect(project?.files.map((file) => file.path)).toEqual(['/empty/.folder'])
    expect(project?.mainFile).toBe('')
    expect(useProjectStore.getState().currentFilePath).toBeNull()
  })

  it('rejects renaming a folder into its own descendant', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    await useProjectStore.getState().createFile('/notes/item.typ', '= note')
    const before = useProjectStore.getState().getCurrentProject()

    await expect(
      useProjectStore.getState().renameFolder('/notes', '/notes/archive'),
    ).rejects.toThrow('descendants')
    expect(useProjectStore.getState().getCurrentProject()).toEqual(before)
  })

  it('keeps newer content when concurrent saves overlap', async () => {
    await useProjectStore.getState().loadProjects()
    const { id } = await useProjectStore.getState().createProject('Race')
    useProjectStore.getState().selectProject(id)

    mockIdb.__delayKeys(id)
    useProjectStore.getState().updateFileContent('/main.typ', '= first')
    const firstSave = useProjectStore.getState().saveProject(id)

    for (let i = 0; i < 20 && mockIdb.__pendingSets.length === 0; i++) {
      await Promise.resolve()
    }

    useProjectStore.getState().updateFileContent('/main.typ', '= second')
    const secondSave = useProjectStore.getState().saveProject(id)

    mockIdb.__flushPendingSets()
    mockIdb.__clearDelayKeys()
    await Promise.all([firstSave, secondSave])

    const saved = mockIdb.__store.get(id) as { files: Array<{ path: string; content: string }> }
    expect(saved.files.find((f) => f.path === '/main.typ')?.content).toBe('= second')
  })

  it('reports and alerts when a new project cannot be persisted', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    await useProjectStore.getState().loadProjects()

    mockIdb.__failKeyPrefix('project-', new DOMException('quota exceeded', 'QuotaExceededError'))
    const result = await useProjectStore.getState().createProject('Doomed Save')

    expect(result.persisted).toBe(false)
    expect(result.persistError).toBeInstanceOf(DOMException)
    expect(alertSpy).toHaveBeenCalledWith(expect.stringContaining('storage is full'))
    // The project stays usable in memory for the session.
    expect(useProjectStore.getState().projects.some((p) => p.id === result.id)).toBe(true)
    expect(mockIdb.__store.has(result.id)).toBe(false)
  })

  it('does not alert on persistence failure for bulk (select: false) creates', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    await useProjectStore.getState().loadProjects()

    mockIdb.__failKeyPrefix('project-', new DOMException('quota exceeded', 'QuotaExceededError'))
    const result = await useProjectStore.getState().createProject('Bulk', undefined, { select: false })

    expect(result.persisted).toBe(false)
    expect(alertSpy).not.toHaveBeenCalled()
  })

  it('journals edits to multiple files within one debounce window and recovers both', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    await useProjectStore.getState().createFile('/second.typ', '= second')
    await useProjectStore.getState().saveCurrentProject()

    // Both edits land inside the 2s autosave debounce; neither reaches IDB.
    useProjectStore.getState().updateFileContent('/main.typ', '= edit A')
    useProjectStore.getState().updateFileContent('/second.typ', '= edit B')

    await useProjectStore.getState().loadProjects()

    const recovered = useProjectStore.getState().projects.find((p) => p.id === 'default')
    expect(recovered?.files.find((f) => f.path === '/main.typ')?.content).toBe('= edit A')
    expect(recovered?.files.find((f) => f.path === '/second.typ')?.content).toBe('= edit B')
    expect(localStorage.getItem('typsmthng-recovery-journal')).toBeNull()
  })

  it('recovers a legacy single-object recovery journal', async () => {
    localStorage.setItem('typsmthng-recovery-journal', JSON.stringify({
      projectId: 'default',
      path: '/main.typ',
      content: '= legacy journal',
    }))

    await useProjectStore.getState().loadProjects()

    const recovered = useProjectStore.getState().projects.find((p) => p.id === 'default')
    expect(recovered?.files.find((f) => f.path === '/main.typ')?.content).toBe('= legacy journal')
    expect(localStorage.getItem('typsmthng-recovery-journal')).toBeNull()
  })

  it('skips journaling oversized file contents', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')

    useProjectStore.getState().updateFileContent('/main.typ', 'x'.repeat(2 * 1024 * 1024 + 1))

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('journal size limit'))
    expect(localStorage.getItem('typsmthng-recovery-journal')).toBeNull()
  })

  it('does not promote placeholders or hidden files when deleting the main file', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    await useProjectStore.getState().createFolder('/empty')
    await useProjectStore.getState().createFile('/.typsmthng/meta.json', '{}')
    await useProjectStore.getState().createFile('/real.typ', '= real')
    useProjectStore.getState().selectFile('/main.typ')

    await useProjectStore.getState().deleteFile('/main.typ')

    const project = useProjectStore.getState().getCurrentProject()
    expect(project?.mainFile).toBe('/real.typ')
    expect(useProjectStore.getState().currentFilePath).toBe('/real.typ')
  })

  it('clears file pointers when deleting the main file leaves only placeholders', async () => {
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')
    await useProjectStore.getState().createFolder('/empty')
    useProjectStore.getState().selectFile('/main.typ')

    await useProjectStore.getState().deleteFile('/main.typ')

    const project = useProjectStore.getState().getCurrentProject()
    expect(project?.mainFile).toBe('')
    expect(useProjectStore.getState().currentFilePath).toBeNull()
  })

  it('serves a fresh file index when two mutations land in the same millisecond', async () => {
    const { getProjectFileIndex } = await import('@/lib/file-index')
    await useProjectStore.getState().loadProjects()
    useProjectStore.getState().selectProject('default')

    // Freeze Date.now so both mutations share one updatedAt millisecond.
    vi.useFakeTimers()
    await useProjectStore.getState().createFilesBatch([{ path: '/notes.typ', content: '= notes' }])
    const first = getProjectFileIndex(useProjectStore.getState().getCurrentProject())
    expect(first.searchablePathEntries.map((entry) => entry.path)).toContain('/notes.typ')

    await useProjectStore.getState().addBinaryFilesBatch([{ path: '/img.png', data: new Uint8Array([1]) }])
    const second = getProjectFileIndex(useProjectStore.getState().getCurrentProject())
    expect(second.searchablePathEntries.map((entry) => entry.path)).toContain('/img.png')
  })

  it('does not clear dirty state when the user types during an in-flight save', async () => {
    const { useEditorStore } = await import('@/stores/editor-store')
    await useProjectStore.getState().loadProjects()
    const { id } = await useProjectStore.getState().createProject('Typing Race')
    useProjectStore.getState().selectProject(id)

    useProjectStore.getState().updateFileContent('/main.typ', '= v1')
    useEditorStore.setState({ source: '= v1', isDirty: true, saveStatus: 'unsaved' })

    mockIdb.__delayKeys(id)
    const savePromise = useProjectStore.getState().saveProject(id)
    for (let i = 0; i < 20 && !mockIdb.__pendingSets.some((call) => call.key === id); i++) {
      await Promise.resolve()
    }

    useEditorStore.getState().setSource('= v2 typed during save')

    mockIdb.__flushPendingSets()
    mockIdb.__clearDelayKeys()
    await savePromise

    expect(useEditorStore.getState().isDirty).toBe(true)
    expect(useEditorStore.getState().saveStatus).toBe('unsaved')
    useEditorStore.setState({ source: '', isDirty: false, saveStatus: 'saved' })
  })

  it.each(['changed', 'draft'])('does not acknowledge a new file edited to "%s" during a manual save', async (text) => {
    const { useEditorStore } = await import('@/stores/editor-store')
    const store = useProjectStore.getState()
    await store.loadProjects()
    store.selectProject('default')
    store.updateFileContent('/main.typ', 'draft')
    useEditorStore.getState().setSource('draft')
    mockIdb.__delayKeys('default')
    const saving = store.saveCurrentProject(true)
    await vi.waitFor(() => expect(mockIdb.__pendingSets.some(call => call.key === 'default')).toBe(true))

    await store.createFile('/new.typ')
    useEditorStore.setState({ source: '', isDirty: false, saveStatus: 'saved' })
    useEditorStore.getState().setSource(text)
    mockIdb.__clearDelayKeys()
    mockIdb.__flushPendingSets()
    await saving

    expect(mockIdb.__store.get('default')).toMatchObject({ files: [{ path: '/main.typ', content: 'draft' }] })
    expect(useEditorStore.getState()).toMatchObject({ isDirty: true, saveStatus: 'unsaved', showSaveConfirmation: false })
    store.updateFileContent('/new.typ', text)
    await store.saveCurrentProject()
    expect(useEditorStore.getState()).toMatchObject({ isDirty: false, saveStatus: 'saved' })
  })

  it('clears dirty state after save when the editor buffer matches the persisted content', async () => {
    const { useEditorStore } = await import('@/stores/editor-store')
    await useProjectStore.getState().loadProjects()
    const { id } = await useProjectStore.getState().createProject('Clean Save')
    useProjectStore.getState().selectProject(id)

    useProjectStore.getState().updateFileContent('/main.typ', '= stable')
    useEditorStore.setState({ source: '= stable', isDirty: true, saveStatus: 'unsaved' })

    await useProjectStore.getState().saveProject(id)

    expect(useEditorStore.getState().isDirty).toBe(false)
    expect(useEditorStore.getState().saveStatus).toBe('saved')
  })

  it('records a quota save error on failure and clears it on the next successful save', async () => {
    const { useEditorStore } = await import('@/stores/editor-store')
    await useProjectStore.getState().loadProjects()
    const { id } = await useProjectStore.getState().createProject('Save Errors')
    useProjectStore.getState().selectProject(id)
    useEditorStore.setState({ source: '', isDirty: false, saveStatus: 'saved' })

    mockIdb.__failKeyPrefix(id, new DOMException('quota exceeded', 'QuotaExceededError'))
    await useProjectStore.getState().saveProject(id)

    const saveError = useProjectStore.getState().saveError
    expect(saveError?.quota).toBe(true)
    expect(saveError?.message).toContain('storage is full')
    expect(useEditorStore.getState().saveStatus).toBe('unsaved')

    mockIdb.__clearFailures()
    await useProjectStore.getState().saveProject(id)
    expect(useProjectStore.getState().saveError).toBeNull()
  })

  it('persists binary payloads as separate bin records and stitches them on load', async () => {
    await useProjectStore.getState().loadProjects()
    const { id } = await useProjectStore.getState().createProject('Binary Split')
    useProjectStore.getState().selectProject(id)

    const bytes = new Uint8Array([1, 2, 3, 4])
    await useProjectStore.getState().addBinaryFilesBatch([{ path: '/img/logo.png', data: bytes }])
    await useProjectStore.getState().saveProject(id)

    expect(mockIdb.__store.get(`bin:${id}:/img/logo.png`)).toBe(bytes)
    const stored = mockIdb.__store.get(id) as {
      files: Array<{ path: string; isBinary: boolean } & Record<string, unknown>>
    }
    const storedBinary = stored.files.find((f) => f.path === '/img/logo.png')
    expect(storedBinary?.isBinary).toBe(true)
    expect(storedBinary).not.toHaveProperty('binaryData')

    await useProjectStore.getState().loadProjects()
    const reloaded = useProjectStore.getState().projects.find((p) => p.id === id)
    expect(reloaded?.files.find((f) => f.path === '/img/logo.png')?.binaryData).toEqual(bytes)
    expect(reloaded?.files.find((f) => f.path === '/main.typ')?.isBinary).toBe(false)
  })

  it('does not rewrite binary payloads on text-only autosave', async () => {
    await useProjectStore.getState().loadProjects()
    const { id } = await useProjectStore.getState().createProject('Text Autosave')
    useProjectStore.getState().selectProject(id)

    const bytes = new Uint8Array([10, 20, 30])
    vi.useFakeTimers()
    await useProjectStore.getState().addBinaryFilesBatch([{ path: '/img.png', data: bytes }])
    await vi.advanceTimersByTimeAsync(2500)
    expect(mockIdb.__store.get(`bin:${id}:/img.png`)).toBe(bytes)

    vi.mocked(mockIdb.set).mockClear()
    useProjectStore.getState().updateFileContent('/main.typ', '= one tiny edit')
    await vi.advanceTimersByTimeAsync(2500)

    const setCalls = vi.mocked(mockIdb.set).mock.calls
    const projectWrites = setCalls.filter(([key]) => key === id)
    expect(projectWrites.length).toBeGreaterThan(0)
    // No bin: namespace writes, and no inline binaryData in the main record.
    expect(setCalls.some(([key]) => String(key).startsWith('bin:'))).toBe(false)
    for (const [, val] of projectWrites) {
      const record = val as { files: Array<Record<string, unknown>> }
      expect(record.files.some((f) => 'binaryData' in f)).toBe(false)
    }

    const stored = mockIdb.__store.get(id) as { files: Array<{ path: string; content: string }> }
    expect(stored.files.find((f) => f.path === '/main.typ')?.content).toBe('= one tiny edit')
    expect(mockIdb.__store.get(`bin:${id}:/img.png`)).toBe(bytes)
  })

  it('loads legacy inline-binary records and migrates them to the split layout on save', async () => {
    const bytes = new Uint8Array([9, 8, 7])
    mockIdb.__store.set('project-legacy', {
      id: 'project-legacy',
      name: 'Legacy',
      files: [
        { path: '/main.typ', content: '= Legacy', isBinary: false, lastModified: 1 },
        { path: '/img.png', content: '', isBinary: true, binaryData: bytes, lastModified: 1 },
      ],
      mainFile: '/main.typ',
      createdAt: 1,
      updatedAt: 1,
    })

    await useProjectStore.getState().loadProjects()
    const loaded = useProjectStore.getState().projects.find((p) => p.id === 'project-legacy')
    expect(loaded?.files.find((f) => f.path === '/img.png')?.binaryData).toEqual(bytes)
    // Legacy layout untouched until the next save.
    expect(mockIdb.__store.has('bin:project-legacy:/img.png')).toBe(false)

    await useProjectStore.getState().saveProject('project-legacy')
    expect(mockIdb.__store.get('bin:project-legacy:/img.png')).toEqual(bytes)
    const stored = mockIdb.__store.get('project-legacy') as {
      files: Array<{ path: string } & Record<string, unknown>>
    }
    expect(stored.files.find((f) => f.path === '/img.png')).not.toHaveProperty('binaryData')

    await useProjectStore.getState().loadProjects()
    const reloaded = useProjectStore.getState().projects.find((p) => p.id === 'project-legacy')
    expect(reloaded?.files.find((f) => f.path === '/img.png')?.binaryData).toEqual(bytes)
  })

  it('drops binary files whose payload record is missing and keeps the rest of the project', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const okBytes = new Uint8Array([7])
    mockIdb.__store.set('project-split', {
      id: 'project-split',
      name: 'Split',
      files: [
        { path: '/main.typ', content: '= Split', isBinary: false, lastModified: 1 },
        { path: '/missing.png', content: '', isBinary: true, lastModified: 1 },
        { path: '/ok.png', content: '', isBinary: true, lastModified: 1 },
      ],
      mainFile: '/main.typ',
      createdAt: 1,
      updatedAt: 1,
    })
    mockIdb.__store.set('bin:project-split:/ok.png', okBytes)

    await useProjectStore.getState().loadProjects()

    const project = useProjectStore.getState().projects.find((p) => p.id === 'project-split')
    expect(project?.files.map((f) => f.path).sort()).toEqual(['/main.typ', '/ok.png'])
    expect(project?.files.find((f) => f.path === '/ok.png')?.binaryData).toEqual(okBytes)
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('/missing.png'))
  })

  it('cascades project deletion to its binary records', async () => {
    await useProjectStore.getState().loadProjects()
    const { id } = await useProjectStore.getState().createProject('Doomed Binaries')
    useProjectStore.getState().selectProject(id)
    await useProjectStore.getState().addBinaryFilesBatch([
      { path: '/a.png', data: new Uint8Array([1]) },
      { path: '/b.png', data: new Uint8Array([2]) },
    ])
    await useProjectStore.getState().saveProject(id)

    const binKeysBefore = [...mockIdb.__store.keys()].filter((key) => key.startsWith(`bin:${id}:`))
    expect(binKeysBefore.sort()).toEqual([`bin:${id}:/a.png`, `bin:${id}:/b.png`])

    await useProjectStore.getState().deleteProject(id)

    expect(mockIdb.__store.has(id)).toBe(false)
    const binKeysAfter = [...mockIdb.__store.keys()].filter((key) => key.startsWith(`bin:${id}:`))
    expect(binKeysAfter).toEqual([])
  })

  it('removes stale binary records when a binary file is renamed or deleted', async () => {
    await useProjectStore.getState().loadProjects()
    const { id } = await useProjectStore.getState().createProject('Stale Bins')
    useProjectStore.getState().selectProject(id)
    const bytes = new Uint8Array([3, 3])
    await useProjectStore.getState().addBinaryFilesBatch([{ path: '/img.png', data: bytes }])
    await useProjectStore.getState().saveProject(id)
    expect(mockIdb.__store.has(`bin:${id}:/img.png`)).toBe(true)

    await useProjectStore.getState().renameFile('/img.png', '/moved.png')
    expect(mockIdb.__store.get(`bin:${id}:/moved.png`)).toBe(bytes)
    expect(mockIdb.__store.has(`bin:${id}:/img.png`)).toBe(false)

    await useProjectStore.getState().deleteFile('/moved.png')
    const binKeys = [...mockIdb.__store.keys()].filter((key) => key.startsWith(`bin:${id}:`))
    expect(binKeys).toEqual([])
  })

  it('writes split records for projects created from scaffolds with binaries', async () => {
    await useProjectStore.getState().loadProjects()
    const bytes = new Uint8Array([4, 5, 6])
    const { id, persisted } = await useProjectStore.getState().createProject('Imported', {
      mainFile: '/main.typ',
      files: [
        { path: '/main.typ', content: '= Imported', isBinary: false },
        { path: '/logo.png', content: '', isBinary: true, binaryData: bytes },
      ],
    })

    expect(persisted).toBe(true)
    expect(mockIdb.__store.get(`bin:${id}:/logo.png`)).toBe(bytes)
    const stored = mockIdb.__store.get(id) as {
      files: Array<{ path: string } & Record<string, unknown>>
    }
    expect(stored.files.find((f) => f.path === '/logo.png')).not.toHaveProperty('binaryData')
  })

  it('surfaces quota errors from binary payload writes and clears them on retry', async () => {
    await useProjectStore.getState().loadProjects()
    const { id } = await useProjectStore.getState().createProject('Quota Bin')
    useProjectStore.getState().selectProject(id)
    await useProjectStore.getState().addBinaryFilesBatch([{ path: '/big.png', data: new Uint8Array([1]) }])

    mockIdb.__failKeyPrefix('bin:', new DOMException('quota exceeded', 'QuotaExceededError'))
    await useProjectStore.getState().saveProject(id)

    const saveError = useProjectStore.getState().saveError
    expect(saveError?.quota).toBe(true)
    expect(saveError?.message).toContain('storage is full')

    mockIdb.__clearFailures()
    await useProjectStore.getState().saveProject(id)
    expect(useProjectStore.getState().saveError).toBeNull()
    expect(mockIdb.__store.get(`bin:${id}:/big.png`)).toEqual(new Uint8Array([1]))
  })
})
