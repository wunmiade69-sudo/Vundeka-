import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';
import { runIsolatedBuild } from './isolate.js';

const HMR_CLIENT = `let retryDelay = 250;
let overlay;

function showError(message) {
  if (!overlay) {
    overlay = document.createElement('pre');
    overlay.id = '__vundeka_error';
    Object.assign(overlay.style, {
      position: 'fixed', inset: '12px', zIndex: '2147483647',
      margin: '0', padding: '18px', overflow: 'auto',
      borderRadius: '10px', background: '#241617', color: '#ffd9d9',
      border: '1px solid #a64b4b', whiteSpace: 'pre-wrap',
      font: '13px/1.5 ui-monospace, monospace'
    });
    document.body.append(overlay);
  }
  overlay.textContent = 'Vundeka development error\\n\\n' + message;
}

function clearError() {
  overlay?.remove();
  overlay = undefined;
}

function connect() {
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(scheme + '//' + location.host + '/__vundeka/ws');
  socket.addEventListener('open', () => {
    retryDelay = 250;
    clearError();
  });
  socket.addEventListener('message', async event => {
    let message;
    try { message = JSON.parse(event.data); }
    catch { showError('The development server sent an invalid update message.'); return; }
    const data = message.data || {};
    if (message.type === 'reload') {
      location.reload();
    } else if (message.type === 'css-update') {
      for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
        const url = new URL(link.href);
        url.searchParams.set('__vundeka', String(data.version));
        link.href = url.href;
      }
    } else if (message.type === 'js-update') {
      const hotApp = globalThis.__VUNDEKA_HMR_APP__;
      if (!hotApp || typeof hotApp.update !== 'function') {
        location.reload();
        return;
      }
      try {
        await hotApp.update(data.version, data);
      } catch (error) {
        console.error('Vundeka HMR update failed; reloading the page.', error);
        location.reload();
      }
    } else if (message.type === 'build-error') {
      showError(data.message || 'Build failed. Check the terminal for details.');
    } else if (message.type === 'build-ok') {
      clearError();
    }
  });
  socket.addEventListener('close', () => {
    showError('The development server connection closed. Reconnecting…');
    setTimeout(connect, retryDelay);
    retryDelay = Math.min(5000, retryDelay * 2);
  });
  socket.addEventListener('error', () => socket.close());
}

connect();
`;

const HMR_BOOTSTRAP = `const applicationUrl = new URL('/app.js', import.meta.url);
const initialUrl = new URL(applicationUrl);
initialUrl.searchParams.set('__vundeka', '1');
const initialModule = await import(initialUrl.href);

let appliedVersion = 1;
let updateQueue = Promise.resolve();
globalThis.__VUNDEKA_HMR_APP__ = {
  current: initialModule,
  update(version, details = {}) {
    // Serialize replacements so rapid edits cannot dispose a newer module
    // or allow an older import to overwrite the latest successful build.
    updateQueue = updateQueue.catch(() => {}).then(async () => {
      const nextVersion = Number(version);
      if (!Number.isSafeInteger(nextVersion) || nextVersion <= appliedVersion) return;
      if (details.graphVersion !== undefined && Number(details.graphVersion) !== nextVersion) {
        location.reload();
        return;
      }
      if (details.changedModules !== undefined &&
          (!Array.isArray(details.changedModules) ||
           !details.changedModules.every(path => typeof path === 'string'))) {
        location.reload();
        return;
      }
      const previous = this.current;
      if (!previous || typeof previous.__paxiDispose !== 'function') {
        location.reload();
        return;
      }
      try {
        previous.__paxiDispose();
        const updateUrl = new URL(applicationUrl);
        updateUrl.searchParams.set('__vundeka', String(nextVersion));
        const replacement = await import(updateUrl.href);
        if (!replacement || typeof replacement !== 'object') throw new Error('Invalid HMR replacement module.');
        this.current = replacement;
        appliedVersion = nextVersion;
      } catch (error) {
        // A failed replacement leaves the old app disposed; recover through a
        // full navigation instead of continuing in a partially updated state.
        location.reload();
        throw error;
      }
    });
    return updateQueue;
  }
};
`;

const CONTENT_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.ico', 'image/x-icon'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
  ['.otf', 'font/otf'],
  ['.wasm', 'application/wasm'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.xml', 'application/xml; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json']
]);

const IGNORED_DIRECTORIES = new Set([
  '.git', '.vundeka', 'node_modules', 'dist', 'build', 'coverage',
  '.next', '.turbo'
]);
const WATCHED_EXTENSIONS = new Set([
  '.vdk', '.paxi', '.css', '.html', '.js', '.mjs', '.json',
  '.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico',
  '.woff', '.woff2', '.ttf', '.otf'
]);
const MAX_WATCHED_FILES = 20_000;
const MAX_WEBSOCKET_CLIENTS = 32;
const MAX_WEBSOCKET_FRAME_BYTES = 64 * 1024;
const MAX_WEBSOCKET_BUFFER_BYTES = 256 * 1024;
const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

function isInside(root, target) {
  const path = relative(root, target);
  return path === '' || (!path.startsWith('..' + sep) && path !== '..' && !path.startsWith('/'));
}

function validateHost(host) {
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error('The Vundeka dev server binds to loopback only. Remote/LAN binding is not supported by this alpha.');
  }
  return host;
}

async function scanProject(root) {
  const snapshot = new Map();
  async function visit(directory, prefix = '') {
    const entries = (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!IGNORED_DIRECTORIES.has(entry.name)) {
          await visit(resolve(directory, entry.name), prefix ? prefix + '/' + entry.name : entry.name);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      const relativePath = prefix ? prefix + '/' + entry.name : entry.name;
      const extension = extname(entry.name).toLowerCase();
      const isLockFile = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock'].includes(entry.name);
      if (!WATCHED_EXTENSIONS.has(extension) && !isLockFile) continue;
      const metadata = await stat(resolve(directory, entry.name));
      snapshot.set(relativePath, `${metadata.size}:${metadata.mtimeMs}:${metadata.ctimeMs}:${metadata.ino}`);
      if (snapshot.size > MAX_WATCHED_FILES) {
        throw new Error(`Dev server watch limit exceeded: more than ${MAX_WATCHED_FILES} files are in scope.`);
      }
    }
  }
  await visit(root);
  return snapshot;
}

function diffSnapshots(previous, next) {
  const changed = [];
  for (const [path, signature] of next) {
    if (previous.get(path) !== signature) changed.push(path);
  }
  for (const path of previous.keys()) {
    if (!next.has(path)) changed.push(path);
  }
  return changed.sort();
}

function formatBuildFailure(result) {
  const messages = (result.diagnostics || []).map(item => {
    const file = item.file ? item.file + ': ' : '';
    return file + (item.message || 'Compiler error');
  });
  return messages.join('\n') || 'Compilation failed. Check the terminal for diagnostics.';
}

function safeErrorMessage(error, projectRoot) {
  let message = String(error?.message || 'Unknown build error');
  message = message.split(projectRoot).join('.');
  return message.slice(0, 6000);
}

function encodeWebSocketFrame(opcode, payload = Buffer.alloc(0)) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  let header;
  if (body.length < 126) {
    header = Buffer.from([0x80 | opcode, body.length]);
  } else if (body.length <= 0xffff) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(body.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(body.length), 2);
  }
  return Buffer.concat([header, body]);
}

function createWebSocketPeer(socket, onClose, initialData = Buffer.alloc(0)) {
  let buffer = Buffer.alloc(0);
  let closed = false;
  let notified = false;
  const notifyClosed = () => {
    if (notified) return;
    notified = true;
    onClose();
  };
  const peer = {
    send(message) {
      if (closed || socket.destroyed) return false;
      const payload = Buffer.from(JSON.stringify(message));
      if (payload.length > MAX_WEBSOCKET_FRAME_BYTES || socket.writableLength > MAX_WEBSOCKET_BUFFER_BYTES) {
        peer.close(1013, 'Client is too slow');
        return false;
      }
      return socket.write(encodeWebSocketFrame(0x1, payload));
    },
    close(code = 1000, reason = 'Server closing') {
      if (closed) return;
      closed = true;
      const reasonBytes = Buffer.from(String(reason)).subarray(0, 123);
      const payload = Buffer.alloc(2 + reasonBytes.length);
      payload.writeUInt16BE(code, 0);
      reasonBytes.copy(payload, 2);
      if (!socket.destroyed) socket.end(encodeWebSocketFrame(0x8, payload));
      notifyClosed();
    },
    receive(chunk) {
      if (closed) return;
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length > MAX_WEBSOCKET_FRAME_BYTES + 14) {
        peer.close(1009, 'Frame too large');
        return;
      }
      while (!closed && buffer.length >= 2) {
        const first = buffer[0];
        const second = buffer[1];
        const final = Boolean(first & 0x80);
        const opcode = first & 0x0f;
        const masked = Boolean(second & 0x80);
        if ((first & 0x70) !== 0 || !masked || !final) {
          peer.close(1002, 'Invalid WebSocket frame');
          return;
        }
        let payloadLength = second & 0x7f;
        let offset = 2;
        if (payloadLength === 126) {
          if (buffer.length < 4) return;
          payloadLength = buffer.readUInt16BE(2);
          offset = 4;
        } else if (payloadLength === 127) {
          if (buffer.length < 10) return;
          const longLength = buffer.readBigUInt64BE(2);
          if (longLength > BigInt(MAX_WEBSOCKET_FRAME_BYTES)) {
            peer.close(1009, 'Frame too large');
            return;
          }
          payloadLength = Number(longLength);
          offset = 10;
        }
        if ((opcode >= 0x8 && payloadLength > 125) || payloadLength > MAX_WEBSOCKET_FRAME_BYTES) {
          peer.close(1009, 'Frame too large');
          return;
        }
        const frameLength = offset + 4 + payloadLength;
        if (buffer.length < frameLength) return;
        const mask = buffer.subarray(offset, offset + 4);
        const payload = Buffer.from(buffer.subarray(offset + 4, frameLength));
        for (let index = 0; index < payload.length; index += 1) payload[index] ^= mask[index & 3];
        buffer = buffer.subarray(frameLength);

        if (opcode === 0x8) {
          closed = true;
          if (!socket.destroyed) socket.end(encodeWebSocketFrame(0x8, payload.subarray(0, 125)));
          notifyClosed();
          return;
        }
        if (opcode === 0x9) {
          if (!socket.destroyed) socket.write(encodeWebSocketFrame(0xA, payload));
        } else if (opcode === 0xA) {
          // A pong is a transport acknowledgement only.
        } else if (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) {
          peer.close(1003, 'Client messages are not supported');
          return;
        } else {
          peer.close(1002, 'Unknown WebSocket opcode');
          return;
        }
      }
    }
  };
  socket.on('data', peer.receive);
  socket.on('close', () => { closed = true; notifyClosed(); });
  socket.on('error', () => { closed = true; notifyClosed(); });
  socket.setKeepAlive?.(true, 30_000);
  socket.setNoDelay?.(true);
  if (initialData.length) peer.receive(initialData);
  return peer;
}

function isLoopbackHost(hostname) {
  return LOOPBACK_HOSTS.has(String(hostname || '').replace(/^\\[|\\]$/g, ''));
}

function isLoopbackHostHeader(header) {
  try { return isLoopbackHost(new URL('http://' + header).hostname); }
  catch { return false; }
}

function sendEvent(clients, event, data) {
  for (const client of clients) client.send({ type: event, data });
}

function rejectWebSocketUpgrade(socket, status, message, extraHeaders = '') {
  if (socket.destroyed) return;
  socket.end(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n${extraHeaders}\r\n`);
}

function acceptWebSocket(request, socket) {
  const key = request.headers['sec-websocket-key'];
  const version = request.headers['sec-websocket-version'];
  const upgrade = String(request.headers.upgrade || '').toLowerCase();
  const connection = String(request.headers.connection || '').toLowerCase().split(',').map(value => value.trim());
  if (version !== '13') {
    rejectWebSocketUpgrade(socket, 426, 'Upgrade Required', 'Sec-WebSocket-Version: 13\r\n');
    return false;
  }
  const keyBytes = typeof key === 'string' ? Buffer.from(key, 'base64') : Buffer.alloc(0);
  if (upgrade !== 'websocket' || !connection.includes('upgrade') ||
      typeof key !== 'string' || keyBytes.length !== 16 || keyBytes.toString('base64') !== key) {
    rejectWebSocketUpgrade(socket, 400, 'Bad Request');
    return false;
  }
  const accept = createHash('sha1').update(key + WEBSOCKET_GUID).digest('base64');
  socket.write([
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '',
    ''
  ].join('\r\n'));
  return true;
}

function injectClient(html) {
  const appScript = /<script\b[^>]*\bsrc\s*=\s*(["'])(?:\.\/)?app\.js(?:[?#][^"']*)?\1[^>]*>\s*<\/script>/i;
  const bootstrapTag = '<script type="module" src="/__vundeka/bootstrap.js"></script>';
  const clientTag = '<script type="module" src="/__vundeka/client.js"></script>';

  if (appScript.test(html)) html = html.replace(appScript, bootstrapTag);
  else if (!html.includes('/__vundeka/bootstrap.js')) {
    if (/<\/body>/i.test(html)) html = html.replace(/<\/body>/i, bootstrapTag + '\n</body>');
    else html += '\n' + bootstrapTag;
  }

  if (html.includes('/__vundeka/client.js')) return html;
  if (/<\/body>/i.test(html)) return html.replace(/<\/body>/i, clientTag + '\n</body>');
  return html + '\n' + clientTag;
}

/**
 * Start a loopback-only Vundeka development server.
 * CSS changes are swapped in place. Frontend app-module changes are re-imported
 * through the generated app entry; legacy and non-module changes reload the page.
 */
export async function startDevServer({
  cwd = process.cwd(),
  input,
  manifest = null,
  host = '127.0.0.1',
  port = 5173,
  pollIntervalMs = 500,
  sandbox = false,
  buildTimeoutMs = 120_000,
  memoryMb = 768,
  kernelLimitsMode = 'auto',
  kernelResourceLimits = {},
  outputDir = '.vundeka/dev-dist'
} = {}) {
  const projectRoot = resolve(cwd);
  const bindHost = validateHost(host);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) {
    throw new RangeError('port must be an integer between 0 and 65535.');
  }
  if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 100 || pollIntervalMs > 5000) {
    throw new RangeError('pollIntervalMs must be an integer between 100 and 5000.');
  }
  if (!input) throw new Error('A Vundeka entry source file is required for dev mode.');

  const outputRoot = resolve(projectRoot, outputDir);
  if (!isInside(projectRoot, outputRoot) || outputRoot === projectRoot) {
    throw new Error('Dev output must be a child directory of the project root.');
  }
  let version = 0;
  let resourceControls = null;
  let closed = false;
  let building = false;
  let scanning = false;
  let pendingChanges = [];
  let moduleGraph = Object.create(null);
  const entryPath = relative(projectRoot, resolve(projectRoot, input)).split(sep).join('/');
  let snapshot = await scanProject(projectRoot);
  const clients = new Set();

  async function performBuild(changedPaths) {
    const activeGraphPaths = new Set([...Object.keys(moduleGraph), entryPath]);
    const sourceOnlyChanges = changedPaths.length > 0 && changedPaths.every(path => ['.vdk', '.paxi'].includes(extname(path).toLowerCase()));
    if (sourceOnlyChanges && changedPaths.every(path => !activeGraphPaths.has(path))) return;
    const result = await runIsolatedBuild({
      cwd: projectRoot,
      input,
      outputDir,
      manifest,
      sandbox,
      timeoutMs: buildTimeoutMs,
      memoryMb,
      kernelLimitsMode,
      kernelResourceLimits
    });
    resourceControls = result.resourceControls || resourceControls;
    if (!result.success) {
      const message = formatBuildFailure(result);
      sendEvent(clients, 'build-error', { message });
      process.stderr.write(message + '\n');
      return;
    }

    version += 1;
    sendEvent(clients, 'build-ok', { version, incremental: result.incremental || null });

    const previousGraph = moduleGraph;
    const nextGraph = result.moduleGraph || {};
    const graphEntries = new Set([...Object.keys(previousGraph), ...Object.keys(nextGraph), entryPath]);
    const cssChanges = changedPaths.filter(path => extname(path).toLowerCase() === '.css');
    const nonCssChanges = changedPaths.filter(path => extname(path).toLowerCase() !== '.css');
    const changedSourceModules = nonCssChanges.filter(path =>
      ['.vdk', '.paxi'].includes(extname(path).toLowerCase()) && graphEntries.has(path)
    );
    const reverseDependencies = new Map();
    for (const graph of [previousGraph, nextGraph]) {
      for (const [parent, children] of Object.entries(graph)) {
        for (const child of children || []) {
          if (!reverseDependencies.has(child)) reverseDependencies.set(child, new Set());
          reverseDependencies.get(child).add(parent);
        }
      }
    }
    const affectedModules = new Set(changedSourceModules);
    const queue = [...changedSourceModules];
    while (queue.length) {
      const changed = queue.shift();
      for (const importer of reverseDependencies.get(changed) || []) {
        if (!affectedModules.has(importer)) {
          affectedModules.add(importer);
          queue.push(importer);
        }
      }
    }
    const affected = [...affectedModules].sort();
    const reachesEntry = affectedModules.has(entryPath);
    const onlySourceAndCss = nonCssChanges.every(path =>
      ['.vdk', '.paxi'].includes(extname(path).toLowerCase())
    );
    const onlyCss = changedPaths.every(path => extname(path).toLowerCase() === '.css');

    if (cssChanges.length && result.bundle?.stylesheet) {
      sendEvent(clients, 'css-update', { version, changedFiles: cssChanges });
    } else if (cssChanges.length) {
      sendEvent(clients, 'reload', { version, reason: 'stylesheet-output-unavailable' });
    }
    if (onlyCss) {
      // Stylesheet-only changes are applied without replacing the app module.
    } else if (result.runtimeTarget === 'frontend' && onlySourceAndCss && reachesEntry) {
      sendEvent(clients, 'js-update', {
        version,
        changedModules: changedSourceModules.sort(),
        affectedModules: affected,
        graphVersion: version,
        incremental: result.incremental || null
      });
    } else if (onlySourceAndCss) {
      // Source files outside the active dependency graph cannot affect the current application.
    } else {
      sendEvent(clients, 'reload', { version, reason: 'non-module-project-file-changed' });
    }

    moduleGraph = nextGraph;
  }

  async function rebuild(changedPaths) {
    if (closed) return;
    if (building) {
      pendingChanges.push(...changedPaths);
      return;
    }
    building = true;
    let currentChanges = changedPaths;
    try {
      do {
        pendingChanges = [];
        try {
          await performBuild(currentChanges);
        } catch (error) {
          const message = safeErrorMessage(error, projectRoot);
          sendEvent(clients, 'build-error', { message });
          process.stderr.write(`[vundeka] ${message}\n`);
        }
        currentChanges = [...new Set(pendingChanges)].sort();
      } while (!closed && currentChanges.length);
    } finally {
      building = false;
    }
  }

  const server = createServer(async (request, response) => {
    try {
      const method = request.method || 'GET';
      if (!['GET', 'HEAD'].includes(method)) {
        response.writeHead(405, { Allow: 'GET, HEAD' }).end();
        return;
      }
      const hostHeader = request.headers.host || '';
      let requestHost;
      try { requestHost = new URL('http://' + hostHeader).hostname.replace(/^\\[|\\]$/g, ''); }
      catch { response.writeHead(400).end('Invalid Host header'); return; }
      if (!['127.0.0.1', 'localhost', '::1'].includes(requestHost)) {
        response.writeHead(403).end('Host not allowed');
        return;
      }

      const requestUrl = new URL(request.url || '/', 'http://127.0.0.1');
      if (requestUrl.pathname === '/__vundeka/events') {
        response.writeHead(426, { Upgrade: 'websocket' }).end('This endpoint requires WebSocket transport.');
        return;
      }
      if (requestUrl.pathname === '/__vundeka/client.js') {
        response.writeHead(200, {
          'Content-Type': 'text/javascript; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        response.end(method === 'HEAD' ? undefined : HMR_CLIENT);
        return;
      }
      if (requestUrl.pathname === '/__vundeka/bootstrap.js') {
        response.writeHead(200, {
          'Content-Type': 'text/javascript; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        response.end(method === 'HEAD' ? undefined : HMR_BOOTSTRAP);
        return;
      }

      let decodedPath;
      try { decodedPath = decodeURIComponent(requestUrl.pathname); }
      catch { response.writeHead(400).end('Invalid path encoding'); return; }
      if (decodedPath.includes('\\') || decodedPath.includes('\0') ||
          decodedPath.split('/').some(segment => segment === '..' || segment === '.')) {
        response.writeHead(400).end('Invalid path');
        return;
      }
      const relativePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\//, '');
      const target = resolve(outputRoot, relativePath);
      if (!isInside(outputRoot, target)) {
        response.writeHead(403).end('Forbidden');
        return;
      }
      let resolvedTarget;
      let fileInfo;
      try {
        resolvedTarget = await realpath(target);
        const realOutputRoot = await realpath(outputRoot);
        if (!isInside(realOutputRoot, resolvedTarget)) {
          response.writeHead(403).end('Forbidden');
          return;
        }
        fileInfo = await stat(resolvedTarget);
      } catch (error) {
        response.writeHead(error.code === 'ENOENT' ? 404 : 500).end('Not found');
        return;
      }
      if (!fileInfo.isFile()) {
        response.writeHead(404).end('Not found');
        return;
      }
      let body = await readFile(resolvedTarget);
      const extension = extname(target).toLowerCase();
      if (relativePath === 'index.html' && extension === '.html') {
        body = Buffer.from(injectClient(body.toString('utf8')), 'utf8');
      }
      const headers = {
        'Content-Type': CONTENT_TYPES.get(extension) || 'application/octet-stream',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer'
      };
      response.writeHead(200, headers);
      response.end(method === 'HEAD' ? undefined : body);
    } catch {
      if (!response.headersSent) response.writeHead(500);
      response.end('Internal server error');
    }
  });

  server.on('upgrade', (request, socket, head) => {
    let requestUrl;
    try { requestUrl = new URL(request.url || '/', `http://${request.headers.host || '127.0.0.1'}`); }
    catch { rejectWebSocketUpgrade(socket, 400, 'Bad Request'); return; }
    if (requestUrl.pathname !== '/__vundeka/ws') {
      rejectWebSocketUpgrade(socket, 404, 'Not Found');
      return;
    }
    if (!isLoopbackHostHeader(request.headers.host || '')) {
      rejectWebSocketUpgrade(socket, 403, 'Forbidden');
      return;
    }
    if (request.headers.origin) {
      let origin;
      try { origin = new URL(request.headers.origin); }
      catch { rejectWebSocketUpgrade(socket, 403, 'Forbidden'); return; }
      if (!['http:', 'https:'].includes(origin.protocol) || !isLoopbackHost(origin.hostname)) {
        rejectWebSocketUpgrade(socket, 403, 'Forbidden');
        return;
      }
    }
    if (clients.size >= MAX_WEBSOCKET_CLIENTS) {
      rejectWebSocketUpgrade(socket, 503, 'Service Unavailable');
      return;
    }
    if (!acceptWebSocket(request, socket)) return;
    let peer;
    peer = createWebSocketPeer(socket, () => clients.delete(peer), head);
    clients.add(peer);
  });

  await runInitialBuild();

  async function runInitialBuild() {
    const result = await runIsolatedBuild({
      cwd: projectRoot,
      input,
      outputDir,
      manifest,
      sandbox,
      timeoutMs: buildTimeoutMs,
      memoryMb,
      kernelLimitsMode,
      kernelResourceLimits
    });
    resourceControls = result.resourceControls || resourceControls;
    if (!result.success) throw new Error(formatBuildFailure(result));
    moduleGraph = result.moduleGraph || {};
    version = 1;
  }

  await new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(port, bindHost, () => {
      server.removeListener('error', rejectPromise);
      resolvePromise();
    });
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  const urlHost = bindHost === '::1' ? '[::1]' : bindHost;
  process.stdout.write(`[vundeka] dev server ready at http://${urlHost}:${actualPort}\n`);

  const timer = setInterval(async () => {
    if (closed || scanning) return;
    scanning = true;
    try {
      const current = await scanProject(projectRoot);
      const changed = diffSnapshots(snapshot, current);
      snapshot = current;
      if (changed.length) void rebuild(changed);
    } catch (error) {
      sendEvent(clients, 'build-error', { message: safeErrorMessage(error, projectRoot) });
    } finally {
      scanning = false;
    }
  }, pollIntervalMs);
  timer.unref?.();

  return {
    url: `http://${urlHost}:${actualPort}`,
    host: bindHost,
    port: actualPort,
    get resourceControls() { return resourceControls; },
    close: async () => {
      closed = true;
      clearInterval(timer);
      for (const client of clients) client.close(1001, 'Server shutting down');
      clients.clear();
      await new Promise(resolvePromise => server.close(() => resolvePromise()));
    }
  };
}
