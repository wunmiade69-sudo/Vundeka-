/**
 * Compiler-owned diagnostic compatibility layer.
 *
 * The stable VDKC contract is exposed alongside the historical PAXI code so
 * older tooling can migrate without losing its existing error identifiers.
 */

export const CompilerDiagnosticCode = Object.freeze({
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
  DIAGNOSTIC_LIMIT_REACHED: "VDKC0011",
  PROJECT_DIAGNOSTIC_LIMIT_REACHED: "VDKC0012",
  PROJECT_RESOURCE_LIMIT_EXCEEDED: "VDKC0013",
  INTERNAL_COMPILER_ERROR: "VDKC9999"
});

const DUPLICATE_CODES = new Set([
  "PAXI1004", "PAXI2003", "PAXI2004", "PAXI2026", "PAXI2045",
  "PAXI2061", "PAXI2062", "PAXI2080", "PAXI2082", "PAXI2085",
  "PAXI3007", "PAXI3008", "PAXI3010", "PAXI3012"
]);
const COMPONENT_CODES = new Set([
  "PAXI2001", "PAXI2005", "PAXI2007", "PAXI2008", "PAXI2014",
  "PAXI2052", "PAXI2053", "PAXI2060", "PAXI2065", "PAXI2066", "PAXI2067"
]);
const CONTROL_FLOW_CODES = new Set([
  "PAXI2002", "PAXI2015", "PAXI2039",
  "PAXI2040", "PAXI2046", "PAXI2048",
  "PAXI2054", "PAXI2055", "PAXI2056", "PAXI2057", "PAXI2058",
  "PAXI2063", "PAXI2064", "PAXI2069", "PAXI2070"
]);
const AST_NODE_TYPES = new Set([
  "Program", "Module", "App", "ImportDeclaration", "ComponentDeclaration",
  "FunctionDeclaration", "ConstantDeclaration", "ToolDeclaration", "AgentDeclaration", "StateDeclaration", "Page",
  "Component", "If", "Each", "EventHandler", "IdentifierReference",
  "MemberExpression", "CallExpression", "ObjectLiteral"
]);
const TYPE_CODES = new Set([
  "PAXI2013", "PAXI2016", "PAXI2018", "PAXI2019", "PAXI2020", "PAXI2021",
  "PAXI2022", "PAXI2023", "PAXI2024", "PAXI2031", "PAXI2033",
  "PAXI2034", "PAXI2035", "PAXI2036", "PAXI2037", "PAXI2038",
  "PAXI2041", "PAXI2047", "PAXI2049", "PAXI2050", "PAXI2051",
  "PAXI2089"
]);

export function mapLegacyDiagnosticCode(legacyCode) {
  const code = typeof legacyCode === "string" ? legacyCode : "";
  if (code === "PAXI1001") return CompilerDiagnosticCode.UNEXPECTED_TOKEN;
  if (code === "PAXI1002" || code === "PAXI1010") return CompilerDiagnosticCode.EXPECTED_TOKEN;
  if (code === "PAXI1003") return CompilerDiagnosticCode.INVALID_EXPRESSION;
  if (code === "PAXI2028" || code === "PAXI2086") return CompilerDiagnosticCode.UNKNOWN_IDENTIFIER;
  if (DUPLICATE_CODES.has(code)) return CompilerDiagnosticCode.DUPLICATE_DECLARATION;
  if (code === "PAXI3011" || code === "PAXI2088") return CompilerDiagnosticCode.MISSING_EXPORT;
  if (code === "PAXI3013" || code === "PAXI3016") return CompilerDiagnosticCode.INVALID_EXPRESSION;
  if (code.startsWith("PAXI30")) return CompilerDiagnosticCode.UNRESOLVED_MODULE;
  if (code.startsWith("PAXI9")) return CompilerDiagnosticCode.INTERNAL_COMPILER_ERROR;
  if (COMPONENT_CODES.has(code)) return CompilerDiagnosticCode.INVALID_COMPONENT;
  if (CONTROL_FLOW_CODES.has(code)) return CompilerDiagnosticCode.INVALID_CONTROL_FLOW;
  if (TYPE_CODES.has(code)) return CompilerDiagnosticCode.TYPE_MISMATCH;
  if (code.startsWith("PAXI2")) return CompilerDiagnosticCode.INVALID_EXPRESSION;
  return CompilerDiagnosticCode.INTERNAL_COMPILER_ERROR;
}

function offsetAt(source, line, column) {
  let currentLine = 1;
  let index = 0;
  while (index < source.length && currentLine < line) {
    const char = source[index++];
    if (char === "\r") {
      if (source[index] === "\n") index += 1;
      currentLine += 1;
    } else if (char === "\n") currentLine += 1;
  }
  return Math.min(source.length, index + Math.max(0, column - 1));
}

function locate(source, offset) {
  let line = 1;
  let lineStart = 0;
  for (let index = 0; index < offset; index += 1) {
    const char = source[index];
    if (char === "\r") {
      if (source[index + 1] === "\n") index += 1;
      line += 1;
      lineStart = index + 1;
    } else if (char === "\n") {
      line += 1;
      lineStart = index + 1;
    }
  }
  return Object.freeze({ offset, line, column: offset - lineStart + 1 });
}

/**
 * Attach source context to parsed nodes. The source buffer is shared by
 * reference; it is never copied into generated JavaScript.
 */
export function attachSourceContext(root, { name = "<source>", text: sourceText } = {}) {
  if (typeof sourceText !== "string") return root;
  const seen = new WeakSet();
  const visit = value => {
    if (!value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (AST_NODE_TYPES.has(value.type)) {
      value.sourceText = sourceText;
      value.sourceFile = name;
    }
    for (const child of Object.values(value)) visit(child);
  };
  visit(root);
  return root;
}

export function createCompilerDiagnostic(record = {}, context = {}) {
  const legacyCode = record.legacyCode ??
    (typeof record.code === "string" && record.code.startsWith("PAXI") ? record.code : null);
  const diagnosticCode = record.diagnosticCode ||
    (typeof record.code === "string" && record.code.startsWith("VDKC")
      ? record.code
      : mapLegacyDiagnosticCode(legacyCode));
  const severity = record.severity || "error";
  const message = typeof record.message === "string" ? record.message : "Compiler error";
  const file = record.file || record.sourceFile || context.file || null;
  const sourceText = typeof record.sourceText === "string"
    ? record.sourceText
    : typeof context.sourceText === "string" ? context.sourceText : null;
  const line = Number.isInteger(record.line) && record.line > 0 ? record.line : 1;
  const column = Number.isInteger(record.column) && record.column > 0 ? record.column : 1;

  let range = null;
  let location = null;
  let source = null;
  if (sourceText !== null) {
    const start = Number.isInteger(record.startOffset)
      ? Math.max(0, Math.min(sourceText.length, record.startOffset))
      : offsetAt(sourceText, line, column);
    const requestedEnd = Number.isInteger(record.endOffset) ? record.endOffset : start + 1;
    const end = Math.max(start, Math.min(sourceText.length, requestedEnd));
    range = Object.freeze({ start, end });
    location = Object.freeze({
      start: locate(sourceText, start),
      end: locate(sourceText, end)
    });
    source = Object.freeze({ name: file || context.name || "<source>", text: sourceText });
  }

  const notes = Object.freeze(Array.isArray(record.notes) ? [...record.notes] : []);
  const help = typeof record.help === "string" ? record.help : null;
  const fixes = Object.freeze(Array.isArray(record.fixes) ? [...record.fixes] : []);
  const structured = Object.freeze({
    code: diagnosticCode,
    severity,
    message,
    source,
    range,
    location,
    notes,
    help,
    fixes
  });

  return {
    severity,
    // Keep .code as the original PAXI identifier for backwards compatibility.
    code: legacyCode || diagnosticCode,
    legacyCode,
    diagnosticCode,
    message,
    line: location?.start.line ?? line,
    column: location?.start.column ?? column,
    ...(file ? { file } : {}),
    ...(source ? { source } : {}),
    ...(range ? { range, location, startOffset: range.start, endOffset: range.end } : {}),
    notes,
    help,
    fixes,
    diagnostic: structured
  };
}

export function normalizeCompilerError(error, context = {}) {
  const node = error?.node || null;
  return createCompilerDiagnostic({
    severity: "error",
    code: error?.code || "PAXI9000",
    legacyCode: error?.legacyCode || error?.code || "PAXI9000",
    message: error?.message || "Unknown compiler error",
    line: error?.line ?? node?.line ?? 1,
    column: error?.column ?? node?.column ?? 1,
    file: error?.file || node?.sourceFile || context.file,
    sourceText: error?.sourceText || node?.sourceText || context.sourceText,
    startOffset: error?.startOffset ?? node?.startOffset,
    endOffset: error?.endOffset ?? node?.endOffset,
    notes: error?.notes,
    help: error?.help,
    fixes: error?.fixes
  });
}

/** Render a compiler diagnostic with a source excerpt and caret for terminals. */
export function formatCompilerDiagnostic(item) {
  const diagnostic = item?.diagnostic || item || {};
  const code = diagnostic.code || item?.diagnosticCode || "VDKC9999";
  const severity = diagnostic.severity || item?.severity || "error";
  const message = diagnostic.message || item?.message || "Compiler error";
  const lines = [`${severity}[${code}]: ${message}`];
  const source = diagnostic.source || item?.source;
  const range = diagnostic.range || item?.range;
  if (source && range) {
    const content = source.text;
    const start = Math.max(0, Math.min(content.length, range.start));
    const end = Math.max(start, Math.min(content.length, range.end));
    const location = diagnostic.location?.start || item?.location?.start || locate(content, start);
    let lineStart = start;
    while (lineStart > 0 && content[lineStart - 1] !== "\n" && content[lineStart - 1] !== "\r") lineStart -= 1;
    let lineEnd = start;
    while (lineEnd < content.length && content[lineEnd] !== "\n" && content[lineEnd] !== "\r") lineEnd += 1;
    const lineText = content.slice(lineStart, lineEnd);
    const marker = Math.max(1, start - lineStart + 1);
    const markerLength = Math.max(1, Math.min(80, end > start ? end - start : 1));
    const label = source.name || item?.file || "<source>";
    lines.push(` --> ${label}:${location.line}:${location.column}`);
    lines.push("  |");
    lines.push(`${String(location.line).padStart(2)} | ${lineText}`);
    lines.push(`  | ${" ".repeat(marker - 1)}${"^".repeat(markerLength)}`);
  } else if (item?.file) {
    lines.push(` --> ${item.file}:${item.line || 1}:${item.column || 1}`);
  }
  if (item?.legacyCode || (typeof item?.code === "string" && item.code.startsWith("PAXI"))) {
    lines.push(` = legacy code: ${item.legacyCode || item.code}`);
  }
  for (const note of diagnostic.notes || []) lines.push(` = note: ${note}`);
  if (diagnostic.help) lines.push(` = help: ${diagnostic.help}`);
  return lines.join("\n");
}
