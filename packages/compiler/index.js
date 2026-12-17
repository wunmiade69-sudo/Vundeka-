import { parse } from './src/parser.js';
import { analyze } from './src/semantic.js';
import { generate } from './src/codegen.js';

export function compileProgram(ast, options = {}) {
  try {
    const diagnostics = analyze(ast);
    if (diagnostics.some(item => item.severity === 'error')) return { success: false, ast, diagnostics, code: null };
    return { success: true, ast, diagnostics, code: generate(ast, options) };
  } catch (error) {
    return {
      success: false,
      ast: null,
      diagnostics: [{ severity: 'error', code: error.code || 'PAXI9000', message: error.message, line: error.line || 1, column: error.column || 1 }],
      code: null
    };
  }
}

export { tokenize, PaxiSyntaxError } from './src/lexer.js';
export { parse, parseModule } from './src/parser.js';
export { analyze } from './src/semantic.js';

export function compile(source, options = {}) {
  try { return compileProgram(parse(source), options); }
  catch (error) {
    return { success: false, ast: null, diagnostics: [{ severity: 'error', code: error.code || 'PAXI9000', message: error.message, line: error.line || 1, column: error.column || 1 }], code: null };
  }
}
