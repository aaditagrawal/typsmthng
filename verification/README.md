# Checking project and editor safety with TLA-ts

Five of seven invariants failed before the fixes. The same models now pass. These are bounded safety checks of specific TypeScript decisions, not a proof of the whole app.

## Reproduce both runs

Use Node 26.15.1 and Bun 1.4.4. In a clean checkout, run the following at `66be418` (before) and at the PR head (after). The first commit exposes the original decisions as pure helpers so TLA-ts can import them without loading React, IndexedDB or CodeMirror. Running the two test files against the original `8ad08c6` application with just the tests copied over also gives the same 16 failures.

```sh
bun install --frozen-lockfile
for f in verification/*.tla.ts; do
  status=0
  npx -y tla@0.0.22 "$f" -frame -strictThrows -continue -noTE || status=$?
  echo "$f: exit $status"
done
bun run test src/test/project-store.test.ts src/test/content-search.test.ts
```

`-continue` prints additional failing states. Look for **all** actions and invariants in each frame and no skipped exports, even on exit 0. All queues drained. Counts are generated / distinct states; depth includes the initial state.

| Model | Before (exit) | After (exit) | Depth |
| --- | ---: | ---: | ---: |
| [Compile inputs](compile.tla.ts) | 217 / 24 (0) | 217 / 24 (0) | 4 |
| [Renames](rename.tla.ts) | 421 / 21 (12) | 421 / 21 (0) | 2 |
| [Save completion](save.tla.ts) | 24 / 19 (12) | 24 / 19 (0) | 5 |
| [Search and jump](search.tla.ts) | 841 / 41 (12) | 736 / 36 (0) | 3 |
| [Two tabs](transactions.tla.ts) | 51 / 25 (0) | 51 / 25 (0) | 4 |

The search graph loses five states because a zero-limit query no longer returns a hit that can be opened. The targeted tests go from 16 failed and 66 passed to 82 passed.

## Counterexamples by source action

The checker prints generated `ProgramCode` coordinates. The links below map action names to the app. The 35 reported states include repeated failures after another step.

### An earlier save cleared a newer edit (`acknowledgesOnlySavedText`, 2 states)

1. `startSave()` captures a synced `/main.typ` containing `draft` and [starts the write](../src/stores/project-store.ts#L1318-L1322).
2. `createAndOpenFile()` [selects `/new.typ`](../src/stores/project-store.ts#L1019-L1023) and [loads an empty, clean buffer](../src/components/editor/typst-editor.tsx#L277-L285).
3. `type("changed")` or `type("draft")` [marks the new buffer dirty](../src/stores/editor-store.ts#L39-L46).
4. `finishSave(true)` found no `/new.typ` in the old snapshot and cleared the dirty flag. The [completion check](../src/lib/project-transaction.ts#L16-L25) now keeps the edit unsaved until a snapshot covers that path and text. The [regression](../src/test/project-store.test.ts#L931) delays the real store's write and checks both the stored files and manual confirmation.

### A file could also be a directory (`preservesFileNamespace`, 8 states)

1. Start with one source and one existing path from a row below.
2. `rename(source, existing)` calls the guard for [file `/a` → `/b`](../src/stores/project-store.ts#L1063) or [folder `/a/` → `/b/`](../src/stores/project-store.ts#L1261). Exact-file checks accepted each pair, leaving one file as another file's parent.

| Source | Existing path, one at a time |
| --- | --- |
| `/a` | `/b/x`, `/b/x/y`, `/b/.folder` |
| `/a/x` | `/b`, `/b/x/y` |
| `/a/x/y` | `/b`, `/b/x` |
| `/a/.folder` | `/b` |

The [guard](../src/lib/paths.ts#L13) checks ancestors in both directions before mutation. The [store tests](../src/test/project-store.test.ts#L384) also cover a legal merge. The model checks all 4 × 5 pairs, including `/b2` as a non-conflicting sibling.

### Search returned the wrong count or position (25 states)

1. [Search](search.tla.ts#L12) for `x` in `prefix + "X\nx"`. Indices 0–4 mean `""`, `a`, `İ`, `😀`, `😀İ`; caps are 0, 1, 2 or 80 (omit the option). Each search uses a fresh file. Optionally [open the first result](../src/components/search/command-search.tsx#L140-L143).
2. `respectsLimit` (10): `search(0…4, 0)` pushed one hit before checking the cap. It failed again after `jumpToFirstHit()`. [Return early](../src/lib/content-search.ts#L56-L58) for nonpositive limits. This is an API edge case; the palette uses the default.
3. `sourceColumn` (12): `search(2 or 4, 1/2/80)` returned column 3 instead of 2, or 4 instead of 3, both before and after the jump. Lowercasing `İ` adds a combining dot. [Map the matched offset back to the original line](../src/lib/content-search.ts#L16-L25).
4. `caretAtMatch` (3): `search(3, 1/2/80)` → `jumpToFirstHit()` used UTF-16 offset 1 instead of 2, inside `😀`. [Convert the source column](../src/lib/content-search.ts#L6-L14) before [dispatching to CodeMirror](../src/lib/editor-jump.ts#L6-L14). The [regressions](../src/test/content-search.test.ts#L42) check the actual selection separately from the displayed column.

## Model boundaries

- Search and rename import the production functions. The models assume canonical paths, an unchanged first line between search and jump, and one-based Unicode code points, not grapheme clusters. They don't explore bulk imports, arbitrary file trees, cache reuse or all Unicode strings.
- Save models one write in one selected project, a completed document swap, two possible edits, and success or failure. It calls the production dirty-state decision. It does not schedule React, debounce timers, conflict recovery or a second write.
- Compile checks [buildCompileInputs](../src/lib/compile-inputs.ts#L45) directly for two stored text files, three open paths, four main settings including missing/unset, and empty or edited text. It checks the main source and extra files, not transformations, binary files, worker scheduling or rendering.
- Two tabs share one legacy or versioned snapshot. Each attempts one save, delete or abort in either order. The model imports [revisionOf](../src/lib/project-transaction.ts#L12) and models [the compare and commit](../src/lib/project-transaction.ts#L36-L47) as atomic, assuming serialized IndexedDB read/write transactions and fresh revisions. [Separate tests](../src/test/project-transaction.test.ts) execute the transaction with fake IndexedDB.
- No fairness, liveness, deadlock or unbounded claims. Terminal states are intentional. The app's other modules are outside these checks.
