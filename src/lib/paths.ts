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
  const folder = from.endsWith('/')
  const moved = new Set<string>()
  const unchanged = new Set<string>()
  for (const { path } of files) {
    if (folder ? path.startsWith(from) : path === from) moved.add(to + path.slice(from.length))
    else unchanged.add(path)
  }

  // Either side can contain a file where the other needs a directory.
  // Allow folders to merge when their files don't overlap.
  for (const [paths, other] of [[moved, unchanged], [unchanged, moved]]) {
    for (const path of paths) {
      for (let name = path; name; name = dirname(name)) {
        if (other.has(name)) return name
      }
    }
  }
}
