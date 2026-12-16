const SEVERITIES = Object.freeze(["error", "warning", "info", "hint"]);

export const DiagnosticSeverity = Object.freeze({
  ERROR: "error",
  WARNING: "warning",
  INFO: "info",
  HINT: "hint"
});

/**
 * Stable Vundeka compiler diagnostic identifiers.
 * Codes are part of the developer-facing contract and must not be renumbered.
 */
export const DiagnosticCode = Object.freeze({
  UNEXPECTED_TOKEN: "VDKC0001",
  EXPECTED_TOKEN: "VDKC0002",
  INVALID_EXPRESSION: "VDKC0003",
  UNKNOWN_IDENTIFIER: "VDKC0004",
  DUPLICATE_DECLARATION: "VDKC0005",
  UNRESOLVED_MODULE: "VDKC0006",
  MISSING_EXPORT: "VDKC0007",
  TYPE_MISMATCH: "VDKC0008",
  INVALID_COMPONENT: "VDKC0009",
  INVALID_CONTROL_FLOW: "VDKC0010",
  INTERNAL_COMPILER_ERROR: "VDKC9999"
});

function assertObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(label + " must be an object");
  }
}

function normalizeSource(source) {
  if (source === undefined || source === null) return null;
  assertObject(source, "Diagnostic source");
  if (typeof source.text !== "string") {
    throw new TypeError("Diagnostic source.text must be a string");
  }
  const name = source.name === undefined ? "<source>" : source.name;
  if (typeof name !== "string" || !name.trim()) {
    throw new TypeError("Diagnostic source.name must be a non-empty string");
  }
  return Object.freeze({ name, text: source.text });
}

function normalizeRange(range, source) {
  if (range === undefined || range === null) return null;
  assertObject(range, "Diagnostic range");
  const { start, end } = range;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) {
    throw new RangeError("Diagnostic range must use non-negative integer offsets with end >= start");
  }
  if (!source) throw new TypeError("A diagnostic range requires source text");
  if (end > source.text.length) {
    throw new RangeError("Diagnostic range extends beyond the source text");
  }
  return Object.freeze({ start, end });
}

function locate(text, offset) {
  let line = 1;
  let lineStart = 0;
  for (let index = 0; index < offset; index += 1) {
    const character = text[index];
    if (character === "\r") {
      if (text[index + 1] === "\n") index += 1;
      line += 1;
      lineStart = index + 1;
    } else if (character === "\n") {
      line += 1;
      lineStart = index + 1;
    }
  }
  return Object.freeze({
    offset,
    line,
    column: offset - lineStart + 1
  });
}

function normalizeNotes(notes) {
  if (notes === undefined) return Object.freeze([]);
  if (!Array.isArray(notes)) throw new TypeError("Diagnostic notes must be an array");
  return Object.freeze(notes.map(note => {
    if (typeof note !== "string" || !note.trim()) {
      throw new TypeError("Each diagnostic note must be a non-empty string");
    }
    return note;
  }));
}

function normalizeFixes(fixes, source) {
  if (fixes === undefined) return Object.freeze([]);
  if (!Array.isArray(fixes)) throw new TypeError("Diagnostic fixes must be an array");
  return Object.freeze(fixes.map(fix => {
    assertObject(fix, "Diagnostic fix");
    const range = normalizeRange(fix.range, source);
    if (!range) throw new TypeError("A diagnostic fix requires a source range");
    if (typeof fix.replacement !== "string") {
      throw new TypeError("Diagnostic fix replacement must be a string");
    }
    const description = fix.description ?? "Apply suggested fix";
    if (typeof description !== "string" || !description.trim()) {
      throw new TypeError("Diagnostic fix description must be a non-empty string");
    }
    return Object.freeze({ range, replacement: fix.replacement, description });
  }));
}

export function createDiagnostic({
  code,
  severity = DiagnosticSeverity.ERROR,
  message,
  source: sourceInput,
  range: rangeInput,
  notes,
  help,
  fixes
} = {}) {
  if (typeof code !== "string" || !/^VDK[A-Z]\d{4}$/.test(code)) {
    throw new TypeError("Diagnostic code must use a stable VDKx0000 identifier");
  }
  if (!SEVERITIES.includes(severity)) {
    throw new TypeError("Diagnostic severity must be error, warning, info, or hint");
  }
  if (typeof message !== "string" || !message.trim()) {
    throw new TypeError("Diagnostic message must be a non-empty string");
  }
  if (help !== undefined && (typeof help !== "string" || !help.trim())) {
    throw new TypeError("Diagnostic help must be a non-empty string when provided");
  }

  const source = normalizeSource(sourceInput);
  const range = normalizeRange(rangeInput, source);
  const location = range ? Object.freeze({
    start: locate(source.text, range.start),
    end: locate(source.text, range.end)
  }) : null;

  return Object.freeze({
    code,
    severity,
    message,
    source,
    range,
    location,
    notes: normalizeNotes(notes),
    help: help ?? null,
    fixes: normalizeFixes(fixes, source)
  });
}

export function isDiagnostic(value) {
  return Boolean(value && typeof value === "object" &&
    typeof value.code === "string" && /^VDK[A-Z]\d{4}$/.test(value.code) &&
    SEVERITIES.includes(value.severity) && typeof value.message === "string" &&
    Array.isArray(value.notes) && Array.isArray(value.fixes));
}

function assertDiagnostic(value) {
  if (!isDiagnostic(value)) throw new TypeError("Expected a Vundeka diagnostic");
}

function sourceLine(text, lineNumber) {
  const lines = text.split(/\r\n|\r|\n/);
  return lines[lineNumber - 1] ?? "";
}

export function formatDiagnostic(diagnostic) {
  assertDiagnostic(diagnostic);
  const lines = [
    diagnostic.severity + "[" + diagnostic.code + "]: " + diagnostic.message
  ];

  if (diagnostic.source && diagnostic.location) {
    const location = diagnostic.location.start;
    const lineText = sourceLine(diagnostic.source.text, location.line);
    const lineLabel = String(location.line);
    const gutterWidth = lineLabel.length;
    const end = diagnostic.location.end;
    const markerLength = end.line === location.line
      ? Math.max(1, end.column - location.column)
      : Math.max(1, lineText.length - location.column + 2);
    lines.push(" " + "--> " + diagnostic.source.name + ":" +
      location.line + ":" + location.column);
    lines.push(" ".repeat(gutterWidth + 1) + "|");
    lines.push(" " + lineLabel.padStart(gutterWidth) + " | " + lineText);
    lines.push(" ".repeat(gutterWidth + 1) + "| " +
      " ".repeat(Math.max(0, location.column - 1)) +
      "^".repeat(Math.min(markerLength, Math.max(1, lineText.length - location.column + 2))));
  } else if (diagnostic.source) {
    lines.push(" " + "--> " + diagnostic.source.name);
  }

  for (const note of diagnostic.notes) lines.push(" = note: " + note);
  if (diagnostic.help) lines.push(" = help: " + diagnostic.help);
  for (const fix of diagnostic.fixes) {
    lines.push(" = fix: " + fix.description);
  }
  return lines.join("\n");
}

export function formatDiagnostics(diagnostics) {
  if (!Array.isArray(diagnostics)) {
    throw new TypeError("formatDiagnostics requires an array");
  }
  return diagnostics.map(formatDiagnostic).join("\n\n");
}

export class VundekaDiagnosticError extends Error {
  constructor(diagnostics) {
    if (!Array.isArray(diagnostics) || diagnostics.length === 0) {
      throw new TypeError("VundekaDiagnosticError requires at least one diagnostic");
    }
    diagnostics.forEach(assertDiagnostic);
    super(formatDiagnostics(diagnostics));
    this.name = "VundekaDiagnosticError";
    this.diagnostics = Object.freeze([...diagnostics]);
  }
}

export class DiagnosticBag {
  #items = [];

  add(diagnostic) {
    assertDiagnostic(diagnostic);
    this.#items.push(diagnostic);
    return diagnostic;
  }

  extend(diagnostics) {
    if (!Array.isArray(diagnostics)) {
      throw new TypeError("DiagnosticBag.extend requires an array");
    }
    diagnostics.forEach(diagnostic => this.add(diagnostic));
    return this;
  }

  get diagnostics() {
    return Object.freeze([...this.#items]);
  }

  get errorCount() {
    return this.#items.filter(item => item.severity === DiagnosticSeverity.ERROR).length;
  }

  get warningCount() {
    return this.#items.filter(item => item.severity === DiagnosticSeverity.WARNING).length;
  }

  get hasErrors() {
    return this.errorCount > 0;
  }

  clear() {
    this.#items.length = 0;
  }

  throwIfErrors() {
    const errors = this.#items.filter(item => item.severity === DiagnosticSeverity.ERROR);
    if (errors.length) throw new VundekaDiagnosticError(errors);
  }
}

export function applyDiagnosticFixes(sourceText, diagnostics) {
  if (typeof sourceText !== "string") {
    throw new TypeError("Source text must be a string");
  }
  if (!Array.isArray(diagnostics)) {
    throw new TypeError("Diagnostics must be an array");
  }

  const edits = [];
  for (const diagnostic of diagnostics) {
    assertDiagnostic(diagnostic);
    if (diagnostic.source && diagnostic.source.text !== sourceText) {
      throw new Error("Diagnostic fix source does not match the supplied source text");
    }
    for (const fix of diagnostic.fixes) {
      const { start, end } = fix.range;
      if (end > sourceText.length) {
        throw new RangeError("Diagnostic fix extends beyond the supplied source text");
      }
      edits.push({ start, end, replacement: fix.replacement, description: fix.description });
    }
  }

  edits.sort((left, right) => left.start - right.start || left.end - right.end);
  for (let index = 1; index < edits.length; index += 1) {
    const previous = edits[index - 1];
    const current = edits[index];
    if (current.start < previous.end || current.start === previous.start) {
      throw new Error("Diagnostic fixes overlap or target the same source position");
    }
  }

  let result = sourceText;
  for (const edit of edits.sort((left, right) => right.start - left.start || right.end - left.end)) {
    result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end);
  }
  return result;
}
