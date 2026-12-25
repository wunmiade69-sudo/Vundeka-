# Vundeka Language Server — Safe Rename and Type Hovers (Alpha 3)

Alpha 3 adds conservative symbol rename and AST-backed declared-type hovers to the project-aware language server.

## Safe rename

The server advertises LSP `prepareRename` and `rename` support for uniquely resolved top-level function and component declarations and their currently open named imports.

- Rename uses compiler lexer identifier tokens, not substring replacement. Text inside string literals and comments is not edited.
- Renaming an exported declaration updates its declaration, same-file identifier references and open importers.
- For `import { Label as Badge }`, renaming the exported `Label` updates only the imported name. The local alias `Badge` and its call sites remain unchanged.
- Renaming the local alias `Badge` updates that importer alias and its identifier references without changing the exported declaration.
- The server refuses rename when declarations are duplicated, imports are ambiguous, a local parameter/variable/state/loop binding shadows the name, the target module is not open, or the new name is invalid/colliding.
- The server currently does not edit unopened project files. It does not rename arbitrary object properties, strings, route names, or text-based references.

This is intentionally a conservative rename provider, not a full semantic refactoring engine. If the LSP cannot prove a symbol target and safe set of edits, `prepareRename` returns null or `rename` returns an invalid-params error.

## Type hovers

Hovers use the compiler's parsed module/program declarations and their type annotations. They currently expose:
- Function signatures, including explicitly declared parameter and return types.
- Component signatures and explicitly declared component parameter types.
- Tool signatures and declared parameter/return types.
- Agent input/output contracts.
- App-state annotations and simple primitive literal types.
- Typed function/component parameters when hovering within their body.

If a function has no explicit return annotation, the hover reports `unknown` rather than claiming a complete inferred semantic type. The language server does not yet expose the compiler's full expression-level inferred type environment, union narrowing at an arbitrary cursor position, generic substitutions, or types of all local expressions.

## Existing project-aware behavior

Alpha3 retains alpha2 project compilation with in-memory overlays for open files, per-source diagnostics, and cross-file navigation for currently open relative named imports. Rename and hover resolve those import aliases using the same open-document index.

## Regression coverage

LSP tests cover declaration rename, import-name rename, local alias rename, exclusion of strings/comments, invalid rename positions, imported function signature hovers, typed parameter hovers and nullable app-state type hovers.
