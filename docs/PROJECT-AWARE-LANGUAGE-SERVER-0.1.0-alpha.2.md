# Vundeka Project-Aware Language Server — Alpha 2

The language server now uses Vundeka's Node project compiler when an open `.vdk` or `.paxi` file belongs to a project with a valid `vundeka.json` manifest.

## Project diagnostics

For an open file, the server walks up the directory tree to find the nearest `vundeka.json`, validates the relative entry path, and invokes `compileProject()` for that project.

The compiler accepts a bounded `sourceOverrides` map. The language server supplies the latest open editor buffers as source overrides for files that already exist on disk. The compiler still performs the normal module graph resolution, linking, semantic analysis and code generation checks against the project entry. It is not a second LSP-only parser or semantic checker.

Diagnostics are mapped back to the open document that owns the source file. When an open source file changes, all open documents in the same project are rechecked and republished. When a document closes, its diagnostics are cleared and the remaining open project documents are refreshed. Files outside a discovered project continue to use isolated document compilation.

### Scope boundaries

- The project root is discovered from `vundeka.json`; there is no implicit workspace-wide project guessing.
- Open buffers overlay files already present on disk so the project compiler can still resolve their module paths.
- A brand-new unsaved file that does not exist on disk cannot yet be added to the compiler's project graph. Its owning open document receives isolated diagnostics until the file exists.
- Diagnostics are emitted for the root entry and modules in the resolved project graph. Open files not currently imported by that graph use isolated compilation.
- Project diagnostics are produced by the normal compiler, so module, type, resource-limit and linking diagnostics remain consistent with CLI builds.

## Cross-file navigation

The server indexes declarations in open documents and reads relative named import declarations such as:

```vundeka
import { Label as Badge } from "./components/label"
```

When both importer and imported module are open, it can:
- navigate from the local imported name or its uses to the exported declaration;
- find references in the declaration module, imported name, local alias and alias uses across open documents;
- show the imported declaration on hover;
- offer local imported aliases and exported declarations from open documents in completion.

The existing workspace-symbol query continues to search currently open documents. The simple symbol index currently works from declaration/import syntax and identifier token positions; it is not yet a full semantic symbol graph.

## Remaining editor tooling

This milestone does not add rename, semantic type hovers, formatting, code actions, debugger protocol support, incremental parsing within an open document, project-wide unsaved file creation, or cross-file navigation into unopened files and arbitrary npm packages.

Production JavaScript source maps are still not composed into a complete original `.vdk` instruction-to-source map. Breakpoint mapping and source-map privacy controls remain separate milestones.

## Tests

The LSP suite covers project entry discovery, unsaved root/import overlays, diagnostic attribution to the owning file, diagnostic refresh after edits, cross-file definition/references, aliased imports, completion and imported declaration hover. The compiler module suite separately verifies that `compileProject()` uses unsaved source overrides for both the root entry and imported files.
