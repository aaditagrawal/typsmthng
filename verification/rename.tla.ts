import { renameCollision } from '../src/lib/paths.ts'

// Rename /a (a file or a folder with one descendant) to /b.
let source = ''
let other = ''
let blocked = false

export function rename(
  path: '/a' | '/a/x' | '/a/x/y' | '/a/.folder',
  existing: '/b' | '/b/x' | '/b/x/y' | '/b/.folder' | '/b2',
) {
  source = path
  other = existing
  const files = [{ path }, { path: existing }]
  blocked = path === '/a'
    ? !!renameCollision(files, '/a', '/b')
    : !!renameCollision(files, '/a/', '/b/')
}

export function preservesFileNamespace() {
  if (!source) return true
  const target = source.replace('/a', '/b')
  const conflict = target === other || target.startsWith(other + '/') || other.startsWith(target + '/')
  return blocked === conflict
}
