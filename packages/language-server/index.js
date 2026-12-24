import { compile } from '../compiler/index.js';
import { fileURLToPath } from 'node:url';

const KEYWORDS = ['app','page','component','function','async','await','const','let','if','else','for','in','while','break','continue','return','state','import','export','tool','agent'];

function fileName(uri) {
  try { const url = new URL(uri); return url.protocol === 'file:' ? fileURLToPath(url) : uri; }
  catch { return uri; }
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
  const publish = document => { const result = compile(document.text, { fileName: fileName(document.uri) }); send({ jsonrpc: '2.0', method: 'textDocument/publishDiagnostics', params: { uri: document.uri, version: document.version, diagnostics: result.diagnostics.map(diagnostic) } }); };
  async function handle(message) {
    if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return;
    const hasId = Object.prototype.hasOwnProperty.call(message, 'id');
    const params = message.params || {};
    if (message.method === 'initialize') { respond(message.id, { capabilities: { textDocumentSync: { openClose: true, change: 1 }, completionProvider: { resolveProvider: false, triggerCharacters: ['.', ':'] }, hoverProvider: true }, serverInfo: { name: 'vundeka-language-server', version: '0.1.0-alpha.1' } }); return; }
    if (message.method === 'initialized') return;
    if (message.method === 'shutdown') { shutdown = true; respond(message.id, null); return; }
    if (message.method === 'exit') { stop(); return; }
    if (shutdown && hasId) { respond(message.id, null, { code: -32600, message: 'Server has been shut down.' }); return; }
    if (message.method === 'textDocument/didOpen') {
      const item = params.textDocument;
      if (!item || typeof item.uri !== 'string' || typeof item.text !== 'string') return;
      const document = { uri: item.uri, version: Number.isSafeInteger(item.version) ? item.version : 0, text: item.text };
      documents.set(item.uri, document); publish(document); return;
    }
    if (message.method === 'textDocument/didChange') {
      const item = params.textDocument, changes = params.contentChanges, document = documents.get(item?.uri);
      if (!item || !document || !Array.isArray(changes) || !changes.length) return;
      const latest = changes[changes.length - 1]; if (!latest || typeof latest.text !== 'string') return;
      document.text = latest.text; document.version = Number.isSafeInteger(item.version) ? item.version : document.version + 1; publish(document); return;
    }
    if (message.method === 'textDocument/didClose') {
      const uri = params.textDocument?.uri;
      if (typeof uri === 'string') { documents.delete(uri); send({ jsonrpc: '2.0', method: 'textDocument/publishDiagnostics', params: { uri, diagnostics: [] } }); }
      return;
    }
    if (message.method === 'textDocument/completion' && hasId) { respond(message.id, { isIncomplete: false, items: KEYWORDS.map(label => ({ label, kind: 14, detail: 'Vundeka language keyword' })) }); return; }
    if (message.method === 'textDocument/hover' && hasId) {
      const uri = params.textDocument?.uri, doc = documents.get(uri), line = doc?.text.split(/\r\n|\r|\n/)[params.position?.line] || '', character = params.position?.character || 0, word = /[A-Za-z_][A-Za-z0-9_]*$/.exec(line.slice(0, character))?.[0];
      respond(message.id, word && KEYWORDS.includes(word) ? { contents: { kind: 'markdown', value: '**Vundeka keyword**: ' + word } } : null); return;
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
