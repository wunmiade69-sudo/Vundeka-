import { parse } from './src/parser.js';
import { analyze } from './src/semantic.js';
import { generate } from './src/codegen.js';
import {
  attachSourceContext,
  normalizeCompilerError
} from './src/diagnostics.js';

export function compileProgram(ast, options = {}) {
  try {
    const diagnostics = analyze(ast);
    if (diagnostics.some(item => item.severity === 'error')) {
      return { success: false, ast, diagnostics, code: null };
    }
    return { success: true, ast, diagnostics, code: generate(ast, options) };
  } catch (error) {
    return {
      success: false,
      ast: null,
      diagnostics: [normalizeCompilerError(error, {
        file: options.fileName || options.sourceName,
        sourceText: ast?.sourceText
      })],
      code: null
    };
  }
}

export { tokenize, PaxiSyntaxError, VundekaSyntaxError } from './src/lexer.js';
export { parse, parseModule } from './src/parser.js';
export { analyze } from './src/semantic.js';
export {
  CompilerDiagnosticCode,
  attachSourceContext,
  createCompilerDiagnostic,
  formatCompilerDiagnostic,
  mapLegacyDiagnosticCode,
  normalizeCompilerError
} from './src/diagnostics.js';

export function compile(source, options = {}) {
  try {
    const ast = attachSourceContext(parse(source), {
      name: options.fileName || options.sourceName || '<source>',
      text: source
    });
    return compileProgram(ast, options);
  } catch (error) {
    return {
      success: false,
      ast: null,
      diagnostics: [normalizeCompilerError(error, {
        file: options.fileName || options.sourceName,
        sourceText: source
      })],
      code: null
    };
  }
}
