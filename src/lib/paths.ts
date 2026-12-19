/** Last path segment, e.g. `/docs/main.typ` → `main.typ`. Returns '' for empty/trailing-slash paths. */
export function basename(path: string): string {
  return path.split('/').pop() ?? ''
}

/** Parent directory without trailing slash, e.g. `/docs/main.typ` → `/docs`. Returns '' when there is no parent. */
export function dirname(path: string): string {
  const idx = path.lastIndexOf('/')
  return idx <= 0 ? '' : path.substring(0, idx)
}

/** Folder renames use slash-terminated prefixes; file renames use exact paths. */
export function renameCollision(files: readonly { path: string }[], from: string, to: string) {
  if (from === to) return
  if (!from.endsWith('/')) return files.some(file => file.path === to) ? to : undefined

  const unaffected = new Set(files.filter(file => !file.path.startsWith(from)).map(file => file.path))
  return files.filter(file => file.path.startsWith(from))
    .map(file => to + file.path.slice(from.length))
    .find(target => unaffected.has(target))
}
