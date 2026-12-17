/** Tokenizer for the first executable PAXI UI language slice. */
export class VundekaSyntaxError extends Error {
  constructor(message, token, code = 'PAXI1001') {
    super(message);
    this.name = 'VundekaSyntaxError';
    this.code = code;
    this.line = token?.line ?? 1;
    this.column = token?.column ?? 1;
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
  const push = (type, value, startLine, startColumn) => tokens.push({ type, value, line: startLine, column: startColumn });

  while (index < source.length) {
    const char = peek();
    if (/\s/.test(char)) { advance(); continue; }
    if (char === '/' && peek(1) === '/') {
      while (index < source.length && advance() !== '\n') { /* skip line comment */ }
      continue;
    }
    if (char === '/' && peek(1) === '*') {
      const start = { line, column };
      advance(); advance();
      let closed = false;
      while (index < source.length) {
        if (peek() === '*' && peek(1) === '/') { advance(); advance(); closed = true; break; }
        advance();
      }
      if (!closed) throw new VundekaSyntaxError('Unterminated block comment', start);
      continue;
    }

    const startLine = line;
    const startColumn = column;
    if (/[A-Za-z_]/.test(char)) {
      let value = '';
      while (/[A-Za-z0-9_]/.test(peek() || '')) value += advance();
      push('identifier', value, startLine, startColumn);
      continue;
    }
    if (/[0-9]/.test(char)) {
      let value = '';
      while (/[0-9]/.test(peek() || '')) value += advance();
      if (peek() === '.' && /[0-9]/.test(peek(1) || '')) {
        value += advance();
        while (/[0-9]/.test(peek() || '')) value += advance();
      }
      push('number', Number(value), startLine, startColumn);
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
          const escaped = advance();
          const escapes = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '\\': '\\', '"': '"', "'": "'" };
          if (escaped === 'u') {
            const hex = source.slice(index, index + 4);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new VundekaSyntaxError('Invalid Unicode escape', { line, column });
            for (let i = 0; i < 4; i++) advance();
            value += String.fromCharCode(parseInt(hex, 16));
          } else value += escapes[escaped] ?? escaped;
        } else value += next;
      }
      if (!closed) throw new VundekaSyntaxError('Unterminated string literal', { line: startLine, column: startColumn });
      push('string', value, startLine, startColumn);
      continue;
    }
    if ('{}(),:[]=.'.includes(char)) { push(char, advance(), startLine, startColumn); continue; }
    throw new VundekaSyntaxError(`Unexpected character ${JSON.stringify(char)}`, { line, column });
  }
  tokens.push({ type: 'eof', value: '', line, column });
  return tokens;
}

// Compatibility export for projects created with the earlier PAXI prototype.
export { VundekaSyntaxError as PaxiSyntaxError };
