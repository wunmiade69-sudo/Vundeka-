# Vundeka source modules — 0.6.4 alpha

This release introduces a **local source-module system for reusable components**. It is the first step toward the future standard library and package ecosystem; it is not yet a package manager or registry.

## Import syntax

The application entry file keeps its UI runtime import and may import named components from other Vundeka source files:

```vundeka
import UI from "vundeka/ui"
import { ProductCard, StatusBadge as Badge } from "./components/catalog.vdk"

app Store {
  page Home {
    ProductCard("Starter", "A reusable product card")
    Badge("Available")
  }
}
```

A source module exports component declarations explicitly:

```vundeka
export component ProductCard(title, description) {
  card {
    heading(title, level: 2)
    text(description)
    StatusBadge("Featured")
  }
}

export component StatusBadge(label) {
  badge(label, tone: "success")
}
```

A module may also declare private components with `component Name(...)`. Private components can be used inside that module but cannot be imported by another file. A module can import named components from another local module, so dependencies may be nested.

## Resolution rules

- Module specifiers must be relative paths beginning with `./` or `../`.
- Vundeka source files use `.vdk`. The legacy `.paxi` extension is still accepted for compatibility.
- The extension may be omitted. Resolution tries `.vdk` first and then `.paxi`.
- Explicit `.vdk` and `.paxi` paths are supported. JavaScript, JSON, directories and URL imports are not part of this release.
- The CLI project root is the current working directory. Resolved modules must remain inside that root, including after symbolic links are resolved.
- An imported module contains imports and component declarations; the entry file is the file that declares the application with `app Name { ... }`.
- Every imported component must be exported with `export component` and imported by its exact exported name. Aliases use `as`.
- Import names and aliases must follow the uppercase component naming convention. Duplicate names and aliases are rejected.
- Cyclic module dependencies are rejected with a diagnostic.
- Module declarations are combined at compile time and emitted as regular JavaScript component functions. A module is compiled once per project build, even when multiple files import it.

## CLI

Run commands from the project root. A `vundeka.json` manifest can declare the entry so the file argument may be omitted:

```json
{
  "name": "storefront",
  "version": "0.1.0",
  "language": "vundeka",
  "entry": "src/main.vdk"
}
```

```bash
vundeka check
vundeka build --out dist/main.js
```

You can still pass a source file explicitly: `vundeka check src/main.vdk`. The current manifest validates the app entry and project identity; dependency declarations and package installation are not supported in this release.

The old `.paxi` files and `paxi/ui` or `paxi/http` runtime import paths remain accepted while existing projects migrate. New projects should use `.vdk` and `vundeka/*` names.

## Compiler API boundary

`packages/compiler/index.js` remains the portable, single-source compiler. Filesystem-based project resolution is exposed separately from `packages/compiler/node.js` as `compileProject(entryFile, { rootDir })`. This keeps Node filesystem access out of the portable compiler entry point. The CLI uses the Node project compiler.

## Diagnostics added in 0.6.4

| Code | Meaning |
|---|---|
| `PAXI3001` | General module-resolution or filesystem failure |
| `PAXI3002` | Application entry file is outside the configured project root |
| `PAXI3003` | Unsupported or invalid module specifier |
| `PAXI3004` | Module path escapes the project root |
| `PAXI3005` | Module file cannot be resolved |
| `PAXI3006` | Circular dependency |
| `PAXI3007` | Duplicate component declaration in one module |
| `PAXI3008` | Duplicate export |
| `PAXI3009` | Default import from a Vundeka source module |
| `PAXI3010` | Imported name conflicts with an existing name |
| `PAXI3011` | Requested component is not exported |
| `PAXI3012` | Internal generated-name collision |
| `PAXI3013` | Invalid or reserved module component name |

## Not included yet

This milestone does not provide general function/value exports, wildcard imports, default exports, re-exports, package-name imports, third-party JavaScript imports, dependency installation, lockfiles, package publishing or a remote registry. Those features require separately specified compatibility, versioning and supply-chain controls. They are not implied by the local module compiler.
