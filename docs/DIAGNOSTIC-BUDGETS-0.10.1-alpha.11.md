# Bounded Compiler Diagnostics — 0.10.1-alpha.11

## Goal

Keep diagnostics useful and predictable when source contains large numbers of lexical or syntax errors. Recovery must not allocate an unbounded diagnostic list or flood the CLI, and the compiler must still retain recoverable source and continue semantic analysis.

## API

- `tokenizeWithDiagnostics(source, { maxDiagnostics })` accepts an optional diagnostic limit.
- `parseWithDiagnostics(source, { maxDiagnostics, fileName })` and `parseModuleWithDiagnostics(source, { maxDiagnostics, fileName })` use the same limit.
- The default is 100. Valid explicit values are integers from 1 through 10,000.
- Tolerant tokenization returns `diagnosticsTruncated` to indicate that lexical reports were suppressed.
- Parser recovery returns the retained diagnostics and appends one `VDKC0011` warning when the configured limit is exceeded.

## Budget semantics

- Lexical and parser diagnostics share one budget for each parsed source file; the parser does not receive a fresh allowance after lexing.
- `compileProject()` forwards the configured per-file limit to both the application entry file and each imported source module. The current option is per source file, not a single project-wide aggregate.
- At most the configured number of error diagnostics are retained.
- A single summary warning is appended after truncation. It does not consume the error budget.
- Parser recovery and semantic analysis continue after the reporting budget is reached, allowing the recovered AST to retain valid declarations and siblings.
- The result remains unsuccessful whenever errors were encountered. Suppressing diagnostics never turns an invalid program into a successful compilation.
- Invalid limits throw a `RangeError` with the accepted range.
- The strict `tokenize()`, `parse()` and `parseModule()` APIs remain fail-fast and unchanged.

## Regression coverage

The integration suite verifies lexical budget enforcement, parser/lexer budget sharing, recovery of valid later pages after the cap, the stable truncation code, and the absence of unnecessary truncation warnings when all errors fit.

## Scope boundary

This feature bounds diagnostic storage and presentation; it does not impose a source-file size limit or a token-count limit. Those are separate input-resource policies and must be considered independently by project and server tooling.
