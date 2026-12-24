import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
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
  await flush();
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
  await flush();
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
  await flush();
  let messages = parseFrames(bytes);
  assert.ok(messages.find(item => item.id === 2).result.items.some(item => item.label === 'function'));
  assert.match(messages.find(item => item.id === 3).result.contents.value, /app/);

  bytes = Buffer.alloc(0);
  input.write(frame({ jsonrpc: '2.0', method: 'textDocument/didClose', params: { textDocument: { uri } } }));
  await flush();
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
  await flush();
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
