# Compiler Recovery and Error Resilience — 0.10.1-alpha.9

## Goal

The compiler should report more than the first recoverable syntax error and continue examining valid source that follows malformed declarations. This release adds bounded top-level parser recovery while preserving the existing fail-fast parsing APIs.

## Parser API

- `parse(source)` and `parseModule(source)` retain their existing fail-fast contract.
- `parseWithDiagnostics(source, options)` returns `{ ast, diagnostics, success }` for application source.
- `parseModuleWithDiagnostics(source, options)` returns the same shape for module source.
- Both recovery APIs attach file context to diagnostics when `fileName` or `sourceName` is supplied.

## Recovery behavior

The parser synchronizes at safe top-level boundaries:

- In an application body, malformed pages and state declarations are diagnosed and skipped; subsequent pages and states are still parsed.
- In a module, malformed declarations are skipped and subsequent valid component, function and constant declarations are retained.
- A malformed import is diagnosed and the parser attempts to continue at the next import or declaration boundary.
- Synchronization tracks nested braces and has a forward-progress guard to prevent an infinite recovery loop.

The compiler then runs semantic analysis against the recovered AST. This allows unknown identifiers or invalid components in later valid pages to be reported alongside earlier syntax errors. Code generation is withheld whenever parser recovery produced an error, so an incomplete program is never presented as a successful build.

The project compiler applies the same behavior to the entry source and local source modules. The CLI prints each diagnostic with the existing source excerpt, caret, stable VDKC identifier and legacy PAXI identifier.

## Compatibility and scope

- Existing AST shapes are retained for successfully parsed declarations.
- Existing legacy parser APIs remain fail-fast.
- Stable diagnostic codes and legacy code fields are preserved.
- Recovery is intentionally bounded to top-level declarations/pages. A malformed page is discarded as a unit rather than attempting speculative repair of its nested UI tree.
- Lexical tokenization errors remain fail-fast because tokenization must produce a valid token stream before parser synchronization can operate.
- A failed parse always returns a failed compilation and no generated code, even when later valid source was successfully analyzed.

## Regression coverage

The diagnostics integration suite verifies:
1. Multiple malformed pages produce multiple parser diagnostics.
2. Later valid pages remain in the recovered AST.
3. Semantic analysis reports an unknown identifier from a page after malformed pages.
4. `compileProject` preserves those diagnostics and the CLI renders all of them.
5. A malformed module declaration does not prevent a later valid exported component from being resolved and analyzed.
