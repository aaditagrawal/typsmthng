import { searchColumnOffset, searchProjectContent } from '../src/lib/content-search.ts'

// Keep non-ASCII text out of trace variables (TLA+ string rendering).
const prefixes = ['', 'a', 'İ', '😀', '😀İ']
let index = -1
let column = 0
let count = 0
let limit = 0
let jumped = false
let offset = 0

export function search(choice: 0 | 1 | 2 | 3 | 4, cap: 0 | 1 | 2 | 80) {
  index = choice
  const before = prefixes[index]
  const file = { path: '/main.typ', content: before + 'X\nx', isBinary: false }
  limit = cap
  const hits = searchProjectContent([file], 'x', cap === 80 ? {} : { limit: cap })
  count = hits.length
  column = hits[0]?.column ?? 0
  jumped = false
  offset = 0
}

export function jumpToFirstHit() {
  if (!count || jumped) return
  jumped = true
  offset = searchColumnOffset(prefixes[index] + 'X', column)
}

export function respectsLimit() {
  return count === Math.min(limit, 2)
}

export function sourceColumn() {
  return count === 0 || column === Array.from(prefixes[index]).length + 1
}

export function caretAtMatch() {
  return !jumped || offset === prefixes[index].length
}
