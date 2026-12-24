# Vundeka editor tooling — alpha 16

## Language Server Protocol

Run the language server from the repository checkout:

\`\`\`sh
node packages/cli/index.mjs language-server
\`\`\`

The server communicates over stdio using Content-Length framed JSON-RPC. It currently supports:
- initialize/shutdown/exit lifecycle;
- open, full-text change and close notifications;
- compiler diagnostics with source ranges and warning/error severity;
- keyword completion;
- keyword hover.

The initial server compiles the open document in isolation. It does not yet resolve unsaved multi-file workspace graphs, provide semantic symbol completion, rename/references, definition navigation, formatting, code actions or debugger protocol support. Incremental document parsing and project-aware diagnostics remain future milestones.

## Production source maps

Production Rollup output now includes an external v3 JavaScript source map alongside app.js. The map is included in the build file manifest and can be loaded by browser developer tools.

The current map describes the generated JavaScript bundle and its generated module inputs. It is not yet a complete source-level map from every generated JavaScript instruction back to original .vdk spans. Direct .vdk breakpoint mapping, compiler source-map composition and source-map privacy controls remain outstanding.

## Verification

The repository test suite includes LSP initialize, diagnostic publishing, full-document changes, keyword completion and hover, plus production source-map manifest/content assertions.
