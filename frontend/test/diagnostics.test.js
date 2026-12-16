import test from "node:test";
import assert from "node:assert/strict";
import { DiagnosticCode as RootDiagnosticCode } from "../src/index.js";
import { DiagnosticCode as SubpathDiagnosticCode } from "@vundeka/frontend/diagnostics";
import {
  DiagnosticBag,
  DiagnosticCode,
  DiagnosticSeverity,
  VundekaDiagnosticError,
  applyDiagnosticFixes,
  createDiagnostic,
  formatDiagnostic,
  formatDiagnostics,
  isDiagnostic
} from "../src/diagnostics.js";

test("creates immutable diagnostics with stable codes and one-based source positions", () => {
  const source = "app Demo {\n  let total = 1\n}\n";
  const start = source.indexOf("total");
  const diagnostic = createDiagnostic({
    code: DiagnosticCode.UNEXPECTED_TOKEN,
    severity: DiagnosticSeverity.ERROR,
    message: "Expected a semicolon after this statement",
    source: { name: "src/main.vdk", text: source },
    range: { start, end: start + 5 },
    notes: ["Statements in this block are terminated explicitly."],
    help: "Add a semicolon after the value.",
    fixes: [{
      range: { start: start + 5, end: start + 5 },
      replacement: ";",
      description: "Insert the missing semicolon"
    }]
  });

  assert.equal(isDiagnostic(diagnostic), true);
  assert.equal(diagnostic.location.start.line, 2);
  assert.equal(diagnostic.location.start.column, 7);
  assert.equal(diagnostic.location.end.column, 12);
  assert.equal(Object.isFrozen(diagnostic), true);
  assert.equal(Object.isFrozen(diagnostic.range), true);
  assert.equal(Object.isFrozen(diagnostic.notes), true);
  assert.equal(Object.isFrozen(diagnostic.fixes[0]), true);
});

test("source positions handle CRLF line endings", () => {
  const source = "first\r\nsecond\r\nthird";
  const start = source.indexOf("third");
  const diagnostic = createDiagnostic({
    code: DiagnosticCode.UNKNOWN_IDENTIFIER,
    message: "Unknown identifier",
    source: { name: "example.vdk", text: source },
    range: { start, end: start + 5 }
  });

  assert.deepEqual(diagnostic.location.start, { offset: start, line: 3, column: 1 });
  assert.deepEqual(diagnostic.location.end, { offset: start + 5, line: 3, column: 6 });
});

test("formatted diagnostic includes code, file location, source excerpt, notes and help", () => {
  const source = "app Demo {\n  let count = missing\n}";
  const start = source.indexOf("missing");
  const diagnostic = createDiagnostic({
    code: DiagnosticCode.UNKNOWN_IDENTIFIER,
    message: "Unknown identifier 'missing'",
    source: { name: "src/app.vdk", text: source },
    range: { start, end: start + "missing".length },
    notes: ["No declaration named 'missing' is visible in this scope."],
    help: "Declare the value or import it from another module."
  });

  const output = formatDiagnostic(diagnostic);
  assert.match(output, /error\[VDKC0004\]: Unknown identifier 'missing'/);
  assert.match(output, /src\/app\.vdk:2:15/);
  assert.match(output, /2 \|   let count = missing/);
  assert.match(output, /\^\^\^\^\^\^\^/);
  assert.match(output, /note: No declaration named/);
  assert.match(output, /help: Declare the value/);
});

test("formatter handles diagnostics without source locations", () => {
  const diagnostic = createDiagnostic({
    code: DiagnosticCode.INTERNAL_COMPILER_ERROR,
    severity: DiagnosticSeverity.ERROR,
    message: "Compiler service failed",
    help: "Retry the build and include the diagnostic code in a bug report."
  });
  const output = formatDiagnostic(diagnostic);
  assert.match(output, /error\[VDKC9999\]/);
  assert.match(output, /help: Retry the build/);
  assert.doesNotMatch(output, /-->/);
});

test("DiagnosticBag tracks severity and throws only collected errors", () => {
  const bag = new DiagnosticBag();
  const warning = createDiagnostic({
    code: DiagnosticCode.INVALID_COMPONENT,
    severity: DiagnosticSeverity.WARNING,
    message: "Component is not used"
  });
  const error = createDiagnostic({
    code: DiagnosticCode.TYPE_MISMATCH,
    message: "Expected a number"
  });

  bag.add(warning).extend([error]);
  assert.equal(bag.warningCount, 1);
  assert.equal(bag.errorCount, 1);
  assert.equal(bag.hasErrors, true);
  assert.equal(bag.diagnostics.length, 2);
  assert.throws(() => bag.throwIfErrors(), errorValue => {
    assert.equal(errorValue instanceof VundekaDiagnosticError, true);
    assert.equal(errorValue.diagnostics.length, 1);
    assert.equal(errorValue.diagnostics[0].code, DiagnosticCode.TYPE_MISMATCH);
    return true;
  });

  bag.clear();
  assert.equal(bag.hasErrors, false);
  assert.equal(bag.diagnostics.length, 0);
  assert.doesNotThrow(() => bag.throwIfErrors());
});

test("fixes apply in descending source order and preserve untouched text", () => {
  const source = "let total = count\nprint(total)";
  const first = source.indexOf("count");
  const second = source.indexOf("print");
  const diagnostics = [
    createDiagnostic({
      code: DiagnosticCode.UNKNOWN_IDENTIFIER,
      message: "Unknown identifier",
      source: { name: "main.vdk", text: source },
      range: { start: first, end: first + 5 },
      fixes: [{
        range: { start: first, end: first + 5 },
        replacement: "items.length",
        description: "Use the collection length"
      }]
    }),
    createDiagnostic({
      code: DiagnosticCode.UNEXPECTED_TOKEN,
      message: "Missing statement terminator",
      source: { name: "main.vdk", text: source },
      range: { start: second, end: second },
      fixes: [{
        range: { start: second, end: second },
        replacement: ";\n",
        description: "Separate the statements"
      }]
    })
  ];

  assert.equal(
    applyDiagnosticFixes(source, diagnostics),
    "let total = items.length\n;\nprint(total)"
  );
});

test("fix application rejects overlapping edits and duplicate insertion points", () => {
  const source = "abcdef";
  const diagnostics = [
    createDiagnostic({
      code: DiagnosticCode.UNEXPECTED_TOKEN,
      message: "First edit",
      source: { name: "main.vdk", text: source },
      range: { start: 1, end: 3 },
      fixes: [{ range: { start: 1, end: 4 }, replacement: "x" }]
    }),
    createDiagnostic({
      code: DiagnosticCode.EXPECTED_TOKEN,
      message: "Second edit",
      source: { name: "main.vdk", text: source },
      range: { start: 2, end: 4 },
      fixes: [{ range: { start: 2, end: 5 }, replacement: "y" }]
    })
  ];
  assert.throws(() => applyDiagnosticFixes(source, diagnostics), /overlap/);

  const insertions = [
    createDiagnostic({
      code: DiagnosticCode.UNEXPECTED_TOKEN,
      message: "Insert a",
      source: { name: "main.vdk", text: source },
      range: { start: 2, end: 2 },
      fixes: [{ range: { start: 2, end: 2 }, replacement: "a" }]
    }),
    createDiagnostic({
      code: DiagnosticCode.EXPECTED_TOKEN,
      message: "Insert b",
      source: { name: "main.vdk", text: source },
      range: { start: 2, end: 2 },
      fixes: [{ range: { start: 2, end: 2 }, replacement: "b" }]
    })
  ];
  assert.throws(() => applyDiagnosticFixes(source, insertions), /overlap/);
});

test("fix application rejects diagnostics from a different source buffer", () => {
  const diagnostic = createDiagnostic({
    code: DiagnosticCode.UNKNOWN_IDENTIFIER,
    message: "Unknown name",
    source: { name: "first.vdk", text: "first" },
    range: { start: 0, end: 5 },
    fixes: [{ range: { start: 0, end: 5 }, replacement: "second" }]
  });
  assert.throws(
    () => applyDiagnosticFixes("other", [diagnostic]),
    /does not match/
  );
});

test("diagnostic creation validates codes, severity, source ranges, notes and fixes", () => {
  assert.throws(() => createDiagnostic({ code: "BAD", message: "Bad code" }), /stable VDK/);
  assert.throws(() => createDiagnostic({ code: DiagnosticCode.UNEXPECTED_TOKEN, severity: "fatal", message: "Bad severity" }), /severity/);
  assert.throws(() => createDiagnostic({ code: DiagnosticCode.UNEXPECTED_TOKEN, message: "" }), /message/);
  assert.throws(() => createDiagnostic({
    code: DiagnosticCode.UNEXPECTED_TOKEN,
    message: "Out of bounds",
    source: { name: "main.vdk", text: "abc" },
    range: { start: 0, end: 4 }
  }), /beyond/);
  assert.throws(() => createDiagnostic({
    code: DiagnosticCode.UNEXPECTED_TOKEN,
    message: "Missing source",
    range: { start: 0, end: 1 }
  }), /requires source text/);
  assert.throws(() => createDiagnostic({
    code: DiagnosticCode.UNEXPECTED_TOKEN,
    message: "Bad notes",
    notes: ["good", ""]
  }), /note must be a non-empty string/);
});

test("formatDiagnostics joins multiple diagnostics in stable input order", () => {
  const first = createDiagnostic({
    code: DiagnosticCode.UNEXPECTED_TOKEN,
    message: "First"
  });
  const second = createDiagnostic({
    code: DiagnosticCode.TYPE_MISMATCH,
    severity: DiagnosticSeverity.WARNING,
    message: "Second"
  });
  const output = formatDiagnostics([first, second]);
  assert.ok(output.indexOf("First") < output.indexOf("Second"));
  assert.equal(output.split("\n\n").length, 2);
});

test("diagnostic contract is exported from the package root and diagnostics subpath", () => {
  assert.equal(RootDiagnosticCode.UNKNOWN_IDENTIFIER, DiagnosticCode.UNKNOWN_IDENTIFIER);
  assert.equal(SubpathDiagnosticCode.UNKNOWN_IDENTIFIER, DiagnosticCode.UNKNOWN_IDENTIFIER);
});
