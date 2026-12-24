import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { request as httpRequest } from 'node:http';
import { startDevServer } from '../packages/cli/dev-server.js';

async function createProject(t) {
  const cwd = await mkdtemp(resolve(tmpdir(), 'vundeka-dev-server-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(resolve(cwd, 'src'), { recursive: true });
  const manifest = {
    name: 'dev-server-demo',
    version: '0.1.0',
    language: 'vundeka',
    entry: 'src/main.vdk'
  };
  await writeFile(resolve(cwd, 'vundeka.json'), JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(resolve(cwd, 'src/main.vdk'), [
    'import UI from "vundeka/ui"',
    'app DevServerDemo {',
    '  page Home {',
    '    heading("First development build", level: 1)',
    '    text("Hot reload is connected")',
    '  }',
    '}',
    ''
  ].join('\n'));
  await writeFile(resolve(cwd, 'index.html'), '<!doctype html><html><head><title>Dev server test</title></head><body><div id="app"></div></body></html>\n');
  return { cwd, manifest };
}

async function connectWebSocket(url) {
  assert.equal(typeof WebSocket, 'function', 'Node.js 22 WebSocket client support is required for this test');
  const socket = new WebSocket(url);
  await new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => rejectPromise(new Error('Timed out opening HMR WebSocket')), 5000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolvePromise(); }, { once: true });
    socket.addEventListener('error', () => { clearTimeout(timer); rejectPromise(new Error('Unable to open HMR WebSocket')); }, { once: true });
  });
  return socket;
}

function nextWebSocketMessage(socket, predicate, timeoutMs = 10_000) {
  return new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      cleanup();
      rejectPromise(new Error('Timed out waiting for HMR WebSocket message'));
    }, timeoutMs);
    const onMessage = event => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (!predicate(message)) return;
      cleanup();
      resolvePromise(message);
    };
    const onClose = () => {
      cleanup();
      rejectPromise(new Error('HMR WebSocket closed before the expected message'));
    };
    function cleanup() {
      clearTimeout(timer);
      socket.removeEventListener('message', onMessage);
      socket.removeEventListener('close', onClose);
    }
    socket.addEventListener('message', onMessage);
    socket.addEventListener('close', onClose);
  });
}

async function createGraphProject(t) {
  const project = await createProject(t);
  await writeFile(resolve(project.cwd, project.manifest.entry), [
    'import UI from "vundeka/ui"',
    'import { Panel } from "./components/panel.vdk"',
    'app DevServerDemo {',
    '  page Home { Panel() }',
    '}',
    ''
  ].join('\n'));
  await mkdir(resolve(project.cwd, 'src/components'), { recursive: true });
  await writeFile(resolve(project.cwd, 'src/components/panel.vdk'), [
    'import { Label } from "./label.vdk"',
    'export component Panel() { card { Label() } }',
    ''
  ].join('\n'));
  await writeFile(resolve(project.cwd, 'src/components/label.vdk'), [
    'export component Label() { text("Graph label v1") }',
    ''
  ].join('\n'));
  return project;
}

test('dev server serves the built app and injects the HMR client', async t => {
  const { cwd, manifest } = await createProject(t);
  const server = await startDevServer({ cwd, input: manifest.entry, manifest, port: 0, pollIntervalMs: 150 });
  t.after(() => server.close());

  const page = await fetch(server.url);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Dev server test/);
  assert.match(html, /__vundeka\/client\.js/);
  assert.match(html, /__vundeka\/bootstrap\.js/);

  const client = await fetch(server.url + '/__vundeka/client.js');
  assert.equal(client.status, 200);
  const clientSource = await client.text();
  assert.match(clientSource, /new WebSocket/);
  assert.match(clientSource, /__vundeka\/ws/);
  assert.match(clientSource, /js-update/);

  const bootstrap = await fetch(server.url + '/__vundeka/bootstrap.js');
  assert.doesNotMatch(html, /src=["']\.\/app\.js["']/);
  assert.equal(bootstrap.status, 200);
  const bootstrapSource = await bootstrap.text();
  assert.match(bootstrapSource, /__paxiDispose/);
  assert.match(bootstrapSource, /__VUNDEKA_HMR_APP__/);
  assert.match(bootstrapSource, /updateQueue/);
  assert.match(bootstrapSource, /appliedVersion/);
  assert.match(bootstrapSource, /graphVersion/);

  const bundle = await fetch(server.url + '/app.js');
  assert.equal(bundle.status, 200);
  assert.match(await bundle.text(), /Hot reload is connected|First development build/);
});

test('frontend dependency changes send WebSocket HMR updates with transitive invalidation', async t => {
  const { cwd, manifest } = await createGraphProject(t);
  const server = await startDevServer({ cwd, input: manifest.entry, manifest, port: 0, pollIntervalMs: 150 });
  let socket;
  t.after(async () => {
    socket?.close();
    await server.close();
  });

  socket = await connectWebSocket(server.url.replace(/^http:/, 'ws:') + '/__vundeka/ws');
  const updatePromise = nextWebSocketMessage(socket, message => message.type === 'js-update');

  await writeFile(resolve(cwd, 'src/components/label.vdk'), 'export component Label() { text("Graph label v2") }\n');
  const update = await updatePromise;
  assert.equal(update.type, 'js-update');
  assert.ok(update.data.changedModules.includes('src/components/label.vdk'));
  assert.ok(update.data.affectedModules.includes('src/components/panel.vdk'));
  assert.ok(update.data.affectedModules.includes('src/main.vdk'));
  assert.equal(update.data.graphVersion, update.data.version);
});

test('legacy SSE HMR endpoint is retired in favor of WebSocket transport', async t => {
  const { cwd, manifest } = await createProject(t);
  const server = await startDevServer({ cwd, input: manifest.entry, manifest, port: 0, pollIntervalMs: 150 });
  t.after(() => server.close());
  const response = await fetch(server.url + '/__vundeka/events');
  assert.equal(response.status, 426);
  assert.equal(response.headers.get('upgrade'), 'websocket');
});

test('dev server rejects non-loopback binding and untrusted Host headers', async t => {
  const { cwd, manifest } = await createProject(t);
  await assert.rejects(
    startDevServer({ cwd, input: manifest.entry, manifest, host: '0.0.0.0', port: 0 }),
    /binds to loopback only/
  );

  const server = await startDevServer({ cwd, input: manifest.entry, manifest, port: 0, pollIntervalMs: 150 });
  t.after(() => server.close());
  const response = await new Promise((resolvePromise, rejectPromise) => {
    const request = httpRequest({
      hostname: '127.0.0.1',
      port: server.port,
      path: '/',
      method: 'GET',
      headers: { Host: 'attacker.example' }
    }, resolvePromise);
    request.once('error', rejectPromise);
    request.end();
  });
  assert.equal(response.statusCode, 403);
  response.resume();
});

test('dev server does not expose filesystem paths outside its build output', async t => {
  const { cwd, manifest } = await createProject(t);
  await writeFile(resolve(cwd, 'private.txt'), 'not served');
  const server = await startDevServer({ cwd, input: manifest.entry, manifest, port: 0, pollIntervalMs: 150 });
  t.after(() => server.close());

  const response = await fetch(server.url + '/private.txt');
  assert.equal(response.status, 404);
});
test('dev server blocks symlinks that resolve outside the generated output tree', async t => {
  const { cwd, manifest } = await createProject(t);
  const server = await startDevServer({ cwd, input: manifest.entry, manifest, port: 0, pollIntervalMs: 150 });
  t.after(() => server.close());

  const external = resolve(cwd, 'private.txt');
  await writeFile(external, 'must never be served');
  await symlink(external, resolve(cwd, '.vundeka/dev-dist/leak.txt'));

  const response = await fetch(server.url + '/leak.txt');
  assert.equal(response.status, 403);
});


test('HMR WebSocket upgrade rejects remote Host and Origin headers', async t => {
  const { cwd, manifest } = await createProject(t);
  const server = await startDevServer({ cwd, input: manifest.entry, manifest, port: 0, pollIntervalMs: 150 });
  t.after(() => server.close());

  async function attemptUpgrade(extraHeaders) {
    return await new Promise((resolvePromise, rejectPromise) => {
      const request = httpRequest({
        hostname: '127.0.0.1',
        port: server.port,
        path: '/__vundeka/ws',
        method: 'GET',
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Version': '13',
          'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
          ...extraHeaders
        }
      }, resolvePromise);
      request.once('upgrade', (_response, socket) => {
        socket.destroy();
        rejectPromise(new Error('Unexpectedly accepted an unsafe WebSocket upgrade'));
      });
      request.once('error', rejectPromise);
      request.end();
    });
  }

  const badHost = await attemptUpgrade({ Host: 'attacker.example' });
  assert.equal(badHost.statusCode, 403);
  badHost.resume();

  const badOrigin = await attemptUpgrade({
    Host: `127.0.0.1:${server.port}`,
    Origin: 'https://attacker.example'
  });
  assert.equal(badOrigin.statusCode, 403);
  badOrigin.resume();
});
