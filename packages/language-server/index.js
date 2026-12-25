import { compile, tokenize, parseModuleWithDiagnostics } from '../compiler/index.js';
import { compileProject } from '../compiler/node.js';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const KEYWORDS = ['app','page','component','function','async','await','const','let','if','else','for','in','while','break','continue','return','state','import','export','tool','agent'];

const BUILTINS = ['text','heading','button','card','column','row','grid','input','form','each','set','increment','decrement','formatCurrency','slugify','clamp'];
const DECLARATION = /^\\s*(?:export\\s+)?(?:(?:async)\\s+)?(function|component|const|tool|agent|app|page|state)\\s+([A-Za-z_][A-Za-z0-9_]*)/;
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
  try { return parseModuleWithDiagnostics(document.text).ast || null; }
  catch { return null; }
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
    if (message.method === 'initialize') { respond(message.id, { capabilities: { textDocumentSync: { openClose: true, change: 1 }, completionProvider: { resolveProvider: false, triggerCharacters: ['.', ':'] }, hoverProvider: true, documentSymbolProvider: true, definitionProvider: true, referencesProvider: true, workspaceSymbolProvider: true }, serverInfo: { name: 'vundeka-language-server', version: '0.1.0-alpha.2' } }); return; }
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
      const word = doc && wordAt(doc, params.position)?.word;
      const target = doc && word ? resolveSymbolTarget(doc, word, documents) : null;
      respond(message.id, target ? [{ uri: target.document.uri, range: target.symbol.selectionRange }] : null); return;
    }
    if (message.method === 'textDocument/references' && hasId) {
      const doc = documents.get(params.textDocument?.uri);
      const word = doc && wordAt(doc, params.position)?.word;
      const target = doc && word ? resolveSymbolTarget(doc, word, documents) : null;
      respond(message.id, target
        ? referencesForSymbol(target.document, target.symbol.name, documents)
        : (word ? occurrences(doc, word) : [])); return;
    }
    if (message.method === 'workspace/symbol' && hasId) {
      const query = typeof params.query === 'string' ? params.query.toLowerCase() : '';
      const items = [...documents.values()].flatMap(doc => symbols(doc).map(item => ({
        name: item.name, kind: item.kind, location: { uri: doc.uri, range: item.selectionRange }
      }))).filter(item => item.name.toLowerCase().includes(query));
      respond(message.id, items); return;
    }
    if (message.method === 'textDocument/hover' && hasId) {
      const uri = params.textDocument?.uri, doc = documents.get(uri);
      const word = doc && wordAt(doc, params.position)?.word;
      const target = doc && word ? resolveSymbolTarget(doc, word, documents) : null;
      const found = target?.symbol || (word && doc ? symbols(doc).find(item => item.name === word) : null);
      const value = found
        ? '**Vundeka declaration**\n\n' + found.declaration
        : word && KEYWORDS.includes(word) ? '**Vundeka keyword**: ' + word : null;
      respond(message.id, value ? { contents: { kind: 'markdown', value } } : null); return;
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
