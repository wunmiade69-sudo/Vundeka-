import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createLanguageServer } from '../index.js';

function frame(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  return Buffer.concat([Buffer.from('Content-Length: ' + body.length + '\r\n\r\n'), body]);
}

function parseFrames(buffer) {
  const messages = [];
  let rest = buffer;
  while (true) {
    const separator = rest.indexOf('\r\n\r\n');
    if (separator < 0) break;
    const header = rest.subarray(0, separator).toString('ascii');
    const match = /^Content-Length:\s*(\d+)\s*$/im.exec(header);
    if (!match) break;
    const length = Number(match[1]);
    if (rest.length < separator + 4 + length) break;
    messages.push(JSON.parse(rest.subarray(separator + 4, separator + 4 + length).toString('utf8')));
    rest = rest.subarray(separator + 4 + length);
  }
  return messages;
}

const flush = () => new Promise(resolve => setImmediate(resolve));
async function waitFor(predicate, attempts = 80) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const value = predicate();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error('Timed out waiting for language-server output.');
}
async function writeProjectFile(root, path, content) {
  const target = join(root, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, 'utf8');
  return target;
}


test('language server initializes with synchronization, completion and hover capabilities', async () => {
  const input = new PassThrough(), output = new PassThrough(), server = createLanguageServer({ input, output });
  let bytes = Buffer.alloc(0);
  output.on('data', chunk => { bytes = Buffer.concat([bytes, chunk]); });
  server.start();
  input.write(frame({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { capabilities: {} } }));
  await flush();
  const response = parseFrames(bytes).find(item => item.id === 1);
  assert.equal(response.result.serverInfo.name, 'vundeka-language-server');
  assert.deepEqual(response.result.capabilities.textDocumentSync, { openClose: true, change: 1 });
  assert.ok(response.result.capabilities.completionProvider);
  assert.equal(response.result.capabilities.hoverProvider, true);
  server.stop();
});

test('publishes diagnostics on open and refreshes them after full document changes', async () => {
  const input = new PassThrough(), output = new PassThrough(), server = createLanguageServer({ input, output });
  let bytes = Buffer.alloc(0);
  output.on('data', chunk => { bytes = Buffer.concat([bytes, chunk]); });
  server.start();
  const uri = 'file:///tmp/example.vdk';
  input.write(frame({
    jsonrpc: '2.0', method: 'textDocument/didOpen',
    params: { textDocument: { uri, languageId: 'vundeka', version: 1, text: 'import UI from "vundeka/ui"\napp Broken { page Home { text("unterminated") }\n' } }
  }));
  await waitFor(() => parseFrames(bytes).some(item => item.method === 'textDocument/publishDiagnostics'));
  const first = parseFrames(bytes).find(item => item.method === 'textDocument/publishDiagnostics');
  assert.ok(first.params.diagnostics.length > 0);
  assert.equal(first.params.version, 1);

  bytes = Buffer.alloc(0);
  input.write(frame({
    jsonrpc: '2.0', method: 'textDocument/didChange',
    params: {
      textDocument: { uri, version: 2 },
      contentChanges: [{ text: 'import UI from "vundeka/ui"\napp Good { page Home { text("ok") } }\n' }]
    }
  }));
  await waitFor(() => parseFrames(bytes).some(item => item.method === 'textDocument/publishDiagnostics' && item.params.version === 2));
  const second = parseFrames(bytes).find(item => item.method === 'textDocument/publishDiagnostics');
  assert.equal(second.params.version, 2);
  assert.deepEqual(second.params.diagnostics, []);
  server.stop();
});

test('supports keyword completion, hover and clearing diagnostics on close', async () => {
  const input = new PassThrough(), output = new PassThrough(), server = createLanguageServer({ input, output });
  let bytes = Buffer.alloc(0);
  output.on('data', chunk => { bytes = Buffer.concat([bytes, chunk]); });
  server.start();
  const uri = 'file:///tmp/editor.vdk';
  input.write(frame({
    jsonrpc: '2.0', method: 'textDocument/didOpen',
    params: { textDocument: { uri, version: 1, text: 'import UI from "vundeka/ui"\napp A { page Home { text("ok") } }' } }
  }));
  input.write(frame({ jsonrpc: '2.0', id: 2, method: 'textDocument/completion', params: {} }));
  input.write(frame({
    jsonrpc: '2.0', id: 3, method: 'textDocument/hover',
    params: { textDocument: { uri }, position: { line: 1, character: 3 } }
  }));
  await waitFor(() => {
    const messages = parseFrames(bytes);
    return messages.some(item => item.id === 2) && messages.some(item => item.id === 3);
  });
  let messages = parseFrames(bytes);
  assert.ok(messages.find(item => item.id === 2).result.items.some(item => item.label === 'function'));
  assert.match(messages.find(item => item.id === 3).result.contents.value, /app/);

  bytes = Buffer.alloc(0);
  input.write(frame({ jsonrpc: '2.0', method: 'textDocument/didClose', params: { textDocument: { uri } } }));
  await waitFor(() => parseFrames(bytes).some(item =>
    item.method === 'textDocument/publishDiagnostics' && item.params.uri === uri
  ));
  messages = parseFrames(bytes);
  assert.deepEqual(messages[0].params.diagnostics, []);
  server.stop();
});



test('language server indexes declarations for completion, definition, references and workspace symbols', async () => {
  const input = new PassThrough(), output = new PassThrough(), server = createLanguageServer({ input, output });
  let bytes = Buffer.alloc(0);
  output.on('data', chunk => { bytes = Buffer.concat([bytes, chunk]); });
  server.start();
  const uri = 'file:///tmp/symbols.vdk';
  const source = [
    'import UI from "vundeka/ui"',
    'component Label() { text("Reusable") }',
    'app Main { page Home { Label() } }'
  ].join('\n');
  input.write(frame({
    jsonrpc: '2.0', method: 'textDocument/didOpen',
    params: { textDocument: { uri, version: 1, text: source } }
  }));
  const useLine = source.split('\n')[2];
  const useCharacter = useLine.indexOf('Label') + 2;
  input.write(frame({ jsonrpc: '2.0', id: 10, method: 'textDocument/documentSymbol', params: { textDocument: { uri } } }));
  input.write(frame({ jsonrpc: '2.0', id: 11, method: 'textDocument/completion', params: { textDocument: { uri } } }));
  input.write(frame({ jsonrpc: '2.0', id: 12, method: 'textDocument/definition', params: { textDocument: { uri }, position: { line: 2, character: useCharacter } } }));
  input.write(frame({ jsonrpc: '2.0', id: 13, method: 'textDocument/references', params: { textDocument: { uri }, position: { line: 2, character: useCharacter } } }));
  input.write(frame({ jsonrpc: '2.0', id: 14, method: 'workspace/symbol', params: { query: 'Lab' } }));
  await waitFor(() => {
    const messages = parseFrames(bytes);
    return [10, 11, 12, 13, 14].every(id => messages.some(item => item.id === id));
  });
  const messages = parseFrames(bytes);
  const documentSymbols = messages.find(item => item.id === 10).result;
  assert.ok(documentSymbols.some(item => item.name === 'Label'));
  assert.ok(documentSymbols.some(item => item.name === 'Main'));
  assert.ok(messages.find(item => item.id === 11).result.items.some(item => item.label === 'Label'));
  const definition = messages.find(item => item.id === 12).result;
  assert.equal(definition[0].uri, uri);
  assert.equal(definition[0].range.start.line, 1);
  assert.equal(messages.find(item => item.id === 13).result.length, 2);
  assert.equal(messages.find(item => item.id === 14).result[0].name, 'Label');
  server.stop();
});

test('project diagnostics include unsaved imported-module buffers and map errors to the owning document', async t => {
  const root = await mkdtemp(join(tmpdir(), 'vundeka-lsp-project-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const entryPath = await writeProjectFile(root, 'src/main.vdk', [
    'import UI from "vundeka/ui"',
    'import { Label } from "./components/label"',
    'app Main { page Home { Label() } }'
  ].join('\n'));
  const modulePath = await writeProjectFile(root, 'src/components/label.vdk',
    'export component Label() { text("saved module") }');
  await writeProjectFile(root, 'vundeka.json', JSON.stringify({
    name: 'lsp-project',
    version: '0.1.0',
    language: 'vundeka',
    entry: 'src/main.vdk'
  }));

  const entryUri = pathToFileURL(entryPath).href;
  const moduleUri = pathToFileURL(modulePath).href;
  const input = new PassThrough(), output = new PassThrough();
  const server = createLanguageServer({ input, output });
  let bytes = Buffer.alloc(0);
  output.on('data', chunk => { bytes = Buffer.concat([bytes, chunk]); });
  server.start();

  const entrySource = [
    'import UI from "vundeka/ui"',
    'import { Label } from "./components/label"',
    'app Main { page Home { Label() } }'
  ].join('\n');
  input.write(frame({
    jsonrpc: '2.0',
    method: 'textDocument/didOpen',
    params: { textDocument: { uri: entryUri, version: 1, text: entrySource } }
  }));
  await waitFor(() => parseFrames(bytes).some(item =>
    item.method === 'textDocument/publishDiagnostics' && item.params.uri === entryUri
  ));

  bytes = Buffer.alloc(0);
  const unsavedModule = 'export component Label() { text(missingEditorValue) }';
  input.write(frame({
    jsonrpc: '2.0',
    method: 'textDocument/didOpen',
    params: { textDocument: { uri: moduleUri, version: 1, text: unsavedModule } }
  }));
  await waitFor(() => parseFrames(bytes).some(item =>
    item.method === 'textDocument/publishDiagnostics' &&
    item.params.uri === moduleUri &&
    item.params.diagnostics.some(diagnostic => /missingEditorValue/.test(diagnostic.message))
  ));
  let messages = parseFrames(bytes);
  const moduleDiagnostics = messages.filter(item =>
    item.method === 'textDocument/publishDiagnostics' && item.params.uri === moduleUri
  ).at(-1);
  assert.ok(moduleDiagnostics.params.diagnostics.some(item => /missingEditorValue/.test(item.message)));
  const entryDiagnostics = messages.filter(item =>
    item.method === 'textDocument/publishDiagnostics' && item.params.uri === entryUri
  ).at(-1);
  assert.deepEqual(entryDiagnostics.params.diagnostics, []);

  bytes = Buffer.alloc(0);
  input.write(frame({
    jsonrpc: '2.0',
    method: 'textDocument/didChange',
    params: {
      textDocument: { uri: moduleUri, version: 2 },
      contentChanges: [{ text: 'export component Label() { text("fixed in editor") }' }]
    }
  }));
  await waitFor(() => parseFrames(bytes).some(item =>
    item.method === 'textDocument/publishDiagnostics' &&
    item.params.uri === moduleUri &&
    item.params.version === 2
  ));
  messages = parseFrames(bytes);
  const fixed = messages.filter(item =>
    item.method === 'textDocument/publishDiagnostics' && item.params.uri === moduleUri
  ).at(-1);
  assert.deepEqual(fixed.params.diagnostics, []);
  server.stop();
});

test('project language server resolves aliased imports across open files for completion, definition, references and hover', async t => {
  const root = await mkdtemp(join(tmpdir(), 'vundeka-lsp-symbols-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const entryPath = await writeProjectFile(root, 'src/main.vdk', '');
  const modulePath = await writeProjectFile(root, 'src/components/label.vdk', '');
  await writeProjectFile(root, 'vundeka.json', JSON.stringify({
    name: 'lsp-symbols',
    version: '0.1.0',
    language: 'vundeka',
    entry: 'src/main.vdk'
  }));
  const entryUri = pathToFileURL(entryPath).href;
  const moduleUri = pathToFileURL(modulePath).href;
  const moduleSource = [
    'import UI from "vundeka/ui"',
    'export component Label() { text("Reusable") }'
  ].join('\n');
  const entrySource = [
    'import UI from "vundeka/ui"',
    'import { Label as Badge } from "./components/label"',
    'app Main { page Home { Badge() } }'
  ].join('\n');

  const input = new PassThrough(), output = new PassThrough();
  const server = createLanguageServer({ input, output });
  let bytes = Buffer.alloc(0);
  output.on('data', chunk => { bytes = Buffer.concat([bytes, chunk]); });
  server.start();
  input.write(frame({
    jsonrpc: '2.0',
    method: 'textDocument/didOpen',
    params: { textDocument: { uri: moduleUri, version: 1, text: moduleSource } }
  }));
  input.write(frame({
    jsonrpc: '2.0',
    method: 'textDocument/didOpen',
    params: { textDocument: { uri: entryUri, version: 1, text: entrySource } }
  }));
  await waitFor(() => parseFrames(bytes).some(item =>
    item.method === 'textDocument/publishDiagnostics' && item.params.uri === entryUri
  ));
  bytes = Buffer.alloc(0);

  const useLine = entrySource.split('\n')[2];
  const useCharacter = useLine.indexOf('Badge') + 2;
  input.write(frame({
    jsonrpc: '2.0', id: 21, method: 'textDocument/definition',
    params: { textDocument: { uri: entryUri }, position: { line: 2, character: useCharacter } }
  }));
  input.write(frame({
    jsonrpc: '2.0', id: 22, method: 'textDocument/references',
    params: { textDocument: { uri: moduleUri }, position: { line: 1, character: 20 } }
  }));
  input.write(frame({
    jsonrpc: '2.0', id: 23, method: 'textDocument/completion',
    params: { textDocument: { uri: entryUri }, position: { line: 2, character: useCharacter } }
  }));
  input.write(frame({
    jsonrpc: '2.0', id: 24, method: 'textDocument/hover',
    params: { textDocument: { uri: entryUri }, position: { line: 2, character: useCharacter } }
  }));
  await waitFor(() => {
    const messages = parseFrames(bytes);
    return [21, 22, 23, 24].every(id => messages.some(item => item.id === id));
  });

  const messages = parseFrames(bytes);
  const definition = messages.find(item => item.id === 21).result;
  assert.equal(definition[0].uri, moduleUri);
  assert.equal(definition[0].range.start.line, 1);

  const references = messages.find(item => item.id === 22).result;
  assert.ok(references.some(item => item.uri === moduleUri && item.range.start.line === 1));
  assert.ok(references.some(item => item.uri === entryUri && item.range.start.line === 1));
  assert.ok(references.some(item => item.uri === entryUri && item.range.start.line === 2));

  const completion = messages.find(item => item.id === 23).result.items;
  assert.ok(completion.some(item => item.label === 'Label'));
  assert.ok(completion.some(item => item.label === 'Badge'));

  const hover = messages.find(item => item.id === 24).result;
  assert.match(hover.contents.value, /export component Label/);
  server.stop();
});

test('rename edits only lexical component references, supports imported aliases, and refuses strings', async t => {
  const root = await mkdtemp(join(tmpdir(), 'vundeka-lsp-rename-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const modulePath = await writeProjectFile(root, 'src/components/label.vdk', [
    'import UI from "vundeka/ui"',
    'export component Label() {',
    '  text("Label is a string, not a symbol")',
    '  // Label in a comment is not a reference',
    '}'
  ].join('\n'));
  const entryPath = await writeProjectFile(root, 'src/main.vdk', [
    'import UI from "vundeka/ui"',
    'import { Label as Badge } from "./components/label"',
    'app Main { page Home { Badge() } }'
  ].join('\n'));
  await writeProjectFile(root, 'vundeka.json', JSON.stringify({
    name: 'lsp-rename',
    version: '0.1.0',
    language: 'vundeka',
    entry: 'src/main.vdk'
  }));

  const moduleUri = pathToFileURL(modulePath).href;
  const entryUri = pathToFileURL(entryPath).href;
  const moduleText = [
    'import UI from "vundeka/ui"',
    'export component Label() {',
    '  text("Label is a string, not a symbol")',
    '  // Label in a comment is not a reference',
    '}'
  ].join('\n');
  const entryText = [
    'import UI from "vundeka/ui"',
    'import { Label as Badge } from "./components/label"',
    'app Main { page Home { Badge() } }'
  ].join('\n');

  const input = new PassThrough(), output = new PassThrough();
  const server = createLanguageServer({ input, output });
  let bytes = Buffer.alloc(0);
  output.on('data', chunk => { bytes = Buffer.concat([bytes, chunk]); });
  server.start();
  input.write(frame({
    jsonrpc: '2.0', method: 'textDocument/didOpen',
    params: { textDocument: { uri: moduleUri, version: 1, text: moduleText } }
  }));
  input.write(frame({
    jsonrpc: '2.0', method: 'textDocument/didOpen',
    params: { textDocument: { uri: entryUri, version: 1, text: entryText } }
  }));
  await waitFor(() => parseFrames(bytes).some(item =>
    item.method === 'textDocument/publishDiagnostics' && item.params.uri === entryUri
  ));
  bytes = Buffer.alloc(0);

  const declarationLine = moduleText.split('\n')[1];
  const declarationCharacter = declarationLine.indexOf('Label') + 2;
  input.write(frame({
    jsonrpc: '2.0', id: 31, method: 'textDocument/prepareRename',
    params: { textDocument: { uri: moduleUri }, position: { line: 1, character: declarationCharacter } }
  }));
  input.write(frame({
    jsonrpc: '2.0', id: 32, method: 'textDocument/rename',
    params: {
      textDocument: { uri: moduleUri },
      position: { line: 1, character: declarationCharacter },
      newName: 'Card'
    }
  }));
  const stringLine = moduleText.split('\n')[2];
  input.write(frame({
    jsonrpc: '2.0', id: 33, method: 'textDocument/prepareRename',
    params: {
      textDocument: { uri: moduleUri },
      position: { line: 2, character: stringLine.indexOf('Label') + 2 }
    }
  }));
  await waitFor(() => [31, 32, 33].every(id => parseFrames(bytes).some(item => item.id === id)));
  const messages = parseFrames(bytes);
  const prepared = messages.find(item => item.id === 31).result;
  assert.equal(prepared.placeholder, 'Label');
  const edit = messages.find(item => item.id === 32).result;
  assert.ok(edit.changes[moduleUri].some(item => item.newText === 'Card'));
  assert.deepEqual(edit.changes[entryUri].map(item => item.newText), ['Card']);
  assert.equal(edit.changes[moduleUri].length, 1); // string/comment contents are excluded
  assert.equal(messages.find(item => item.id === 33).result, null);

  bytes = Buffer.alloc(0);
  const aliasLine = entryText.split('\n')[2];
  input.write(frame({
    jsonrpc: '2.0', id: 34, method: 'textDocument/rename',
    params: {
      textDocument: { uri: entryUri },
      position: { line: 2, character: aliasLine.indexOf('Badge') + 2 },
      newName: 'Pill'
    }
  }));
  await waitFor(() => parseFrames(bytes).some(item => item.id === 34));
  const aliasEdit = parseFrames(bytes).find(item => item.id === 34).result;
  assert.equal(aliasEdit.changes[moduleUri], undefined);
  assert.deepEqual(aliasEdit.changes[entryUri].map(item => item.newText), ['Pill', 'Pill']);
  server.stop();
});

test('semantic hovers show imported function signatures, local parameter types and app state types', async t => {
  const root = await mkdtemp(join(tmpdir(), 'vundeka-lsp-types-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const modulePath = await writeProjectFile(root, 'src/lib.vdk', [
    'import UI from "vundeka/ui"',
    'export function greet(name: string): string {',
    '  return name;',
    '}'
  ].join('\n'));
  const entryPath = await writeProjectFile(root, 'src/main.vdk', [
    'import UI from "vundeka/ui"',
    'import { greet } from "./lib"',
    'app Main {',
    '  state selected: string | null = null',
    '  page Home {',
    '    text(greet("Ada"))',
    '    text(selected)',
    '  }',
    '}'
  ].join('\n'));
  await writeProjectFile(root, 'vundeka.json', JSON.stringify({
    name: 'lsp-types',
    version: '0.1.0',
    language: 'vundeka',
    entry: 'src/main.vdk'
  }));
  const moduleUri = pathToFileURL(modulePath).href;
  const entryUri = pathToFileURL(entryPath).href;
  const moduleText = [
    'import UI from "vundeka/ui"',
    'export function greet(name: string): string {',
    '  return name;',
    '}'
  ].join('\n');
  const entryText = [
    'import UI from "vundeka/ui"',
    'import { greet } from "./lib"',
    'app Main {',
    '  state selected: string | null = null',
    '  page Home {',
    '    text(greet("Ada"))',
    '    text(selected)',
    '  }',
    '}'
  ].join('\n');

  const input = new PassThrough(), output = new PassThrough();
  const server = createLanguageServer({ input, output });
  let bytes = Buffer.alloc(0);
  output.on('data', chunk => { bytes = Buffer.concat([bytes, chunk]); });
  server.start();
  input.write(frame({
    jsonrpc: '2.0', method: 'textDocument/didOpen',
    params: { textDocument: { uri: moduleUri, version: 1, text: moduleText } }
  }));
  input.write(frame({
    jsonrpc: '2.0', method: 'textDocument/didOpen',
    params: { textDocument: { uri: entryUri, version: 1, text: entryText } }
  }));
  await waitFor(() => parseFrames(bytes).some(item =>
    item.method === 'textDocument/publishDiagnostics' && item.params.uri === entryUri
  ));
  bytes = Buffer.alloc(0);

  const functionLine = entryText.split('\n')[5];
  const stateLine = entryText.split('\n')[6];
  input.write(frame({
    jsonrpc: '2.0', id: 41, method: 'textDocument/hover',
    params: {
      textDocument: { uri: entryUri },
      position: { line: 5, character: functionLine.indexOf('greet') + 2 }
    }
  }));
  input.write(frame({
    jsonrpc: '2.0', id: 42, method: 'textDocument/hover',
    params: {
      textDocument: { uri: moduleUri },
      position: { line: 2, character: '  return name;'.indexOf('name') + 2 }
    }
  }));
  input.write(frame({
    jsonrpc: '2.0', id: 43, method: 'textDocument/hover',
    params: {
      textDocument: { uri: entryUri },
      position: { line: 6, character: stateLine.indexOf('selected') + 2 }
    }
  }));
  await waitFor(() => [41, 42, 43].every(id => parseFrames(bytes).some(item => item.id === id)));
  const messages = parseFrames(bytes);
  assert.match(messages.find(item => item.id === 41).result.contents.value, /function greet\(name: string\): string/);
  assert.match(messages.find(item => item.id === 42).result.contents.value, /parameter name: string/);
  assert.match(messages.find(item => item.id === 43).result.contents.value, /state selected: string \| null/);
  server.stop();
});

test('rename refuses shadowed or ambiguous symbols and conflicting or reserved destination names', async t => {
  const root = await mkdtemp(join(tmpdir(), 'vundeka-lsp-rename-safe-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const modulePath = await writeProjectFile(root, 'src/components/label.vdk', [
    'import UI from "vundeka/ui"',
    'export component Label() { text("label") }',
    'function render(Label: string): string {',
    '  return Label;',
    '}'
  ].join('\\n'));
  const entryPath = await writeProjectFile(root, 'src/main.vdk', [
    'import UI from "vundeka/ui"',
    'import { Label } from "./components/label"',
    'app Main { page Home { Label() } }'
  ].join('\\n'));
  await writeProjectFile(root, 'vundeka.json', JSON.stringify({
    name: 'lsp-rename-safe',
    version: '0.1.0',
    language: 'vundeka',
    entry: 'src/main.vdk'
  }));
  const moduleUri = pathToFileURL(modulePath).href;
  const entryUri = pathToFileURL(entryPath).href;
  const moduleText = [
    'import UI from "vundeka/ui"',
    'export component Label() { text("label") }',
    'function render(Label: string): string {',
    '  return Label;',
    '}'
  ].join('\\n');
  const entryText = [
    'import UI from "vundeka/ui"',
    'import { Label } from "./components/label"',
    'app Main { page Home { Label() } }'
  ].join('\\n');

  const input = new PassThrough(), output = new PassThrough();
  const server = createLanguageServer({ input, output });
  let bytes = Buffer.alloc(0);
  output.on('data', chunk => { bytes = Buffer.concat([bytes, chunk]); });
  server.start();
  input.write(frame({
    jsonrpc: '2.0', method: 'textDocument/didOpen',
    params: { textDocument: { uri: moduleUri, version: 1, text: moduleText } }
  }));
  input.write(frame({
    jsonrpc: '2.0', method: 'textDocument/didOpen',
    params: { textDocument: { uri: entryUri, version: 1, text: entryText } }
  }));
  await waitFor(() => parseFrames(bytes).some(item =>
    item.method === 'textDocument/publishDiagnostics' && item.params.uri === entryUri
  ));
  bytes = Buffer.alloc(0);

  input.write(frame({
    jsonrpc: '2.0', id: 51, method: 'textDocument/prepareRename',
    params: {
      textDocument: { uri: moduleUri },
      position: { line: 1, character: moduleText.split('\\n')[1].indexOf('Label') + 2 }
    }
  }));
  input.write(frame({
    jsonrpc: '2.0', id: 52, method: 'textDocument/rename',
    params: {
      textDocument: { uri: moduleUri },
      position: { line: 1, character: moduleText.split('\\n')[1].indexOf('Label') + 2 },
      newName: 'text'
    }
  }));
  await waitFor(() => [51, 52].every(id => parseFrames(bytes).some(item => item.id === id)));
  const messages = parseFrames(bytes);
  assert.equal(messages.find(item => item.id === 51).result, null);
  assert.equal(messages.find(item => item.id === 52).error.code, -32602);
  server.stop();
});
