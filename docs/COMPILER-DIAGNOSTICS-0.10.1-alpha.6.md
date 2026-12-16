# Vundeka Compiler Diagnostics — 0.10.1-alpha.6

## Purpose

This milestone introduces the shared diagnostics foundation for Vundeka compiler integrations and developer tools. A diagnostic is structured data, not an unstructured exception string. It has a stable code, severity, message, optional source span, supporting notes, help text and optional machine-applicable fixes.

## Stable diagnostic codes

Use the exported DiagnosticCode constants rather than inventing message-derived identifiers. Codes are part of the developer-facing compatibility contract and must not be renumbered. New codes are added without changing existing values.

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

Severities are error, warning, info and hint.

## Create and format a diagnostic

    import {
      DiagnosticCode, createDiagnostic, formatDiagnostic
    } from "@vundeka/frontend";

    const source = "app Demo {\n  text(customerNmae)\n}";
    const start = source.indexOf("customerNmae");

    const diagnostic = createDiagnostic({
      code: DiagnosticCode.UNKNOWN_IDENTIFIER,
      severity: "error",
      message: "Unknown identifier 'customerNmae'",
      source: { name: "src/main.vdk", text: source },
      range: { start, end: start + "customerNmae".length },
      notes: ["No declaration named 'customerNmae' is visible in this scope."],
      help: "Check the spelling or declare the value before using it.",
      fixes: [{
        range: { start, end: start + "customerNmae".length },
        replacement: "customerName",
        description: "Correct the identifier spelling"
      }]
    });

    console.error(formatDiagnostic(diagnostic));

Source offsets are zero-based, end-exclusive JavaScript UTF-16 string offsets. Report offsets from the tokenizer/parser's original source buffer. The runtime derives one-based line and column values and supports LF, CRLF and CR line endings. A source range requires the matching source text; a diagnostic without a range can still report a global compiler or project error.

## Collect diagnostics without stopping analysis

    import { DiagnosticBag } from "@vundeka/frontend";

    const diagnostics = new DiagnosticBag();
    diagnostics.add(diagnostic);
    diagnostics.extend(otherDiagnostics);

    for (const item of diagnostics.diagnostics) {
      console.log(item.code, item.severity, item.message);
    }

    if (diagnostics.hasErrors) {
      diagnostics.throwIfErrors();
    }

The bag preserves insertion order and exposes immutable snapshots. Warnings and informational messages do not make hasErrors true and are not included in the exception from throwIfErrors(). DiagnosticBag.clear() resets the current collection.

## Suggested fixes

Fixes carry a source range, replacement text and human-readable description. applyDiagnosticFixes(sourceText, diagnostics) applies every fix against one source buffer. It rejects source-buffer mismatches, out-of-bounds edits, overlapping edits and multiple insertions at the same offset. Edits are applied from the end of the source toward the beginning so earlier offsets remain valid.

    import { applyDiagnosticFixes } from "@vundeka/frontend";

    const corrected = applyDiagnosticFixes(source, [diagnostic]);

A fix is a suggestion from compiler tooling, not an automatic edit. The editor or CLI should present it to the developer before applying it.

## Regression and example

The test suite covers stable codes, immutability, LF/CRLF source locations, terminal formatting, source-less diagnostics, warning/error collection, error propagation, non-overlapping fixes, conflicting fixes and invalid inputs.

Run from frontend/:

    npm run check
    npm test
    npm run test:browser

Open frontend/examples/compiler-diagnostics/index.html through a local static server to see a sample diagnostic, its source excerpt and a suggested correction.

## Integration boundary

The repository tracks the historical compiler source chain as compressed baseline and patch artifacts. This alpha introduces the standalone, reusable diagnostic contract in the source-first frontend package, including formatter, collector and code-fix validation. It does not claim that every parser, resolver, type-checker or CLI error site in the historical compiler has already been migrated to emit these records. That call-site migration requires the restored compiler source to become directly editable/testable and is a distinct integration step. Until that work lands, existing compiler errors continue to follow their existing behavior.
