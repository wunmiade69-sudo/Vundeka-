import { compile, tokenize, parseModuleWithDiagnostics } from '../compiler/index.js';
import { compileProject } from '../compiler/node.js';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const KEYWORDS = ['app','page','component','function','async','await','const','let','if','else','for','in','while','break','continue','return','state','import','export','tool','agent'];

const BUILTINS = ['text','heading','button','card','column','row','grid','input','form','each','set','increment','decrement','formatCurrency','slugify','clamp'];
const DECLARATION = /^\s*(?:export\s+)?(?:(?:async)\s+)?(function|component|const|tool|agent|app|page|state)\s+([A-Za-z_][A-Za-z0-9_]*)/;
const isWordCharacter = value => typeof value === 'string' && /[A-Za-z0-9_]/.test(value);

function symbols(document) {
  return document.text.split(/\r\n|\r|\n/).flatMap((line, index) => {
    const match = DECLARATION.exec(line);
    if (!match) return [];
    const kind = match[1] === 'function' || match[1] === 'tool' ? 12 :
      match[1] === 'component' ? 5 : match[1] === 'agent' ? 6 :
      match[1] === 'app' ? 2 : match[1] === 'page' ? 3 : 13;
    const start = line.indexOf(match[2]);
    const range = {
      start: { line: index, character: start },
      end: { line: index, character: start + match[2].length }
    };
    return [{ name: match[2], kind, range, selectionRange: range, declaration: line.trim(), exported: /^\s*export\b/.test(line) }];
  });
}

function wordAt(document, position) {
  const line = document?.text.split(/\r\n|\r|\n/)[position?.line] || '';
  const offset = Math.max(0, Math.min(line.length, position?.character || 0));
  let start = offset, end = offset;
  while (start > 0 && isWordCharacter(line[start - 1])) start -= 1;
  while (end < line.length && isWordCharacter(line[end])) end += 1;
  return start === end ? null : { word: line.slice(start, end), line, start, end };
}

function sourceTokens(document) {
  try { return tokenize(document.text); }
  catch { return []; }
}

function positionOffset(source, position) {
  if (!Number.isSafeInteger(position?.line) || position.line < 0 ||
      !Number.isSafeInteger(position?.character) || position.character < 0) return null;
  let offset = 0;
  let line = 0;
  while (line < position.line && offset < source.length) {
    const code = source.charCodeAt(offset++);
    if (code === 13) {
      if (source.charCodeAt(offset) === 10) offset += 1;
      line += 1;
    } else if (code === 10) {
      line += 1;
    }
  }
  if (line !== position.line) return null;
  let lineEnd = offset;
  while (lineEnd < source.length && source.charCodeAt(lineEnd) !== 13 &&
      source.charCodeAt(lineEnd) !== 10) lineEnd += 1;
  return Math.min(lineEnd, offset + position.character);
}

function offsetPosition(source, offset) {
  const bounded = Math.max(0, Math.min(source.length, offset));
  let line = 0;
  let lineStart = 0;
  for (let index = 0; index < bounded; index += 1) {
    const code = source.charCodeAt(index);
    if (code === 13) {
      if (source.charCodeAt(index + 1) === 10 && index + 1 < bounded) index += 1;
      line += 1;
      lineStart = index + 1;
    } else if (code === 10) {
      line += 1;
      lineStart = index + 1;
    }
  }
  return { line, character: bounded - lineStart };
}

function identifierTokenAt(document, position) {
  const offset = positionOffset(document.text, position);
  if (offset === null) return null;
  return sourceTokens(document).find(token =>
    token.type === 'identifier' && token.startOffset <= offset && offset < token.endOffset
  ) || null;
}

function identifierLocations(document, word) {
  return sourceTokens(document)
    .filter(token => token.type === 'identifier' && token.value === word)
    .map(token => ({
      uri: document.uri,
      range: {
        start: offsetPosition(document.text, token.startOffset),
        end: offsetPosition(document.text, token.endOffset)
      }
    }));
}

function occurrences(document, word) {
  return identifierLocations(document, word);
}

function parseDocument(document) {
  try {
    const parsed = parseModuleWithDiagnostics(document.text);
    if (!parsed?.ast || (parsed.diagnostics || []).some(item => item.severity === 'error')) {
      return null;
    }
    return parsed.ast;
  } catch {
    return null;
  }
}

function fileName(uri) {
  try { const url = new URL(uri); return url.protocol === 'file:' ? fileURLToPath(url) : uri; }
  catch { return uri; }
}

function filePath(uri) {
  try {
    const url = new URL(uri);
    return url.protocol === 'file:' ? resolve(fileURLToPath(url)) : null;
  } catch {
    return null;
  }
}

function isInside(root, file) {
  const path = relative(root, file);
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path));
}

async function findProjectForFile(file) {
  let directory = dirname(resolve(file));
  for (let depth = 0; depth < 32; depth += 1) {
    try {
      const manifest = JSON.parse(await readFile(join(directory, 'vundeka.json'), 'utf8'));
      if (manifest && typeof manifest.entry === 'string' &&
          !manifest.entry.startsWith('/') && !manifest.entry.includes('\\') &&
          !manifest.entry.split('/').includes('..')) {
        const root = await realpath(directory);
        const entry = resolve(root, manifest.entry);
        if (isInside(root, entry)) return { root, entry };
      }
    } catch (error) {
      if (error?.code !== 'ENOENT' && !(error instanceof SyntaxError)) return null;
    }
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return null;
}

function namedImports(document) {
  const lines = document.text.split(/\r\n|\r|\n/);
  const found = [];
  lines.forEach((line, lineIndex) => {
    const match = /^\s*import\s+\{([^}]+)\}\s+from\s+["']([^"']+)["']/.exec(line);
    if (!match) return;
    let cursor = match.index + match[0].indexOf('{') + 1;
    for (const segment of match[1].split(',')) {
      const specifier = /^\s*([A-Za-z_][A-Za-z0-9_]*)(?:\s+as\s+([A-Za-z_][A-Za-z0-9_]*))?\s*$/.exec(segment);
      if (!specifier) continue;
      const local = specifier[2] || specifier[1];
      const segmentStart = line.indexOf(segment, cursor);
      const importedStart = segmentStart + segment.indexOf(specifier[1]);
      const localStart = segmentStart + segment.lastIndexOf(local);
      found.push({
        imported: specifier[1],
        local,
        source: match[2],
        importedRange: {
          start: { line: lineIndex, character: importedStart },
          end: { line: lineIndex, character: importedStart + specifier[1].length }
        },
        range: {
          start: { line: lineIndex, character: localStart },
          end: { line: lineIndex, character: localStart + local.length }
        }
      });
      cursor = segmentStart + segment.length + 1;
    }
  });
  return found;
}

function openImportTarget(document, source, documents) {
  const importer = filePath(document.uri);
  if (!importer || typeof source !== 'string' || !(source.startsWith('./') || source.startsWith('../'))) return null;
  const base = resolve(dirname(importer), source);
  const candidates = [
    base,
    base + '.vdk',
    base + '.paxi',
    join(base, 'index.vdk'),
    join(base, 'index.paxi')
  ];
  for (const candidate of candidates) {
    for (const other of documents.values()) {
      const otherPath = filePath(other.uri);
      if (otherPath && resolve(otherPath) === candidate) return other;
    }
  }
  return null;
}

function dedupeLocations(items) {
  const seen = new Set();
  return items.filter(item => {
    const key = item.uri + ':' + item.range.start.line + ':' + item.range.start.character;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function importBindingAt(document, word) {
  return namedImports(document).find(binding =>
    binding.local === word || binding.imported === word
  ) || null;
}

function resolveSymbolTarget(document, word, documents) {
  const local = symbols(document).find(item => item.name === word);
  if (local) return { document, symbol: local };

  const binding = importBindingAt(document, word);
  if (binding) {
    const target = openImportTarget(document, binding.source, documents);
    const symbol = target && symbols(target).find(item =>
      item.name === binding.imported && item.exported
    );
    if (symbol) return { document: target, symbol };
  }

  return null;
}

function referencesForSymbol(targetDocument, symbolName, documents) {
  const result = occurrences(targetDocument, symbolName);
  for (const document of documents.values()) {
    if (document.uri === targetDocument.uri) continue;
    for (const binding of namedImports(document)) {
      const target = openImportTarget(document, binding.source, documents);
      if (target?.uri !== targetDocument.uri || binding.imported !== symbolName) continue;
      result.push({
        uri: document.uri,
        range: binding.importedRange
      });
      if (binding.local !== binding.imported) {
        result.push(...occurrences(document, binding.local));
      } else {
        result.push(...occurrences(document, binding.local).filter(location =>
          location.range.start.line !== binding.importedRange.start.line ||
          location.range.start.character !== binding.importedRange.start.character
        ));
      }
    }
  }
  return dedupeLocations(result);
}

function astTopLevelDeclarations(ast) {
  return [
    ...(ast?.components || []),
    ...(ast?.functions || []),
    ...(ast?.constants || []),
    ...(ast?.tools || []),
    ...(ast?.agents || [])
  ];
}

function collectLocalBindings(ast) {
  const names = [];
  const visitStatements = statements => {
    for (const statement of statements || []) {
      if (statement.type === 'VariableDeclaration') names.push(statement.name);
      else if (statement.type === 'ForEachStatement') {
        names.push(statement.name);
        visitStatements(statement.body);
      } else if (statement.type === 'WhileStatement') visitStatements(statement.body);
      else if (statement.type === 'IfStatement') {
        visitStatements(statement.consequent);
        visitStatements(statement.alternate);
      }
    }
  };
  const visitUi = nodes => {
    for (const node of nodes || []) {
      if (node.type === 'Each') names.push(node.itemName);
      if (node.children) visitUi(node.children);
      if (node.consequent) visitUi(node.consequent);
      if (node.alternate) visitUi(node.alternate);
    }
  };

  for (const component of ast?.components || []) {
    names.push(...(component.params || []));
    visitUi(component.children);
  }
  for (const fn of ast?.functions || []) {
    names.push(...(fn.params || []));
    visitStatements(fn.body);
  }
  for (const tool of ast?.tools || []) names.push(...(tool.params || []));
  for (const state of ast?.app?.states || []) names.push(state.name);
  for (const page of ast?.app?.pages || []) visitUi(page.children);
  return names;
}

function hasLocalNameConflict(document, name, allowedImport = null, allowExistingTopLevel = false) {
  const ast = parseDocument(document);
  if (!ast) return true;
  if (!allowExistingTopLevel && astTopLevelDeclarations(ast).some(item => item.name === name)) return true;
  if (collectLocalBindings(ast).includes(name)) return true;
  const importMatches = namedImports(document).filter(binding => {
    if (binding.local !== name) return false;
    if (!allowedImport) return true;
    return binding.source !== allowedImport.source ||
      binding.imported !== allowedImport.imported ||
      binding.local !== allowedImport.local ||
      binding.range.start.line !== allowedImport.range.start.line ||
      binding.range.start.character !== allowedImport.range.start.character;
  });
  return importMatches.length > 0;
}

function tokenRange(token, source) {
  return {
    start: offsetPosition(source, token.startOffset),
    end: offsetPosition(source, token.endOffset)
  };
}

function renameTargetAt(document, position, documents) {
  const token = identifierTokenAt(document, position);
  if (!token) return null;
  const name = token.value;
  const sameNameImports = namedImports(document).filter(binding => binding.local === name);
  if (sameNameImports.length > 1) return null;

  const aliases = sameNameImports.filter(binding =>
    binding.local !== binding.imported &&
    openImportTarget(document, binding.source, documents)
  );
  if (aliases.length > 1) return null;
  if (aliases.length === 1) {
    const binding = aliases[0];
    const module = openImportTarget(document, binding.source, documents);
    const exported = module && symbols(module).find(item =>
      item.name === binding.imported && item.exported
    );
    if (!exported || ![5, 12].includes(exported.kind) ||
        hasLocalNameConflict(document, name, binding)) return null;
    return { kind: 'alias', document, binding, module, exported, token };
  }

  const target = resolveSymbolTarget(document, name, documents);
  if (!target || ![5, 12].includes(target.symbol.kind)) return null;
  const ast = parseDocument(target.document);
  if (!ast) return null;
  const declarations = astTopLevelDeclarations(ast).filter(item => item.name === name);
  if (declarations.length !== 1 ||
      hasLocalNameConflict(target.document, name, null, true)) return null;

  for (const importer of documents.values()) {
    if (importer.uri === target.document.uri) continue;
    const bindings = namedImports(importer).filter(binding => {
      const module = openImportTarget(importer, binding.source, documents);
      return module?.uri === target.document.uri && binding.imported === name;
    });
    for (const binding of bindings) {
      if (binding.local === binding.imported && hasLocalNameConflict(importer, name, binding)) {
        return null;
      }
    }
  }
  return { kind: 'export', document: target.document, symbol: target.symbol, token };
}

function canUseNewName(newName) {
  return typeof newName === 'string' &&
    /^[A-Za-z_][A-Za-z0-9_]*$/.test(newName) &&
    !KEYWORDS.includes(newName) &&
    !BUILTINS.includes(newName);
}

function addTextEdit(changes, uri, range, newText) {
  if (!changes[uri]) changes[uri] = [];
  changes[uri].push({ range, newText });
}

function uniqueTextEdits(changes) {
  for (const [uri, edits] of Object.entries(changes)) {
    const seen = new Set();
    changes[uri] = edits.filter(edit => {
      const key = edit.range.start.line + ':' + edit.range.start.character + ':' +
        edit.range.end.line + ':' + edit.range.end.character;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort((a, b) =>
      b.range.start.line - a.range.start.line ||
      b.range.start.character - a.range.start.character
    );
    if (changes[uri].length === 0) delete changes[uri];
  }
  return changes;
}

function buildRenameEdits(target, newName, documents) {
  if (!canUseNewName(newName)) return null;
  const oldName = target.kind === 'alias' ? target.binding.local : target.symbol.name;
  if (oldName === newName) return { changes: {} };
  const changes = {};

  if (target.kind === 'alias') {
    const document = target.document;
    const ast = parseDocument(document);
    if (!ast || hasLocalNameConflict(document, newName) ||
        namedImports(document).some(binding => binding !== target.binding && binding.local === newName)) {
      return null;
    }
    for (const location of identifierLocations(document, oldName)) {
      addTextEdit(changes, location.uri, location.range, newName);
    }
    return { changes: uniqueTextEdits(changes) };
  }

  const declarationAst = parseDocument(target.document);
  if (!declarationAst || hasLocalNameConflict(target.document, newName)) return null;

  for (const location of identifierLocations(target.document, oldName)) {
    addTextEdit(changes, location.uri, location.range, newName);
  }

  for (const importer of documents.values()) {
    if (importer.uri === target.document.uri) continue;
    const bindings = namedImports(importer).filter(binding =>
      binding.imported === oldName &&
      openImportTarget(importer, binding.source, documents)?.uri === target.document.uri
    );
    for (const binding of bindings) {
      const matchingLocalBindings = namedImports(importer).filter(other =>
        other.local === binding.local
      );
      if (matchingLocalBindings.length !== 1) return null;
      if (binding.local === binding.imported) {
        if (hasLocalNameConflict(importer, newName, binding)) {
          return null;
        }
        for (const location of identifierLocations(importer, oldName)) {
          addTextEdit(changes, location.uri, location.range, newName);
        }
      } else {
        // Preserve the importer's local alias and its call sites.
        addTextEdit(changes, importer.uri, binding.importedRange, newName);
      }
    }
  }
  return { changes: uniqueTextEdits(changes) };
}

function formatType(type, depth = 0) {
  if (depth > 16 || type === null || type === undefined) return 'unknown';
  if (typeof type === 'string') return type;
  if (type.kind === 'array') return formatType(type.elementType, depth + 1) + '[]';
  if (type.kind === 'union') return (type.types || []).map(item => formatType(item, depth + 1)).join(' | ');
  if (type.kind === 'object') {
    const optional = new Set(type.optionalProperties || []);
    return '{ ' + Object.entries(type.properties || {}).map(([key, value]) =>
      key + (optional.has(key) ? '?' : '') + ': ' + formatType(value, depth + 1)
    ).join('; ') + ' }';
  }
  return 'unknown';
}

function inferLiteralType(value) {
  if (value === null) return 'null';
  if (typeof value === 'string') return 'string';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  return 'unknown';
}

function signatureForDeclaration(document, name) {
  const ast = parseDocument(document);
  if (!ast) return null;
  for (const component of ast.components || []) {
    if (component.name === name) {
      const params = (component.params || []).map(param =>
        param + ': ' + formatType(component.paramTypes?.[param])
      );
      return 'component ' + name + '(' + params.join(', ') + ')';
    }
  }
  for (const fn of ast.functions || []) {
    if (fn.name === name) {
      const params = (fn.params || []).map(param =>
        param + ': ' + formatType(fn.paramTypes?.[param])
      );
      return (fn.async ? 'async ' : '') + 'function ' + name + '(' + params.join(', ') +
        '): ' + formatType(fn.returnType);
    }
  }
  for (const constant of ast.constants || []) {
    if (constant.name === name) return 'const ' + name + ': ' + inferLiteralType(constant.value);
  }
  for (const tool of ast.tools || []) {
    if (tool.name === name) {
      const params = (tool.params || []).map(param =>
        param + ': ' + formatType(tool.paramTypes?.[param])
      );
      return 'tool ' + name + '(' + params.join(', ') + '): ' + formatType(tool.returnType);
    }
  }
  for (const agent of ast.agents || []) {
    if (agent.name === name) {
      return 'agent ' + name + ' { input: ' + formatType(agent.inputType) +
        '; output: ' + formatType(agent.outputType) + ' }';
    }
  }
  for (const state of ast.app?.states || []) {
    if (state.name === name) return 'state ' + name + ': ' +
      formatType(state.annotation || inferLiteralType(state.initial));
  }
  return null;
}

function collectReturnExpressions(statements, result = []) {
  for (const statement of statements || []) {
    if (statement.type === 'ReturnStatement') result.push(statement.value);
    else if (statement.type === 'IfStatement') {
      collectReturnExpressions(statement.consequent, result);
      collectReturnExpressions(statement.alternate, result);
    } else if (statement.type === 'WhileStatement' || statement.type === 'ForEachStatement') {
      collectReturnExpressions(statement.body, result);
    }
  }
  return result;
}

function inferFunctionLiteralReturn(fn) {
  const types = [...new Set(collectReturnExpressions(fn.body).map(inferLiteralType))];
  return types.length === 1 ? types[0] : 'unknown';
}

function collectStatementNodes(statements, result = []) {
  for (const statement of statements || []) {
    result.push(statement);
    if (statement.type === 'IfStatement') {
      collectStatementNodes(statement.consequent, result);
      collectStatementNodes(statement.alternate, result);
    } else if (statement.type === 'WhileStatement' || statement.type === 'ForEachStatement') {
      collectStatementNodes(statement.body, result);
    }
  }
  return result;
}

function localTypeHover(document, word, position) {
  const ast = parseDocument(document);
  if (!ast) return null;
  const line = (position?.line || 0) + 1;
  for (const fn of ast.functions || []) {
    const body = collectStatementNodes(fn.body);
    const maxLine = Math.max(fn.line || 1, ...body.map(item => item.line || fn.line || 1));
    if (line < fn.line || line > maxLine) continue;
    if ((fn.params || []).includes(word)) {
      return 'parameter ' + word + ': ' + formatType(fn.paramTypes?.[word]);
    }
    const localDeclarations = body.filter(item =>
      item.type === 'VariableDeclaration' && item.name === word
    );
    if (localDeclarations.length === 1 && line === localDeclarations[0].line) {
      const local = localDeclarations[0];
      return 'local ' + word + ': ' + formatType(local.annotation || inferLiteralType(local.value));
    }
  }
  for (const component of ast.components || []) {
    const uiNodes = [];
    const visit = nodes => {
      for (const node of nodes || []) {
        uiNodes.push(node);
        if (node.children) visit(node.children);
        if (node.consequent) visit(node.consequent);
        if (node.alternate) visit(node.alternate);
      }
    };
    visit(component.children);
    const maxLine = Math.max(component.line || 1, ...uiNodes.map(item => item.line || component.line || 1));
    if (line < component.line || line > maxLine) continue;
    if ((component.params || []).includes(word)) {
      return 'component parameter ' + word + ': ' + formatType(component.paramTypes?.[word]);
    }
  }
  return null;
}

function hoverSignature(document, word, position, documents) {
  const target = resolveSymbolTarget(document, word, documents);
  if (target) {
    const signature = signatureForDeclaration(target.document, target.symbol.name);
    if (signature) return '**Vundeka type information**\\n\\n`' + signature + '`';
    return '**Vundeka declaration**\\n\\n' + target.symbol.declaration;
  }
  const local = localTypeHover(document, word, position);
  if (local) return '**Vundeka type information**\\n\\n`' + local + '`';
  const own = symbols(document).find(item => item.name === word);
  if (own) {
    const signature = signatureForDeclaration(document, word);
    return signature
      ? '**Vundeka type information**\\n\\n`' + signature + '`'
      : '**Vundeka declaration**\\n\\n' + own.declaration;
  }
  return word && KEYWORDS.includes(word) ? '**Vundeka keyword**: ' + word : null;
}

function diagnostic(item) {
  const start = item.location?.start || { line: item.line || 1, column: item.column || 1 };
  const end = item.location?.end || { line: start.line, column: start.column + 1 };
  return {
    range: { start: { line: Math.max(0, start.line - 1), character: Math.max(0, start.column - 1) }, end: { line: Math.max(0, end.line - 1), character: Math.max(0, end.column - 1) } },
    severity: item.severity === 'warning' ? 2 : 1,
    code: item.diagnosticCode || item.code,
    source: 'vundeka',
    message: item.message
  };
}

export function createLanguageServer({ input, output, errorOutput = process.stderr } = {}) {
  if (!input || typeof input.on !== 'function' || typeof input.removeListener !== 'function' || !output || typeof output.write !== 'function') throw new TypeError('Readable input and writable output streams are required.');
  const documents = new Map();
  let buffer = Buffer.alloc(0), queue = Promise.resolve(), started = false, shutdown = false;
  const send = message => { const body = Buffer.from(JSON.stringify(message)); output.write(Buffer.concat([Buffer.from('Content-Length: ' + body.length + '\r\n\r\n'), body])); };
  const respond = (id, result, error) => send(error ? { jsonrpc: '2.0', id, error: { code: error.code || -32603, message: error.message } } : { jsonrpc: '2.0', id, result });
  const publishDiagnostics = (document, items) => send({
    jsonrpc: '2.0',
    method: 'textDocument/publishDiagnostics',
    params: {
      uri: document.uri,
      version: document.version,
      diagnostics: items.map(diagnostic)
    }
  });
  const publishIsolated = document => {
    const result = compile(document.text, { fileName: fileName(document.uri) });
    publishDiagnostics(document, result.diagnostics);
  };
  const publishWorkspace = async document => {
    const currentPath = filePath(document.uri);
    if (!currentPath) {
      publishIsolated(document);
      return;
    }
    const project = await findProjectForFile(currentPath);
    if (!project) {
      publishIsolated(document);
      return;
    }

    const projectDocuments = [...documents.values()].filter(item => {
      const path = filePath(item.uri);
      return path && isInside(project.root, resolve(path));
    });
    const sourceOverrides = new Map();
    const canonicalPaths = new Map();
    for (const item of projectDocuments) {
      const path = filePath(item.uri);
      try {
        const canonical = await realpath(path);
        sourceOverrides.set(canonical, item.text);
        canonicalPaths.set(item.uri, canonical);
      } catch {
        // The project compiler needs on-disk module files for resolution. An
        // unsaved buffer for a newly-created, not-yet-written file is handled
        // as an isolated document until the file exists on disk.
      }
    }

    let result;
    try {
      result = await compileProject(project.entry, {
        rootDir: project.root,
        sourceOverrides
      });
    } catch {
      publishIsolated(document);
      return;
    }

    const includedFiles = new Set([
      project.entry,
      ...(result.modules || []).map(path => resolve(project.root, path))
    ].map(path => resolve(path)));
    const diagnosticsByFile = new Map();
    for (const item of result.diagnostics || []) {
      const name = item.file || item.source?.name;
      const path = name
        ? (isAbsolute(name) ? resolve(name) : resolve(project.root, name))
        : project.entry;
      const key = resolve(path);
      const list = diagnosticsByFile.get(key) || [];
      list.push(item);
      diagnosticsByFile.set(key, list);
    }

    for (const item of projectDocuments) {
      const canonical = canonicalPaths.get(item.uri) || resolve(filePath(item.uri));
      if (includedFiles.has(canonical)) {
        publishDiagnostics(item, diagnosticsByFile.get(canonical) || []);
      } else {
        publishIsolated(item);
      }
    }
  };
  async function handle(message) {
    if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return;
    const hasId = Object.prototype.hasOwnProperty.call(message, 'id');
    const params = message.params || {};
    if (message.method === 'initialize') {
      respond(message.id, {
        capabilities: {
          textDocumentSync: { openClose: true, change: 1 },
          completionProvider: { resolveProvider: false, triggerCharacters: ['.', ':'] },
          hoverProvider: true,
          documentSymbolProvider: true,
          definitionProvider: true,
          referencesProvider: true,
          renameProvider: { prepareProvider: true },
          workspaceSymbolProvider: true
        },
        serverInfo: { name: 'vundeka-language-server', version: '0.1.0-alpha.3' }
      });
      return;
    }
    if (message.method === 'initialized') return;
    if (message.method === 'shutdown') { shutdown = true; respond(message.id, null); return; }
    if (message.method === 'exit') { stop(); return; }
    if (shutdown && hasId) { respond(message.id, null, { code: -32600, message: 'Server has been shut down.' }); return; }
    if (message.method === 'textDocument/didOpen') {
      const item = params.textDocument;
      if (!item || typeof item.uri !== 'string' || typeof item.text !== 'string') return;
      const document = { uri: item.uri, version: Number.isSafeInteger(item.version) ? item.version : 0, text: item.text };
      documents.set(item.uri, document); await publishWorkspace(document); return;
    }
    if (message.method === 'textDocument/didChange') {
      const item = params.textDocument, changes = params.contentChanges, document = documents.get(item?.uri);
      if (!item || !document || !Array.isArray(changes) || !changes.length) return;
      const latest = changes[changes.length - 1]; if (!latest || typeof latest.text !== 'string') return;
      document.text = latest.text; document.version = Number.isSafeInteger(item.version) ? item.version : document.version + 1; await publishWorkspace(document); return;
    }
    if (message.method === 'textDocument/didClose') {
      const uri = params.textDocument?.uri;
      if (typeof uri === 'string') {
        const closing = documents.get(uri);
        const project = closing && filePath(uri) ? await findProjectForFile(filePath(uri)) : null;
        documents.delete(uri);
        send({ jsonrpc: '2.0', method: 'textDocument/publishDiagnostics', params: { uri, diagnostics: [] } });
        if (project) {
          const remaining = [...documents.values()].find(item => {
            const path = filePath(item.uri);
            return path && isInside(project.root, resolve(path));
          });
          if (remaining) await publishWorkspace(remaining);
        }
      }
      return;
    }
    if (message.method === 'textDocument/completion' && hasId) {
      const doc = documents.get(params.textDocument?.uri);
      const declared = [...documents.values()].flatMap(owner => symbols(owner)
        .filter(item => owner.uri === doc?.uri || item.exported)
        .map(item => ({
          label: item.name,
          kind: item.kind,
          detail: owner.uri === doc?.uri ? item.declaration : 'Exported from ' + fileName(owner.uri)
        })));
      for (const binding of doc ? namedImports(doc) : []) {
        declared.push({ label: binding.local, kind: 12, detail: 'Imported from ' + binding.source });
      }
      const items = [...KEYWORDS.map(label => ({ label, kind: 14, detail: 'Vundeka language keyword' })),
        ...BUILTINS.map(label => ({ label, kind: 3, detail: 'Vundeka standard UI/runtime function' })), ...declared];
      respond(message.id, { isIncomplete: false, items: [...new Map(items.map(item => [item.label, item])).values()] }); return;
    }
    if (message.method === 'textDocument/documentSymbol' && hasId) {
      const doc = documents.get(params.textDocument?.uri);
      respond(message.id, doc ? symbols(doc).map(({ declaration, exported, ...item }) => item) : []); return;
    }
    if (message.method === 'textDocument/definition' && hasId) {
      const doc = documents.get(params.textDocument?.uri);
      const token = doc && identifierTokenAt(doc, params.position);
      const target = doc && token ? resolveSymbolTarget(doc, token.value, documents) : null;
      respond(message.id, target ? [{ uri: target.document.uri, range: target.symbol.selectionRange }] : null); return;
    }
    if (message.method === 'textDocument/references' && hasId) {
      const doc = documents.get(params.textDocument?.uri);
      const token = doc && identifierTokenAt(doc, params.position);
      const target = doc && token ? resolveSymbolTarget(doc, token.value, documents) : null;
      respond(message.id, target
        ? referencesForSymbol(target.document, target.symbol.name, documents)
        : (token ? occurrences(doc, token.value) : [])); return;
    }
    if (message.method === 'workspace/symbol' && hasId) {
      const query = typeof params.query === 'string' ? params.query.toLowerCase() : '';
      const items = [...documents.values()].flatMap(doc => symbols(doc).map(item => ({
        name: item.name, kind: item.kind, location: { uri: doc.uri, range: item.selectionRange }
      }))).filter(item => item.name.toLowerCase().includes(query));
      respond(message.id, items); return;
    }
    if (message.method === 'textDocument/prepareRename' && hasId) {
      const doc = documents.get(params.textDocument?.uri);
      const target = doc ? renameTargetAt(doc, params.position, documents) : null;
      respond(message.id, target ? {
        range: tokenRange(target.token, doc.text),
        placeholder: target.token.value
      } : null);
      return;
    }
    if (message.method === 'textDocument/rename' && hasId) {
      const doc = documents.get(params.textDocument?.uri);
      const target = doc ? renameTargetAt(doc, params.position, documents) : null;
      if (!target) {
        respond(message.id, null, { code: -32602, message: 'The selected symbol cannot be renamed safely.' });
        return;
      }
      const workspaceEdit = buildRenameEdits(target, params.newName, documents);
      if (!workspaceEdit) {
        respond(message.id, null, { code: -32602, message: 'The new name is invalid or conflicts with an existing binding.' });
        return;
      }
      respond(message.id, workspaceEdit);
      return;
    }
    if (message.method === 'textDocument/hover' && hasId) {
      const uri = params.textDocument?.uri, doc = documents.get(uri);
      const token = doc && identifierTokenAt(doc, params.position);
      const value = doc && token ? hoverSignature(doc, token.value, params.position, documents) : null;
      respond(message.id, value ? { contents: { kind: 'markdown', value } } : null);
      return;
    }
    if (hasId) respond(message.id, null, { code: -32601, message: 'Method not found: ' + message.method });
  }
  function onData(chunk) {
    buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    while (true) {
      const separator = buffer.indexOf('\r\n\r\n'); if (separator < 0) return;
      const header = buffer.subarray(0, separator).toString('ascii'), match = /^Content-Length:\s*(\d+)\s*$/im.exec(header);
      if (!match) { buffer = buffer.subarray(separator + 4); errorOutput.write('Vundeka language server: missing Content-Length.\n'); continue; }
      const length = Number(match[1]); if (!Number.isSafeInteger(length) || length < 0 || length > 8 * 1024 * 1024) { buffer = Buffer.alloc(0); errorOutput.write('Vundeka language server: invalid frame length.\n'); return; }
      const end = separator + 4 + length; if (buffer.length < end) return;
      const body = buffer.subarray(separator + 4, end); buffer = buffer.subarray(end);
      let message; try { message = JSON.parse(body.toString('utf8')); } catch { errorOutput.write('Vundeka language server: malformed JSON-RPC message.\n'); continue; }
      queue = queue.then(() => handle(message)).catch(error => { errorOutput.write('Vundeka language server: ' + String(error?.message || error) + '\n'); if (Object.prototype.hasOwnProperty.call(message || {}, 'id')) respond(message.id, null, { code: -32603, message: 'Internal language-server error.' }); });
    }
  }
  function start() { if (started) return; started = true; input.on('data', onData); input.resume?.(); }
  function stop() { if (!started) return; input.removeListener('data', onData); started = false; documents.clear(); }
  return Object.freeze({ start, stop });
}

export function startLanguageServer() { const server = createLanguageServer({ input: process.stdin, output: process.stdout }); server.start(); return server; }
