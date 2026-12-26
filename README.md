# typsmthng

A browser-native Typst editor with live preview, local-first project storage, and offline/PWA support.

## Why?
OpenAI bought Crixet recently, and rebranded it to Prism (which also collides with something I started, https://theprism.fyi in branding) and I was already a tad irked by the bloated Java-esque syntax heaviness of the LaTeX ecosystem for text, as much as I like it for formulaic presentation.

I had given Typst a try throughout the years, and even though I did not like the UX of their web editor, I really like the syntax and bundling. Now, they seem to have VSCode tooling, but I'm a Zed user. And I'd like this to be a tool anyone can use, so a web, local-only solution made the most sense.

## Features

- Live Typst compilation to SVG preview (WebAssembly, fully in-browser)
- Multi-file projects with file tree operations (create, rename, move, delete)
- Local persistence with IndexedDB
- Project import/export as `.zip`
- PDF export
- Vim mode, theme switching, and editor preferences (for the nerds)
- PWA installability (because mobile users need good support too) 

## Optional AI editing

Enable **AI Editing** in Settings and choose a trusted OpenAI-compatible or Anthropic-compatible endpoint, model and key. Use HTTPS or a loopback server such as `http://localhost:11434`. Your server must allow browser requests from the editor’s origin. Test connection sends a short probe without document content.

Press Cmd+I or Ctrl+I with a selection to replace it, or without a selection to insert at the cursor. Generate sends your instruction and the selection to the displayed provider. Per-request context sharing is off by default. Turning it on adds the current path, up to 6,000 characters on either side, 50 file paths and 10 diagnostics. A provider may retain what you send. The key stays in this tab unless you explicitly save it in this browser’s IndexedDB.

Use Escape to stop a request or reject a suggestion. Review changes before accepting with Cmd+Enter or Ctrl+Enter. A changed document invalidates the suggestion.

## Screenshots

Home (desktop):

![typsmthng desktop home](docs/screenshots/app-desktop.png)

Editor + live preview (desktop):

![typsmthng editor and live preview desktop](docs/screenshots/editor-preview-desktop.png)

## Tech Stack

- React 19 + TypeScript
- Vite 8
- CodeMirror 6
- Zustand
- Typst WASM toolchain via `@myriaddreamin/typst.ts`
- Vitest + Testing Library

## Getting Started

### Prerequisites

- Bun `1.3+`
- Node.js `22.23.4+`, `24.22.1+` or `26.12.1+` on the corresponding major release

### Install

```bash
bun install
```

### Run locally

```bash
bun run dev
```

Open the URL printed by Vite (typically `http://localhost:5173`).

## Scripts

- `bun run dev` - start development server
- `bun run build` - type-check and create production build
- `bun run build:budget` - build and enforce initial JS preload budget
- `bun run preview` - preview production build locally
- `bun run lint` - run ESLint
- `bun run test` - run Vitest once
- `bun run test:watch` - run Vitest in watch mode

## Project Structure

- `src/components/` - UI components (editor, preview, layout, sidebar, settings)
- `src/stores/` - Zustand state stores
- `src/lib/` - compiler integration, project I/O, keybindings, helpers
- `src/test/` - unit/integration tests
- `public/` - static assets and PWA icons

## Build Output Notes

The app bundles Typst WASM artifacts, so production output includes large `.wasm` assets. This is expected for in-browser compilation.

The local compiler is 24.57 MB uncompressed. Every production build checks its
size, bindings, and hash, and keeps it out of the home service worker precache.
See [compiler measurements and rebuild instructions](docs/compiler-performance.md).

## Contributing

1. Create a feature branch.
2. Make your changes.
3. Run:

```bash
bun run lint
bun run test
bun run build
```

4. Open a pull request. **(If you're vibecoding, kindly include your prompt as well.)**

## License

No license file is currently included in this repository.
