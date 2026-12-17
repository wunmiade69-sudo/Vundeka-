# Project-Wide Diagnostic Budget — 0.10.1-alpha.12

## Goal

Apply a single diagnostic output limit to an entire Vundeka project, not only to each individual source file. A project importing many modules must not multiply the output allowance without bound.

## API

- `compileProject(entryFile, { maxProjectDiagnostics })` controls the aggregate project diagnostic count.
- The default is 500; valid values are integers from 1 through 50,000.
- The existing `maxDiagnostics` option remains the per-source-file lexer/parser recovery limit introduced in alpha.11.
- The project-wide count includes diagnostics from the entry application, imported local source modules, module resolution, and semantic analysis.
- Invalid project limits reject with a `RangeError`.

## Aggregation semantics

- The first `maxProjectDiagnostics` diagnostics are retained in deterministic compiler traversal order.
- Further diagnostics are suppressed and counted.
- A single `VDKC0012` warning summarizes truncation; this summary is additional to the configured diagnostic count.
- Suppressed errors still make the compilation unsuccessful and generated code remains null.
- Compilation continues through imported modules and semantic analysis after the output budget is reached. Valid declarations are retained in the recovered AST.
- The project budget is currently an output/diagnostic retention limit, not a cancellation or CPU budget. Source parsing and module resolution continue so the compiler can produce a useful recovered AST.

## Compatibility

- Single-file `compile()` and parser APIs retain the alpha.11 `maxDiagnostics` behavior.
- `compileProject()` adds the separate `maxProjectDiagnostics` option without changing the meaning of `maxDiagnostics`.
- Existing diagnostic identifiers and legacy PAXI codes are preserved.

## Regression coverage

The project integration suite verifies aggregation across multiple imported modules, inclusion of semantic diagnostics, retention of valid imported components after truncation, invalid limit handling, and the absence of an unnecessary summary when reports remain within budget.

## Scope boundary

The aggregate budget bounds retained diagnostics, not the number of tokens, files, or compiler operations. Independent source-size, module-count, dependency-depth, and execution-time limits remain separate resource-hardening concerns.
