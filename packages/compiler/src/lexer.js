/** Tokenizer for Vundeka source, preserving UTF-16 source offsets. */
import { createCompilerDiagnostic } from './diagnostics.js';

export class VundekaSyntaxError extends Error {
  constructor(message, token, code = 'PAXI1001', sourceText = null) {
    super(message);
    this.name = 'VundekaSyntaxError';
    this.code = code;
    this.legacyCode = code;
    this.line = token?.line ?? 1;
    this.column = token?.column ?? 1;
    this.startOffset = Number.isInteger(token?.startOffset) ? token.startOffset : undefined;
    this.endOffset = Number.isInteger(token?.endOffset) ? token.endOffset : undefined;
    if (typeof sourceText === 'string') {
      this.sourceText = sourceText;
      const normalized = createCompilerDiagnostic({
        severity: 'error',
        code,
        message,
        line: this.line,
        column: this.column,
        startOffset: this.startOffset,
        endOffset: this.endOffset,
        sourceText
      });
      this.diagnostic = normalized.diagnostic;
      this.diagnosticCode = normalized.diagnosticCode;
    }
  }
}

const DEFAULT_MAX_DIAGNOSTICS = 100;
const MAX_DIAGNOSTICS_LIMIT = 10000;

function resolveDiagnosticLimit(options = {}) {
  const limit = options?.maxDiagnostics ?? DEFAULT_MAX_DIAGNOSTICS;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_DIAGNOSTICS_LIMIT) {
    throw new RangeError(`maxDiagnostics must be an integer between 1 and ${MAX_DIAGNOSTICS_LIMIT}`);
  }
  return limit;
}

function tokenizeInternal(source, recover, options = {}) {
  if (typeof source !== 'string') throw new TypeError('Vundeka source must be a string');
  const maxDiagnostics = recover ? resolveDiagnosticLimit(options) : DEFAULT_MAX_DIAGNOSTICS;
  const tokens = [];
  const diagnostics = [];
  let diagnosticsTruncated = false;
  let index = 0;
  let line = 1;
  let column = 1;
  const peek = (offset = 0) => source[index + offset];
  const advance = () => {
    const char = source[index++];
    if (char === '\n') { line += 1; column = 1; }
    else column += 1;
    return char;
  };
  const push = (type, value, startLine, startColumn, startOffset) =>
    tokens.push({ type, value, line: startLine, column: startColumn, startOffset, endOffset: index });
  const report = (message, token) => {
    if (recover && diagnostics.length >= maxDiagnostics) {
      diagnosticsTruncated = true;
      return;
    }
    const error = new VundekaSyntaxError(message, token, 'PAXI1001', source);
    if (!recover) throw error;
    diagnostics.push(createCompilerDiagnostic({
      code: error.code,
      message: error.message,
      line: error.line,
      column: error.column,
      startOffset: error.startOffset,
      endOffset: error.endOffset,
      sourceText: source
    }));
  };

  while (index < source.length) {
    const char = peek();
    if (/\s/.test(char)) { advance(); continue; }
    if (char === '/' && peek(1) === '/') {
      while (index < source.length && advance() !== '\n') { /* skip line comment */ }
      continue;
    }
    if (char === '/' && peek(1) === '*') {
      const start = { line, column, startOffset: index };
      advance(); advance();
      let closed = false;
      while (index < source.length) {
        if (peek() === '*' && peek(1) === '/') { advance(); advance(); closed = true; break; }
        advance();
      }
      if (!closed) {
        report('Unterminated block comment', { ...start, endOffset: index });
        break;
      }
      continue;
    }

    const startLine = line;
    const startColumn = column;
    const startOffset = index;
    if (/[A-Za-z_]/.test(char)) {
      let value = '';
      while (/[A-Za-z0-9_]/.test(peek() || '')) value += advance();
      push('identifier', value, startLine, startColumn, startOffset);
      continue;
    }
    if (/[0-9]/.test(char)) {
      let value = '';
      while (/[0-9]/.test(peek() || '')) value += advance();
      if (peek() === '.' && /[0-9]/.test(peek(1) || '')) {
        value += advance();
        while (/[0-9]/.test(peek() || '')) value += advance();
      }
      push('number', Number(value), startLine, startColumn, startOffset);
      continue;
    }
    if (char === '"' || char === "'") {
      const quote = advance();
      let value = '';
      let closed = false;
      while (index < source.length) {
        const next = advance();
        if (next === quote) { closed = true; break; }
        if (next === '\\') {
          if (index >= source.length) break;
          const escapeStart = index;
          const escaped = advance();
          const escapes = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '\\': '\\', '"': '"', "'": "'" };
          if (escaped === 'u') {
            const hex = source.slice(index, index + 4);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
              report(
                'Invalid Unicode escape',
                { line, column: Math.max(1, column - 2), startOffset: escapeStart - 1, endOffset: Math.min(source.length, index + 4) }
              );
              value += '\uFFFD';
              let consumed = 0;
              while (consumed < 4 && /[0-9a-fA-F]/.test(peek() || '')) {
                advance();
                consumed += 1;
              }
            } else {
              for (let i = 0; i < 4; i += 1) advance();
              value += String.fromCharCode(parseInt(hex, 16));
            }
          } else value += escapes[escaped] ?? escaped;
        } else value += next;
      }
      if (!closed) {
        report(
          'Unterminated string literal',
          { line: startLine, column: startColumn, startOffset, endOffset: index }
        );
      }
      push('string', value, startLine, startColumn, startOffset);
      continue;
    }
    const pair = source.slice(index, index + 2);
    if (['==', '!=', '<=', '>=', '&&', '||'].includes(pair)) {
      advance(); advance();
      push('operator', pair, startLine, startColumn, startOffset);
      continue;
    }
    if ('+-*/%<>!'.includes(char)) {
      push('operator', advance(), startLine, startColumn, startOffset);
      continue;
    }
    if ('{}(),:[]=.?|;'.includes(char)) {
      push(char, advance(), startLine, startColumn, startOffset);
      continue;
    }
    report(
      'Unexpected character ' + JSON.stringify(char),
      { line, column, startOffset, endOffset: index + 1 }
    );
    // Recovery mode discards just the unsupported character and resumes
    // lexing; strict mode has already thrown from report().
    advance();
  }

  tokens.push({ type: 'eof', value: '', line, column, startOffset: index, endOffset: index });
  return { tokens, diagnostics, diagnosticsTruncated };
}

/** Strict tokenizer retained for callers that rely on fail-fast behavior. */
export function tokenize(source) {
  return tokenizeInternal(source, false).tokens;
}

/**
 * Tolerant tokenizer used by compiler recovery APIs. Invalid characters and
 * malformed escapes are diagnosed and skipped/replaced so later tokens can
 * still be parsed. Unterminated comments/strings are reported at end of input.
 */
export function tokenizeWithDiagnostics(source, options = {}) {
  return tokenizeInternal(source, true, options);
}

// Compatibility export for projects created with the earlier PAXI prototype.
export { VundekaSyntaxError as PaxiSyntaxError };
