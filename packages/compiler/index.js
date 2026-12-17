import { parse, parseWithDiagnostics } from './src/parser.js';
import { analyze } from './src/semantic.js';
import { generate } from './src/codegen.js';
export { generateModuleDeclarations } from './src/codegen.js';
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

export { tokenize, tokenizeWithDiagnostics, PaxiSyntaxError, VundekaSyntaxError } from './src/lexer.js';
export { parse, parseModule, parseWithDiagnostics, parseModuleWithDiagnostics } from './src/parser.js';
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
  const parsed = parseWithDiagnostics(source, options);
  if (!parsed.ast) {
    return { success: false, ast: null, diagnostics: parsed.diagnostics, code: null };
  }

  const ast = attachSourceContext(parsed.ast, {
    name: options.fileName || options.sourceName || '<source>',
    text: source
  });
  const result = compileProgram(ast, options);
  if (parsed.diagnostics.length === 0) return result;

  // Semantic analysis still runs against the recovered AST. Code generation
  // is withheld whenever the parser reported an error.
  return {
    ...result,
    success: false,
    diagnostics: [...parsed.diagnostics, ...result.diagnostics],
    code: null
  };
}
