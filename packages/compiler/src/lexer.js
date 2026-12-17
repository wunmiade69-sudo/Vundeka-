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

export function tokenize(source) {
  if (typeof source !== 'string') throw new TypeError('Vundeka source must be a string');
  const tokens = [];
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
      if (!closed) throw new VundekaSyntaxError(
        'Unterminated block comment',
        { ...start, endOffset: index },
        'PAXI1001',
        source
      );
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
              throw new VundekaSyntaxError(
                'Invalid Unicode escape',
                { line, column: Math.max(1, column - 1), startOffset: escapeStart - 1, endOffset: Math.min(source.length, index + 4) },
                'PAXI1001',
                source
              );
            }
            for (let i = 0; i < 4; i++) advance();
            value += String.fromCharCode(parseInt(hex, 16));
          } else value += escapes[escaped] ?? escaped;
        } else value += next;
      }
      if (!closed) throw new VundekaSyntaxError(
        'Unterminated string literal',
        { line: startLine, column: startColumn, startOffset, endOffset: index },
        'PAXI1001',
        source
      );
      push('string', value, startLine, startColumn, startOffset);
      continue;
    }
    if ('{}(),:[]=.'.includes(char)) {
      push(char, advance(), startLine, startColumn, startOffset);
      continue;
    }
    throw new VundekaSyntaxError(
      `Unexpected character ${JSON.stringify(char)}`,
      { line, column, startOffset, endOffset: index + 1 },
      'PAXI1001',
      source
    );
  }
  tokens.push({ type: 'eof', value: '', line, column, startOffset: index, endOffset: index });
  return tokens;
}

// Compatibility export for projects created with the earlier PAXI prototype.
export { VundekaSyntaxError as PaxiSyntaxError };
