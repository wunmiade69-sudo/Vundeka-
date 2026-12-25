import { tokenize, tokenizeWithDiagnostics, VundekaSyntaxError } from './lexer.js';
import { CompilerDiagnosticCode, createCompilerDiagnostic, normalizeCompilerError } from './diagnostics.js';

const EVENTS = new Set(['onClick', 'onInput', 'onChange', 'onSubmit', 'onKeyDown', 'onKeyUp', 'onFocus', 'onBlur', 'onSelect', 'onCopy', 'onPaste']);
const DEFAULT_MAX_DIAGNOSTICS = 100;
const MAX_DIAGNOSTICS_LIMIT = 10000;
const MAX_TYPE_ANNOTATION_DEPTH = 32;

function resolveDiagnosticLimit(options = {}) {
  const limit = options?.maxDiagnostics ?? DEFAULT_MAX_DIAGNOSTICS;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_DIAGNOSTICS_LIMIT) {
    throw new RangeError(`maxDiagnostics must be an integer between 1 and ${MAX_DIAGNOSTICS_LIMIT}`);
  }
  return limit;
}

function finalizeRecoveryResult(parser, ast, error, maxDiagnostics, source, options = {}) {
  const diagnostics = [...(parser?.diagnostics || [])];
  let truncated = parser?.diagnosticsTruncated === true;

  if (error) {
    if (diagnostics.length < maxDiagnostics) {
      diagnostics.push(normalizeCompilerError(error, {
        file: options?.fileName || options?.sourceName,
        sourceText: source
      }));
    } else {
      truncated = true;
    }
  }

  if (truncated) {
    diagnostics.push(createCompilerDiagnostic({
      code: CompilerDiagnosticCode.DIAGNOSTIC_LIMIT_REACHED,
      severity: 'warning',
      message: `Additional diagnostics were suppressed after reaching maxDiagnostics (${maxDiagnostics}). Increase this option to see more compiler errors.`
    }));
  }

  return {
    ast,
    diagnostics,
    success: !diagnostics.some(item => item.severity === 'error')
  };
}

function parseWithRecovery(source, options = {}, allowModule = false) {
  const maxDiagnostics = resolveDiagnosticLimit(options);
  let parser = null;

  try {
    const lexed = tokenizeWithDiagnostics(source, { maxDiagnostics });
    const fileName = options?.fileName || options?.sourceName || null;
    const lexicalDiagnostics = lexed.diagnostics.map(item => normalizeCompilerError(item, {
      file: fileName,
      sourceText: source
    }));
    parser = new Parser(lexed.tokens, source, {
      recover: true,
      fileName,
      maxDiagnostics,
      diagnostics: lexicalDiagnostics,
      diagnosticsTruncated: lexed.diagnosticsTruncated
    });
    const ast = parser.parseProgram({ allowModule });
    return finalizeRecoveryResult(parser, ast, null, maxDiagnostics, source, options);
  } catch (error) {
    return finalizeRecoveryResult(parser, null, error, maxDiagnostics, source, options);
  }
}

function editDistance(left, right) {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    let diagonal = previous[0];
    previous[0] = row;
    for (let column = 1; column <= right.length; column += 1) {
      const above = previous[column];
      previous[column] = Math.min(
        previous[column] + 1,
        previous[column - 1] + 1,
        diagonal + (left[row - 1] === right[column - 1] ? 0 : 1)
      );
      diagonal = above;
    }
  }
  return previous[right.length];
}

class Parser {
  constructor(tokens, source, options = {}) {
    this.tokens = tokens;
    this.source = source;
    this.current = 0;
    this.recover = options.recover === true;
    this.fileName = options.fileName || options.sourceName || null;
    this.maxDiagnostics = resolveDiagnosticLimit(options);
    this.diagnostics = Array.isArray(options.diagnostics) ? [...options.diagnostics] : [];
    this.diagnosticsTruncated = options.diagnosticsTruncated === true;
  }
  syntaxError(message, token, code, details = {}) {
    const error = new VundekaSyntaxError(message, token, code, this.source);
    if (details.help) error.help = details.help;
    if (details.notes) error.notes = details.notes;
    if (details.fixes) error.fixes = details.fixes;
    return error;
  }
  peek(offset = 0) { return this.tokens[Math.min(this.current + offset, this.tokens.length - 1)]; }
  is(type, value) { const token = this.peek(); return token.type === type && (value === undefined || token.value === value); }
  take() { return this.tokens[this.current++]; }
  match(type, value) { if (!this.is(type, value)) return false; this.take(); return true; }
  expect(type, value, message) {
    if (this.is(type, value)) return this.take();
    const token = this.peek();
    const found = token.type === 'eof' ? 'end of file' : String(token.value);
    let help = null;
    if (value && type === 'identifier' && token.type === 'identifier' && value.length >= 3 &&
        editDistance(found.toLowerCase(), String(value).toLowerCase()) <= 2) {
      help = `Did you mean \`${value}\`?`;
    } else if (token.type === 'eof' && ['}', ')', ']'].includes(type)) {
      help = `Add the missing \`${type}\` before the end of this source or block.`;
    } else if (type === 'identifier' && value === 'from') {
      help = 'After the import name, add the from keyword and a quoted module path.';
    }
    throw this.syntaxError(
      message || `Expected ${value ?? type}, found ${token.type === 'eof' ? 'end of file' : JSON.stringify(token.value)}`,
      token,
      'PAXI1002',
      help ? { help } : {}
    );
  }
  identifier(message) { return this.expect('identifier', undefined, message || 'Expected an identifier').value; }

  recordRecovery(error) {
    if (this.diagnostics.length >= this.maxDiagnostics) {
      this.diagnosticsTruncated = true;
      return;
    }
    this.diagnostics.push(normalizeCompilerError(error, {
      file: this.fileName,
      sourceText: this.source
    }));
  }

  isRecoveryMarker(markers) {
    return this.is('identifier') && markers.has(this.peek().value);
  }

  // Skip the remainder of a malformed top-level construct. Brace depth is
  // measured from the construct's starting token so nested UI blocks are not
  // mistaken for the app/module boundary.
  synchronize(startIndex, markers) {
    let depth = 0;
    for (let index = startIndex; index < this.current; index += 1) {
      const type = this.tokens[index]?.type;
      if (type === '{') depth += 1;
      else if (type === '}') depth = Math.max(0, depth - 1);
    }

    while (!this.is('eof')) {
      if (this.isRecoveryMarker(markers)) return;
      if (this.is('}') && depth === 0) return;

      const token = this.take();
      if (token.type === '{') depth += 1;
      else if (token.type === '}') {
        depth = Math.max(0, depth - 1);
        if (depth === 0) return;
      }
    }
  }

  parseProgram(options = {}) {
    const allowModule = options.allowModule === true;
    const recover = this.recover || options.recover === true;
    const imports = [];
    const headerMarkers = new Set(['import', 'export', 'component', 'function', 'async', 'const', 'tool', 'agent', 'app']);

    while (this.is('identifier', 'import')) {
      const start = this.current;
      try {
        imports.push(this.parseImport());
      } catch (error) {
        if (!recover || !(error instanceof VundekaSyntaxError)) throw error;
        this.recordRecovery(error);
        this.synchronize(start, headerMarkers);
      }
    }

    const components = [];
    const functions = [];
    const constants = [];
    const tools = [];
    const agents = [];
    const declarationMarkers = new Set(['import', 'export', 'component', 'function', 'async', 'const', 'tool', 'agent', 'app']);
    while (this.is('identifier', 'component') || this.is('identifier', 'function') || this.is('identifier', 'async') || this.is('identifier', 'const') || this.is('identifier', 'tool') || this.is('identifier', 'agent') || this.is('identifier', 'export')) {
      const start = this.current;
      try {
        const declaration = this.parseDeclaration();
        if (declaration.type === 'ComponentDeclaration') components.push(declaration);
        else if (declaration.type === 'FunctionDeclaration') functions.push(declaration);
        else if (declaration.type === 'ConstantDeclaration') constants.push(declaration);
        else if (declaration.type === 'ToolDeclaration') tools.push(declaration);
        else if (declaration.type === 'AgentDeclaration') agents.push(declaration);
      } catch (error) {
        if (!recover || !(error instanceof VundekaSyntaxError)) throw error;
        this.recordRecovery(error);
        this.synchronize(start, declarationMarkers);
      }
    }

    if (this.is('eof') && allowModule && (components.length + functions.length + constants.length + tools.length + agents.length) > 0) {
      return { type: 'Module', imports, components, functions, constants, tools, agents, app: null };
    }

    const appToken = this.expect('identifier', 'app', 'A Vundeka source file must declare an app');
    const name = this.identifier('Expected an application name after app');
    this.expect('{', undefined, 'Expected { after application name');
    const pages = [];
    const states = [];
    const appMarkers = new Set(['page', 'state']);

    while (!this.is('}') && !this.is('eof')) {
      const start = this.current;
      try {
        if (this.is('identifier', 'state')) states.push(this.parseState());
        else pages.push(this.parsePage());
      } catch (error) {
        if (!recover || !(error instanceof VundekaSyntaxError)) throw error;
        this.recordRecovery(error);
        const previous = this.current;
        this.synchronize(start, appMarkers);
        // Defensive progress guarantee: a malformed token must never cause
        // the app parser to spin forever, even if a future grammar change
        // makes a recovery marker overlap the current token.
        if (this.current === previous && !this.is('}') && !this.is('eof') && !this.isRecoveryMarker(appMarkers)) {
          this.take();
        }
      }
    }

    this.expect('}', undefined, 'Expected } to close the app declaration');
    this.expect('eof');
    if (pages.length === 0) throw this.syntaxError('An app must contain at least one page', appToken, 'PAXI2001');
    return { type: 'Program', imports, components, functions, constants, tools, agents, app: { type: 'App', name, states, pages } };
  }

  parseDeclaration() {
    const exported = this.match('identifier', 'export');
    const isAsync = this.match('identifier', 'async');
    if (isAsync && !this.is('identifier', 'function')) throw this.syntaxError('async must be followed by a function declaration', this.peek(), 'PAXI1010');
    if (this.is('identifier', 'component')) return this.parseComponentDeclaration(exported);
    if (this.is('identifier', 'function')) return this.parseFunctionDeclaration(exported, isAsync);
    if (this.is('identifier', 'const')) return this.parseConstantDeclaration(exported);
    if (this.is('identifier', 'tool')) {
      if (exported) throw this.syntaxError('Tool declarations cannot be exported in the initial agent-contract milestone', this.peek(), 'PAXI1010');
      return this.parseToolDeclaration();
    }
    if (this.is('identifier', 'agent')) {
      if (exported) throw this.syntaxError('Agent declarations cannot be exported in the initial agent-contract milestone', this.peek(), 'PAXI1010');
      return this.parseAgentDeclaration();
    }
    throw this.syntaxError('Expected component, function, const, tool or agent after export', this.peek(), 'PAXI1010');
  }

  parseImport() {
    const token = this.expect('identifier', 'import');
    const specifiers = [];
    let local = null;
    if (this.is('identifier') && !this.is('identifier', 'from')) {
      local = this.identifier('Expected a local import name');
      specifiers.push({ imported: 'default', local });
      if (this.match(',')) {
        this.expect('{', undefined, 'Expected a named import list after the default import comma');
        while (!this.is('}') && !this.is('eof')) {
          const imported = this.identifier('Expected an exported name inside the import list');
          const alias = this.match('identifier', 'as') ? this.identifier('Expected an alias after as') : imported;
          specifiers.push({ imported, local: alias });
          if (!this.match(',')) break;
        }
        this.expect('}', undefined, 'Expected } after named imports');
      }
    } else if (this.match('{')) {
      while (!this.is('}') && !this.is('eof')) {
        const imported = this.identifier('Expected an exported name inside the import list');
        const alias = this.match('identifier', 'as') ? this.identifier('Expected an alias after as') : imported;
        specifiers.push({ imported, local: alias });
        if (!this.match(',')) break;
      }
      this.expect('}', undefined, 'Expected } after named imports');
    } else {
      throw this.syntaxError('Expected a default import name or a named import list', this.peek(), 'PAXI1002');
    }
    this.expect('identifier', 'from', 'Expected from after import specifiers');
    const source = this.expect('string', undefined, 'Expected a quoted module path').value;
    return { type: 'ImportDeclaration', local, specifiers, source, line: token.line, column: token.column };
  }

  parseComponentDeclaration(exported = false) {
    const token = this.expect('identifier', 'component', 'Expected component declaration');
    const name = this.identifier('Expected a component name');
    this.expect('(', undefined, 'Expected ( after component name');
    const params = [];
    const paramTypes = Object.create(null);
    while (!this.is(')') && !this.is('eof')) {
      const param = this.identifier('Expected a component parameter name');
      params.push(param);
      if (this.match(':')) paramTypes[param] = this.parseTypeAnnotation();
      if (!this.match(',')) break;
    }
    this.expect(')', undefined, 'Expected ) after component parameters');
    this.expect('{', undefined, 'Expected { after component declaration');
    const children = this.parseChildren('}', `Expected } to close component ${name}`);
    return { type: 'ComponentDeclaration', name, params, paramTypes, children, exported, line: token.line, column: token.column };
  }

  parseFunctionDeclaration(exported = false, isAsync = false) {
    const token = this.expect('identifier', 'function', 'Expected function declaration');
    const name = this.identifier('Expected a function name');
    this.expect('(', undefined, 'Expected ( after function name');
    const params = [];
    const paramTypes = Object.create(null);
    while (!this.is(')') && !this.is('eof')) {
      const param = this.identifier('Expected a function parameter name');
      params.push(param);
      if (this.match(':')) paramTypes[param] = this.parseTypeAnnotation();
      if (!this.match(',')) break;
    }
    this.expect(')', undefined, 'Expected ) after function parameters');
    const returnType = this.match(':') ? this.parseTypeAnnotation() : null;
    this.expect('{', undefined, 'Expected { before function body');
    const body = this.parseFunctionStatements('}');
    this.expect('}', undefined, 'Expected } after function body');
    const returns = [];
    const collectReturns = statements => {
      for (const statement of statements) {
        if (statement.type === 'ReturnStatement') returns.push(statement.value);
        else if (statement.type === 'IfStatement') {
          collectReturns(statement.consequent);
          collectReturns(statement.alternate);
        } else if (statement.type === 'ForEachStatement' || statement.type === 'WhileStatement') collectReturns(statement.body);
      }
    };
    collectReturns(body);
    if (returns.length === 0) throw this.syntaxError('A function must contain at least one return statement', token, 'PAXI1010');
    const value = body.length === 1 && body[0].type === 'ReturnStatement' ? body[0].value : null;
    return { type: 'FunctionDeclaration', name, params, paramTypes, returnType, value, body, exported, async: isAsync, line: token.line, column: token.column };
  }

  parseFunctionCondition() {
    const value = this.parseValue();
    if (!this.match('identifier', 'is')) return value;
    if (!value || value.type !== 'IdentifierReference') {
      throw this.syntaxError('A type guard must test a named value, for example: if selected is string', this.peek(), 'PAXI1002');
    }
    const targetType = this.parseTypeAnnotation();
    return { type: 'TypeGuardExpression', value, targetType };
  }

  parseFunctionStatements(endToken) {
    const statements = [];
    while (!this.is(endToken) && !this.is('eof')) {
      const token = this.peek();
      if (this.match('identifier', 'let') || this.match('identifier', 'const')) {
        const declarationKind = this.tokens[this.current - 1].value;
        const name = this.identifier('Expected a local variable name');
        const annotation = this.match(':') ? this.parseTypeAnnotation() : null;
        this.expect('=', undefined, 'Expected = after local variable name');
        const value = this.parseValue();
        this.expect(';', undefined, 'Expected ; after local variable declaration');
        statements.push({ type: 'VariableDeclaration', kind: declarationKind, name, annotation, value, line: token.line, column: token.column });
        continue;
      }
      if (this.is('identifier') && this.peek(1).type === '=') {
        const target = this.take();
        this.take();
        const value = this.parseValue();
        this.expect(';', undefined, 'Expected ; after local assignment');
        statements.push({ type: 'AssignmentStatement', name: target.value, value, line: target.line, column: target.column });
        continue;
      }
      if (this.match('identifier', 'for')) {
        const item = this.identifier('Expected a loop variable after for');
        this.expect('identifier', 'in', 'Expected in after the loop variable');
        const source = this.parseValue();
        this.expect('{', undefined, 'Expected { after the loop collection');
        const body = this.parseFunctionStatements('}');
        this.expect('}', undefined, 'Expected } after the for loop body');
        statements.push({ type: 'ForEachStatement', name: item, source, body, line: token.line, column: token.column });
        continue;
      }
      if (this.match('identifier', 'while')) {
        const condition = this.parseValue();
        this.expect('{', undefined, 'Expected { after while condition');
        const body = this.parseFunctionStatements('}');
        this.expect('}', undefined, 'Expected } after while loop body');
        statements.push({ type: 'WhileStatement', condition, body, line: token.line, column: token.column });
        continue;
      }
      if (this.match('identifier', 'break') || this.match('identifier', 'continue')) {
        const kind = this.tokens[this.current - 1].value;
        this.match(';');
        statements.push({ type: kind === 'break' ? 'BreakStatement' : 'ContinueStatement', line: token.line, column: token.column });
        continue;
      }
      if (this.match('identifier', 'return')) {
        const value = this.parseValue();
        this.match(';');
        statements.push({ type: 'ReturnStatement', value, line: token.line, column: token.column });
        continue;
      }
      if (this.match('identifier', 'if')) {
        const condition = this.parseFunctionCondition();
        this.expect('{', undefined, 'Expected { after if condition');
        const consequent = this.parseFunctionStatements('}');
        this.expect('}', undefined, 'Expected } after if block');
        let alternate = [];
        if (this.match('identifier', 'else')) {
          if (this.match('identifier', 'if')) {
            const nestedToken = this.tokens[this.current - 1];
            const nestedCondition = this.parseFunctionCondition();
            this.expect('{', undefined, 'Expected { after else if condition');
            const nestedConsequent = this.parseFunctionStatements('}');
            this.expect('}', undefined, 'Expected } after else if block');
            let nestedAlternate = [];
            if (this.match('identifier', 'else')) {
              this.expect('{', undefined, 'Expected { after else');
              nestedAlternate = this.parseFunctionStatements('}');
              this.expect('}', undefined, 'Expected } after else block');
            }
            alternate = [{ type: 'IfStatement', condition: nestedCondition, consequent: nestedConsequent, alternate: nestedAlternate, line: nestedToken.line, column: nestedToken.column }];
          } else {
            this.expect('{', undefined, 'Expected { after else');
            alternate = this.parseFunctionStatements('}');
            this.expect('}', undefined, 'Expected } after else block');
          }
        }
        statements.push({ type: 'IfStatement', condition, consequent, alternate, line: token.line, column: token.column });
        continue;
      }
      const value = this.parseValue();
      this.expect(';', undefined, 'Expected ; after function expression statement');
      statements.push({ type: 'ExpressionStatement', value, line: token.line, column: token.column });
    }
    return statements;
  }

  parseConstantDeclaration(exported = false) {
    const token = this.expect('identifier', 'const', 'Expected const declaration');
    const name = this.identifier('Expected a constant name');
    this.expect('=', undefined, 'Expected = after constant name');
    const value = this.parseValue();
    return { type: 'ConstantDeclaration', name, value, exported, line: token.line, column: token.column };
  }

  parseToolDeclaration() {
    const token = this.expect('identifier', 'tool');
    const name = this.identifier('Expected a tool name');
    this.expect('(', undefined, 'Expected ( after tool name');
    const params = [];
    const paramTypes = Object.create(null);
    while (!this.is(')') && !this.is('eof')) {
      const param = this.identifier('Expected a tool input parameter name');
      params.push(param);
      this.expect(':', undefined, 'Tool parameters require explicit types');
      paramTypes[param] = this.parseTypeAnnotation();
      if (!this.match(',')) break;
    }
    this.expect(')', undefined, 'Expected ) after tool parameters');
    this.expect(':', undefined, 'Tool declarations require an explicit output type');
    const returnType = this.parseTypeAnnotation();
    this.expect('{', undefined, 'Expected { after tool signature');
    const fields = new Set();
    const declaration = { capability: null, effect: null, approval: null, host: null };
    while (!this.is('}') && !this.is('eof')) {
      const field = this.identifier('Expected a tool contract field');
      if (fields.has(field)) throw this.syntaxError(`Duplicate tool contract field "${field}"`, this.peek(-1), 'PAXI1002');
      fields.add(field);
      if (field === 'capability') declaration.capability = this.expect('string', undefined, 'Expected a quoted capability identifier').value;
      else if (field === 'effect') declaration.effect = this.identifier('Expected read or write after effect');
      else if (field === 'approval') declaration.approval = this.identifier('Expected required or none after approval');
      else if (field === 'host') declaration.host = this.expect('string', undefined, 'Expected a quoted host binding identifier').value;
      else throw this.syntaxError(`Unknown tool contract field "${field}"`, this.peek(-1), 'PAXI1002');
    }
    this.expect('}', undefined, 'Expected } after tool contract');
    return { type: 'ToolDeclaration', name, params, paramTypes, returnType, ...declaration, line: token.line, column: token.column };
  }

  parseAgentDeclaration() {
    const token = this.expect('identifier', 'agent');
    const name = this.identifier('Expected an agent name');
    this.expect('(', undefined, 'Expected ( before agent input type');
    this.expect('identifier', 'input', 'Agent declarations require an input contract');
    this.expect(':', undefined, 'Expected : after agent input');
    const inputType = this.parseTypeAnnotation();
    this.expect(')', undefined, 'Expected ) after agent input type');
    this.expect(':', undefined, 'Agent declarations require an output type');
    const outputType = this.parseTypeAnnotation();
    this.expect('{', undefined, 'Expected { after agent signature');
    const fields = new Set();
    const declaration = { model: null, tools: null, capabilities: null, memory: null, limits: null };
    while (!this.is('}') && !this.is('eof')) {
      const field = this.identifier('Expected an agent configuration field');
      if (fields.has(field)) throw this.syntaxError(`Duplicate agent configuration field "${field}"`, this.peek(-1), 'PAXI1002');
      fields.add(field);
      if (field === 'model') declaration.model = this.expect('string', undefined, 'Expected a quoted model profile name').value;
      else if (field === 'memory') declaration.memory = this.identifier('Expected turn, session or user after memory');
      else if (field === 'tools') {
        this.expect('[', undefined, 'Expected [ after tools');
        declaration.tools = [];
        while (!this.is(']') && !this.is('eof')) {
          declaration.tools.push(this.identifier('Expected a tool name'));
          if (!this.match(',')) break;
        }
        this.expect(']', undefined, 'Expected ] after agent tool list');
      } else if (field === 'capabilities') {
        this.expect('[', undefined, 'Expected [ after capabilities');
        declaration.capabilities = [];
        while (!this.is(']') && !this.is('eof')) {
          declaration.capabilities.push(this.expect('string', undefined, 'Capabilities must be quoted identifiers').value);
          if (!this.match(',')) break;
        }
        this.expect(']', undefined, 'Expected ] after agent capability list');
      } else if (field === 'limits') {
        this.expect('{', undefined, 'Expected { after limits');
        declaration.limits = Object.create(null);
        while (!this.is('}') && !this.is('eof')) {
          const key = this.identifier('Expected an agent limit name');
          if (Object.hasOwn(declaration.limits, key)) throw this.syntaxError(`Duplicate agent limit "${key}"`, this.peek(-1), 'PAXI1002');
          this.expect(':', undefined, 'Expected : after agent limit name');
          declaration.limits[key] = this.expect('number', undefined, 'Agent limits must be numeric literals').value;
          if (!this.match(',')) break;
        }
        this.expect('}', undefined, 'Expected } after agent limits');
      } else throw this.syntaxError(`Unknown agent configuration field "${field}"`, this.peek(-1), 'PAXI1002');
    }
    this.expect('}', undefined, 'Expected } after agent declaration');
    return { type: 'AgentDeclaration', name, inputType, outputType, ...declaration, line: token.line, column: token.column };
  }

  parseTypeAnnotation(depth = 0) {
    const parsePrimary = () => {
      if (depth >= MAX_TYPE_ANNOTATION_DEPTH && (this.is('{') || this.is('('))) {
        throw this.syntaxError(
          `Type annotation nesting exceeds the maximum supported depth (${MAX_TYPE_ANNOTATION_DEPTH})`,
          this.peek(),
          'PAXI1002'
        );
      }
      let type;
      if (this.match('{')) {
        const properties = Object.create(null);
        const optionalProperties = [];
        while (!this.is('}') && !this.is('eof')) {
          const keyToken = this.is('string') ? this.take() : this.expect('identifier', undefined, 'Expected a property name in object type');
          const key = keyToken.value;
          if (Object.hasOwn(properties, key)) throw this.syntaxError(`Duplicate property "${key}" in object type`, keyToken, 'PAXI1002');
          const optional = this.match('?');
          this.expect(':', undefined, 'Expected : after object type property');
          properties[key] = this.parseTypeAnnotation(depth + 1);
          if (optional) optionalProperties.push(key);
          if (!this.match(',')) break;
        }
        this.expect('}', undefined, 'Expected } after object type');
        type = { kind: 'object', properties, optionalProperties };
      } else if (this.match('(')) {
        type = this.parseTypeAnnotation(depth + 1);
        this.expect(')', undefined, 'Expected ) after grouped type annotation');
      } else {
        type = this.identifier('Expected a type name');
      }
      while (this.match('[')) {
        this.expect(']', undefined, 'Expected ] after array type suffix');
        type = { kind: 'array', elementType: type };
      }
      return type;
    };

    const first = parsePrimary();
    if (!this.match('|')) return first;
    const types = first?.kind === 'union' ? [...first.types] : [first];
    do {
      const next = parsePrimary();
      const additions = next?.kind === 'union' ? next.types : [next];
      if (types.length + additions.length > MAX_TYPE_ANNOTATION_DEPTH) {
        throw this.syntaxError(
          `Type unions exceed the maximum supported member count (${MAX_TYPE_ANNOTATION_DEPTH})`,
          this.peek(),
          'PAXI1002'
        );
      }
      types.push(...additions);
    } while (this.match('|'));
    return { kind: 'union', types };
  }

  parseState() {
    const token = this.expect('identifier', 'state');
    const name = this.identifier('Expected a state variable name');
    const annotation = this.match(':') ? this.parseTypeAnnotation() : null;
    this.expect('=', undefined, 'Expected = after state name or type annotation');
    const initial = this.parseValue();
    return { type: 'StateDeclaration', name, annotation, initial, line: token.line, column: token.column };
  }

  parsePage() {
    const token = this.expect('identifier', 'page', 'Expected a page declaration inside app');
    const name = this.identifier('Expected a page name');
    let route = null;
    if (this.match('(')) {
      route = this.expect('string', undefined, 'Expected a quoted route path').value;
      this.expect(')', undefined, 'Expected ) after page route');
    }
    this.expect('{', undefined, 'Expected { after page name or route');
    const children = this.parseChildren('}', 'Expected } to close page');
    return { type: 'Page', name, route, children, line: token.line, column: token.column };
  }

  /**
   * Recover one malformed child at a time. Vundeka's child grammar uses
   * whitespace/newlines as separators, so indentation plus token line data is
   * used as a conservative sibling boundary when delimiters are damaged.
   */
  synchronizeChild(startIndex, endToken, error) {
    const startToken = this.tokens[startIndex] || this.peek();
    const errorLine = error?.line || this.peek().line || startToken.line;
    const siblingColumn = startToken.column;
    let depth = 0;
    for (let index = startIndex; index < this.current; index += 1) {
      const type = this.tokens[index]?.type;
      if (type === '{') depth += 1;
      else if (type === '}') depth = Math.max(0, depth - 1);
    }

    while (!this.is('eof')) {
      const token = this.peek();
      if (this.is(endToken) && depth === 0) return;
      if (token.type === 'identifier' && token.line > errorLine && token.column <= siblingColumn) return;

      const consumed = this.take();
      if (consumed.type === '{') depth += 1;
      else if (consumed.type === '}') {
        if (depth > 0) {
          depth -= 1;
          if (depth === 0) return;
        } else {
          return;
        }
      }
    }
  }

  parseChildren(endToken, closingMessage) {
    const children = [];
    while (!this.is(endToken) && !this.is('eof')) {
      const start = this.current;
      try {
        children.push(this.parseComponent());
      } catch (error) {
        if (!this.recover || !(error instanceof VundekaSyntaxError)) throw error;
        this.recordRecovery(error);
        const before = this.current;
        this.synchronizeChild(start, endToken, error);
        if (this.current === before && !this.is(endToken) && !this.is('eof') &&
            !(this.peek().type === 'identifier' && this.peek().line > (error.line || 0))) {
          this.take();
        }
      }
    }
    this.expect(endToken, undefined, closingMessage);
    return children;
  }

  parseComponent() {
    const token = this.expect('identifier', undefined, 'Expected a UI component');
    if (token.value === 'each') return this.parseEach(token);
    if (token.value === 'if') return this.parseIf(token);
    if (EVENTS.has(token.value)) throw this.syntaxError(`${token.value} is only valid inside a component body`, token, 'PAXI2002');
    const args = [];
    const named = {};
    if (this.match('(')) {
      while (!this.is(')') && !this.is('eof')) {
        if (this.is('identifier') && this.peek(1).type === ':') {
          const key = this.take().value;
          this.take();
          if (Object.hasOwn(named, key)) throw this.syntaxError(`Duplicate component option ${key}`, this.peek(), 'PAXI2003');
          named[key] = this.parseValue();
        } else args.push(this.parseValue());
        if (!this.match(',')) break;
      }
      this.expect(')', undefined, 'Expected ) after component arguments');
    }
    const children = [];
    const events = {};
    if (this.match('{')) {
      while (!this.is('}') && !this.is('eof')) {
        if (this.is('identifier') && EVENTS.has(this.peek().value)) {
          const eventStart = this.current;
          const eventToken = this.take();
          try {
            if (events[eventToken.value]) throw this.syntaxError(`A component can only declare one ${eventToken.value} handler`, eventToken, 'PAXI2004');
            events[eventToken.value] = this.parseEventBody(eventToken.value);
          } catch (error) {
            if (!this.recover || !(error instanceof VundekaSyntaxError)) throw error;
            this.recordRecovery(error);
            this.synchronizeChild(eventStart, '}', error);
          }
        } else {
          const childStart = this.current;
          try {
            children.push(this.parseComponent());
          } catch (error) {
            if (!this.recover || !(error instanceof VundekaSyntaxError)) throw error;
            this.recordRecovery(error);
            this.synchronizeChild(childStart, '}', error);
          }
        }
      }
      this.expect('}', undefined, `Expected } to close ${token.value}`);
    }
    return { type: 'Component', name: token.value, args, named, children, events, onClick: events.onClick || null, line: token.line, column: token.column };
  }

  parseIf(token) {
    let condition = this.parseValue();
    if (this.match('identifier', 'is')) {
      if (!condition || condition.type !== 'IdentifierReference') {
        throw this.syntaxError('A type guard must test a named value, for example: if selected is string', this.peek(), 'PAXI1002');
      }
      const targetType = this.parseTypeAnnotation();
      condition = { type: 'TypeGuardExpression', value: condition, targetType };
    }
    this.expect('{', undefined, 'Expected { after if condition');
    const consequent = this.parseChildren('}', 'Expected } after if block');
    let alternate = [];
    if (this.match('identifier', 'else')) {
      if (this.is('identifier', 'if')) alternate = [this.parseIf(this.take())];
      else {
        this.expect('{', undefined, 'Expected { after else');
        alternate = this.parseChildren('}', 'Expected } after else block');
      }
    }
    return { type: 'If', condition, consequent, alternate, line: token.line, column: token.column };
  }

  parseEach(token) {
    const itemName = this.identifier('Expected an item name after each');
    this.expect('identifier', 'in', 'Expected in after each item name');
    const source = this.parseValue();
    const key = this.match('identifier', 'key') ? this.parseValue() : null;
    this.expect('{', undefined, 'Expected { after each collection and optional key selector');
    const children = this.parseChildren('}', 'Expected } after each block');
    return { type: 'Each', name: 'each', itemName, source, key, children, line: token.line, column: token.column };
  }

  parseEventBody(eventName) {
    this.expect('{', undefined, `Expected { after ${eventName}`);
    const actionName = this.identifier(`Expected an action inside ${eventName}`);
    this.expect('(', undefined, 'Expected ( after event action');
    const args = [];
    while (!this.is(')') && !this.is('eof')) {
      args.push(this.parseValue());
      if (!this.match(',')) break;
    }
    this.expect(')', undefined, 'Expected ) after event action arguments');
    this.expect('}', undefined, `Expected } after ${eventName}`);
    return { type: 'EventHandler', event: eventName.slice(2).toLowerCase(), action: actionName, args };
  }

  parseValue() {
    return this.parseBinaryExpression(0);
  }

  parseBinaryExpression(minPrecedence = 0) {
    const precedence = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };
    let left = this.parsePrimaryValue();
    while (this.is('operator') && (precedence[this.peek().value] || 0) >= minPrecedence && precedence[this.peek().value]) {
      const operator = this.take();
      const right = this.parseBinaryExpression(precedence[operator.value] + 1);
      left = { type: 'BinaryExpression', operator: operator.value, left, right, line: operator.line, column: operator.column };
    }
    return left;
  }

  parsePrimaryValue() {
    if (this.match('identifier', 'await')) {
      const token = this.tokens[this.current - 1];
      const argument = this.parsePrimaryValue();
      return { type: 'AwaitExpression', argument, line: token.line, column: token.column };
    }
    if (this.is('operator', '!') || this.is('operator', '-')) {
      const token = this.take();
      const argument = this.parsePrimaryValue();
      return { type: 'UnaryExpression', operator: token.value, argument, line: token.line, column: token.column };
    }
    if (this.match('(')) {
      const value = this.parseValue();
      this.expect(')', undefined, 'Expected ) after grouped expression');
      return value;
    }
    if (this.is('string') || this.is('number')) return this.take().value;
    if (this.match('identifier', 'true')) return true;
    if (this.match('identifier', 'false')) return false;
    if (this.match('identifier', 'null')) return null;
    if (this.is('identifier')) {
      const token = this.take();
      let value = { type: 'IdentifierReference', name: token.value, line: token.line, column: token.column, startOffset: token.startOffset, endOffset: token.endOffset };
      while (true) {
        if (this.match('.')) {
          const property = this.expect('identifier', undefined, 'Expected a property name after .');
          value = { type: 'MemberExpression', object: value, property: property.value, line: token.line, column: token.column, startOffset: token.startOffset, endOffset: property.endOffset };
          continue;
        }
        if (this.match('(')) {
          const args = [];
          while (!this.is(')') && !this.is('eof')) {
            args.push(this.parseValue());
            if (!this.match(',')) break;
          }
          this.expect(')', undefined, 'Expected ) after function arguments');
          value = { type: 'CallExpression', callee: value, args, line: token.line, column: token.column, startOffset: token.startOffset, endOffset: this.tokens[this.current - 1]?.endOffset ?? token.endOffset };
          continue;
        }
        break;
      }
      return value;
    }
    if (this.match('{')) {
      const object = {};
      while (!this.is('}') && !this.is('eof')) {
        const keyToken = this.is('string') ? this.take() : this.expect('identifier', undefined, 'Expected an object property name');
        const key = keyToken.value;
        if (Object.hasOwn(object, key)) throw this.syntaxError(`Duplicate object property ${key}`, keyToken, 'PAXI1004');
        this.expect(':', undefined, 'Expected : after object property name');
        object[key] = this.parseValue();
        if (!this.match(',')) break;
      }
      this.expect('}', undefined, 'Expected } after object literal');
      return { type: 'ObjectLiteral', value: object };
    }
    if (this.match('[')) {
      const values = [];
      while (!this.is(']') && !this.is('eof')) {
        values.push(this.parseValue());
        if (!this.match(',')) break;
      }
      this.expect(']', undefined, 'Expected ] after array value');
      return values;
    }
    const token = this.peek();
    throw this.syntaxError(
      'Expected a string, number, boolean, null, array or object value',
      token,
      'PAXI1003',
      { help: token.type === ',' ? 'A value is missing before this comma. Add an expression or remove the extra comma.' : 'Provide a string, number, boolean, null, array, object or identifier expression here.' }
    );
  }
}

export function parse(source) { return new Parser(tokenize(source), source).parseProgram(); }
export function parseModule(source) { return new Parser(tokenize(source), source).parseProgram({ allowModule: true }); }

/**
 * Parse as much valid source as possible while collecting a bounded set of
 * diagnostics. Legacy parse() and parseModule() remain fail-fast.
 */
export function parseWithDiagnostics(source, options = {}) {
  return parseWithRecovery(source, options, false);
}

export function parseModuleWithDiagnostics(source, options = {}) {
  return parseWithRecovery(source, options, true);
}
