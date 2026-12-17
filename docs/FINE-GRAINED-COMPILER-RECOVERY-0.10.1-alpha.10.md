# Fine-Grained Compiler Recovery — 0.10.1-alpha.10

## Scope

This milestone extends 0.10.1-alpha.9 recovery from top-level pages/declarations into nested UI child lists and event-handler blocks. It also introduces tolerant lexical analysis for recoverable invalid characters and malformed Unicode escapes.

## Nested parser recovery

- A malformed child is reported at its nearest component child-list boundary.
- The containing component/page is retained when its delimiters remain recoverable.
- Later siblings at the same or shallower indentation are parsed after a malformed child.
- Child lists inside nested components, `if` blocks and `each` blocks use the same recovery path.
- A malformed event handler is isolated so later children of the owning component can still be parsed.
- Brace depth is tracked during synchronization, with line and indentation checks used as conservative sibling boundaries when delimiters are missing.
- Recovery remains bounded: it does not invent AST nodes or silently make a failed compilation successful.

## Tolerant lexical analysis

- `tokenize(source)` remains strict and fail-fast for compatibility.
- `tokenizeWithDiagnostics(source)` returns `{ tokens, diagnostics }`.
- Unexpected unsupported characters are reported and skipped so subsequent tokens remain available.
- Invalid Unicode escapes are reported, replaced with U+FFFD in the recovery token, and lexing continues.
- Unterminated strings/comments are reported at end of input. They cannot reliably resume beyond their end because the lexer has no trustworthy closing boundary.
- Parser recovery APIs use tolerant tokenization and preserve the original source ranges and legacy/stable diagnostic codes.

## Diagnostic guidance

Parser diagnostics can include a help suggestion:
- Common misspellings of an expected keyword suggest the intended keyword.
- Missing closing delimiters at end of input suggest the delimiter to add.
- Invalid values following a comma explain that an expression is missing.

Help text is included in both normalized diagnostic objects and the existing CLI diagnostic renderer.

## Compatibility

- Legacy `parse()`, `parseModule()` and `tokenize()` remain fail-fast.
- New recovery APIs remain `parseWithDiagnostics()`, `parseModuleWithDiagnostics()` and `tokenizeWithDiagnostics()`.
- Syntax or lexical errors always keep compilation unsuccessful and generated code remains null.
- Semantic analysis still runs on recoverable ASTs so independent errors in retained source can be reported.

## Regression coverage

The diagnostics integration suite covers nested children, multiple nested errors, event-handler recovery, unexpected-character recovery, malformed Unicode escape recovery, strict-tokenizer compatibility, keyword suggestions and missing-delimiter guidance.
