import { createServer } from 'node:http';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';
import { runIsolatedBuild } from './isolate.js';

const HMR_CLIENT = `const channel = new EventSource('/__vundeka/events');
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
channel.addEventListener('reload', () => location.reload());
channel.addEventListener('css-update', event => {
  const data = JSON.parse(event.data);
  for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
    const url = new URL(link.href);
    url.searchParams.set('__vundeka', String(data.version));
    link.href = url.href;
  }
});
channel.addEventListener('js-update', async event => {
  const data = JSON.parse(event.data);
  const hotApp = globalThis.__VUNDEKA_HMR_APP__;
  if (!hotApp || typeof hotApp.update !== 'function') {
    location.reload();
    return;
  }
  try {
    await hotApp.update(data.version);
  } catch (error) {
    console.error('Vundeka HMR update failed; reloading the page.', error);
    location.reload();
  }
});
channel.addEventListener('build-error', event => {
  const data = JSON.parse(event.data);
  showError(data.message || 'Build failed. Check the terminal for details.');
});
channel.addEventListener('build-ok', clearError);
channel.addEventListener('error', () => {
  if (channel.readyState === EventSource.CLOSED) showError('The development server connection was closed.');
});
`;

const HMR_BOOTSTRAP = `const applicationUrl = new URL('/app.js', import.meta.url);
const initialUrl = new URL(applicationUrl);
initialUrl.searchParams.set('__vundeka', '1');
const initialModule = await import(initialUrl.href);

globalThis.__VUNDEKA_HMR_APP__ = {
  current: initialModule,
  async update(version) {
    const previous = this.current;
    if (!previous || typeof previous.__paxiDispose !== 'function') {
      location.reload();
      return;
    }
    previous.__paxiDispose();
    const updateUrl = new URL(applicationUrl);
    updateUrl.searchParams.set('__vundeka', String(version));
    this.current = await import(updateUrl.href);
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
const MAX_SSE_CLIENTS = 32;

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

function sendEvent(clients, event, data) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const response of clients) {
    try { response.write(frame); } catch {}
  }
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
  let snapshot = await scanProject(projectRoot);
  const clients = new Set();

  async function performBuild(changedPaths) {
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
    sendEvent(clients, 'build-ok', { version });
    const cssChanges = changedPaths.filter(path => extname(path).toLowerCase() === '.css');
    const nonCssChanges = changedPaths.filter(path => extname(path).toLowerCase() !== '.css');
    const moduleOnlyChanges = nonCssChanges.length > 0 && nonCssChanges.every(path => {
      const fileName = path.split('/').pop();
      return ['.vdk', '.paxi', '.js', '.mjs', '.json'].includes(extname(path).toLowerCase()) ||
        ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock'].includes(fileName);
    });

    if (cssChanges.length && result.bundle?.stylesheet) {
      sendEvent(clients, 'css-update', { version });
    }
    if (!nonCssChanges.length) {
      if (!cssChanges.length || !result.bundle?.stylesheet) sendEvent(clients, 'reload', { version });
    } else if (moduleOnlyChanges && result.runtimeTarget === 'frontend') {
      sendEvent(clients, 'js-update', { version });
    } else {
      sendEvent(clients, 'reload', { version });
    }
    process.stdout.write(`[vundeka] built ${result.entry} (${version})\n`);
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
        if (clients.size >= MAX_SSE_CLIENTS) {
          response.writeHead(503).end('Too many HMR clients');
          return;
        }
        response.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no'
        });
        response.write(': connected\n\n');
        clients.add(response);
        response.on('close', () => clients.delete(response));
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
      for (const client of clients) client.end();
      clients.clear();
      await new Promise(resolvePromise => server.close(() => resolvePromise()));
    }
  };
}
