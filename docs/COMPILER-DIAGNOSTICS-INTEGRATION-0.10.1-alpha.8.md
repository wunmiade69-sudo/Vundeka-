# Vundeka Compiler Diagnostics Integration — 0.10.1-alpha.8

## Outcome

The compiler now emits the stable VDKC diagnostic contract introduced in 0.10.1-alpha.6 from the real compiler and CLI error paths:

- Lexer and parser syntax failures.
- Semantic analysis failures.
- Local module, package and export resolution failures.
- CLI check and build diagnostic output.

The diagnostics contract is implemented in packages/compiler/src/diagnostics.js. The browser frontend diagnostics module remains independent; compiler consumers do not need to load browser runtime code to inspect or format a compiler diagnostic.

## Stable diagnostic codes

| Code | Meaning |
|---|---|
| VDKC0001 | Unexpected token |
| VDKC0002 | Expected token |
| VDKC0003 | Invalid expression |
| VDKC0004 | Unknown identifier |
| VDKC0005 | Duplicate declaration |
| VDKC0006 | Unresolved module |
| VDKC0007 | Missing export |
| VDKC0008 | Type mismatch |
| VDKC0009 | Invalid component |
| VDKC0010 | Invalid control flow |
| VDKC9999 | Internal compiler error |

Existing PAXI codes are mapped to these stable categories. The mapping function is exported as mapLegacyDiagnosticCode() and existing code identifiers are not renumbered.

## Compatibility during migration

For compatibility, the top-level .code field remains the legacy PAXI identifier when the originating compiler path had one. The stable identifier is available as both .diagnosticCode and .diagnostic.code.

A compiler diagnostic therefore has this general shape:

~~~js
{
  severity: "error",
  code: "PAXI2028",             // compatibility field
  legacyCode: "PAXI2028",
  diagnosticCode: "VDKC0004",  // stable diagnostic code
  message: "Unknown variable ...",
  line: 3,
  column: 18,
  file: "src/main.vdk",
  diagnostic: {
    code: "VDKC0004",
    severity: "error",
    message: "Unknown variable ...",
    source: { name: "src/main.vdk", text: "..." },
    range: { start: 54, end: 66 },
    location: {
      start: { offset: 54, line: 3, column: 18 },
      end: { offset: 66, line: 3, column: 30 }
    },
    notes: [],
    help: null,
    fixes: []
  }
}
~~~

The nested diagnostic follows the stable structured contract. Offsets are zero-based, end-exclusive JavaScript UTF-16 string offsets. Line and column values are one-based. Lexer tokens and identifier expressions retain exact offsets; for compiler nodes without a token span, the compiler derives a safe source position from their recorded line and column.

## Compiler API

~~~js
import {
  compile,
  CompilerDiagnosticCode,
  formatCompilerDiagnostic
} from "./packages/compiler/index.js";

const result = compile(source, { fileName: "src/main.vdk" });

if (!result.success) {
  for (const diagnostic of result.diagnostics) {
    console.error(diagnostic.diagnosticCode);
    console.error(formatCompilerDiagnostic(diagnostic));
  }
}
~~~

The Node project compiler applies the same normalization to module resolution and semantic diagnostics. Imported module errors retain the originating module path and source buffer.

## CLI

The vundeka check and vundeka build commands now display stable VDKC identifiers, the source excerpt and a caret location. The output also includes the legacy PAXI identifier while compatibility migration is in progress.

## Regression coverage

The diagnostic integration suite verifies:

- Lexical errors, exact token ranges and VDKC0001.
- Parser errors, expected-token mapping and VDKC0002.
- Unknown identifiers with exact identifier spans and VDKC0004.
- Duplicate declarations with VDKC0005.
- Unresolved modules with VDKC0006.
- Missing exports with VDKC0007.
- CLI rendering of stable codes, source excerpts, carets and legacy codes.

Run all compiler and project integration tests from the repository root:

~~~sh
npm test
node packages/cli/index.mjs --help
npm run vundeka:check:modules
npm run vundeka:check:std
(cd examples/auth-data && node ../../packages/cli/index.mjs check)
~~~

## Scope boundary

This milestone integrates the existing stable categories throughout the current compiler pipeline. It does not introduce new language syntax, static type inference, multi-error parser recovery, automatic quick-fix application or an editor/LSP server. Diagnostics continue to fail compilation for errors; the structured shape creates a stable basis for future warnings, hints, fixes and editor tooling.
