import { buildCompileInputs } from '../src/lib/compile-inputs.ts'

let main = '/main.typ'
let open = '/main.typ'
let live = 'edited'

export function select(path: '/main.typ' | '/other.typ' | '/missing.typ') {
  open = path
}

export function setMain(path: '' | '/main.typ' | '/other.typ' | '/missing.typ') {
  main = path
}

export function edit(text: '' | 'edited') {
  live = text
}

export function compilerSeesOpenBufferOnlyAtItsPath() {
  const files = [
    { path: '/main.typ', content: 'A', isBinary: false, lastModified: 1 },
    { path: '/other.typ', content: 'B', isBinary: false, lastModified: 1 },
  ]
  const inputs = buildCompileInputs({
    project: { id: 'p', name: 'P', mainFile: main, files, createdAt: 1, updatedAt: 1 },
    currentFilePath: open, liveSource: live,
  })
  const path = main || '/main.typ'
  const expected = path === open ? live : files.find(f => f.path === path)?.content ?? ''
  return inputs.mainPath === path && inputs.mainSource === expected
    && inputs.textFiles.filter(f => f.path === path && f.content === expected).length === 1
    && inputs.extraFiles.length === (path === '/missing.typ' ? 2 : 1)
    && files.every(f => f.path === path || inputs.extraFiles.some(extra =>
      extra.path === f.path && extra.content === (f.path === open ? live : f.content)))
}
