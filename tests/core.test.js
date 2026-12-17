import test from 'node:test';
import assert from 'node:assert/strict';
import { validateManifest } from '../packages/core/src/manifest.js';
import { createStore } from '../packages/state/index.js';
import { createRouter } from '../packages/router/index.js';
import { UI, h, assertSafeElementType, assertSafeHref, assertSafeImageSrc } from '../packages/ui/index.js';

test('manifest accepts supported PAXI and Python backend projects', () => {
  for (const backend of ['paxi', 'python']) assert.equal(validateManifest({ name: 'demo-app', backend }).valid, true);
});
test('manifest rejects invalid names and backend values', () => {
  assert.equal(validateManifest({ name: 'Bad Name', backend: 'unknown' }).valid, false);
});

test('Vundeka manifests validate explicit public environment allow-lists and reject secret variables', () => {
  const valid = validateManifest({
    name: 'demo-app', version: '0.7.1-alpha.1', language: 'vundeka', entry: 'src/main.vdk',
    publicEnv: { API_BASE_URL: 'VUNDEKA_API_BASE_URL', SUPABASE_PUBLISHABLE_KEY: 'SUPABASE_PUBLISHABLE_KEY' }
  });
  assert.equal(valid.valid, true, valid.errors.join('; '));
  assert.equal(validateManifest({ name: 'demo-app', version: '0.7.1', language: 'vundeka', entry: 'src/main.vdk', publicEnv: { DATABASE_URL: 'DATABASE_URL' } }).valid, false);
  assert.equal(validateManifest({ name: 'demo-app', version: '0.7.1', language: 'vundeka', entry: 'src/main.vdk', publicEnv: { PUBLIC_DATABASE_URL: 'PUBLIC_DATABASE_URL' } }).valid, false);
  assert.equal(validateManifest({ name: 'demo-app', version: '0.7.1', language: 'vundeka', entry: 'src/main.vdk', publicEnv: ['API_URL'] }).valid, false);
  assert.equal(validateManifest({ name: 'demo-app', version: '0.7.1', language: 'vundeka', entry: 'src/main.vdk', publicEnv: { 'api-url': 'API_URL' } }).valid, false);
});
test('store notifies subscribers and merges updates', () => {
  const store = createStore({ count: 1, label: 'x' }); let observed = 0;
  const off = store.subscribe(s => observed = s.count);
  store.setState({ count: 2 }); assert.equal(observed, 2); assert.equal(store.getState().label, 'x'); off();
});
test('UI component factory creates declarative component nodes', () => {
  const node = UI.card(UI.heading('Hello'), UI.button('Save', () => {}));
  assert.equal(node.__paxiNode, true); assert.equal(node.type, 'section'); assert.equal(node.children.length, 2);
});
test('h supports nested arrays and function components', () => {
  const node = h(props => h('strong', {}, props.children), {}, ['A', ['B']]);
  assert.equal(node.type, 'strong'); assert.equal(node.children.length, 2);
});
test('router resolves route table and fallback', () => {
  const oldHash = globalThis.location;
  globalThis.location = { hash: '#/users' };
  let selected; const router = createRouter({ '/users': 'Users', '*': 'Overview' }, route => selected = route);
  router.start(); assert.equal(selected, 'Users'); router.destroy(); globalThis.location = oldHash;
});

test('HTTP client sends JSON and surfaces non-2xx status', async () => {
  const { createHttpClient } = await import('../packages/http/index.js');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  try { const client = createHttpClient('http://localhost:9000'); assert.deepEqual(await client.get('/api/test'), { ok: true }); }
  finally { globalThis.fetch = originalFetch; }
  globalThis.fetch = async () => new Response(JSON.stringify({ message: 'Denied' }), { status: 403, headers: { 'content-type': 'application/json' } });
  try { const client = createHttpClient('http://localhost:9000'); await assert.rejects(client.get('/private'), error => error.status === 403 && error.message === 'Denied'); }
  finally { globalThis.fetch = originalFetch; }
});

test('UI exposes semantic website components and renders arrays from each()', () => {
  assert.equal(UI.header().type, 'header');
  assert.equal(UI.main().type, 'main');
  assert.equal(UI.form({}).type, 'form');
  assert.equal(UI.each([{ name: 'one' }, { name: 'two' }], item => UI.text(item.name)).length, 2);
  assert.equal(UI.link('About', '/about').props.href, '#/about');
});


test('UI blocks executable elements and unsafe URL schemes', () => {
  assert.throws(() => h('script', {}, 'alert(1)'), /blocked/);
  assert.throws(() => assertSafeElementType('iframe'), /blocked/);
  assert.throws(() => UI.link('Unsafe', 'javascript:alert(1)'), /blocked URL scheme/);
  assert.equal(UI.link('Safe', 'https://safe.example', { href: 'javascript:alert(1)' }).props.href, 'https://safe.example');
  assert.throws(() => UI.image('/safe.png', 'Photo', { src: 'javascript:alert(1)' }), /blocked URL scheme/);
  assert.throws(() => assertSafeHref('data:text/html,<script>alert(1)</script>'), /blocked URL scheme/);
  assert.throws(() => assertSafeImageSrc('javascript:alert(1)'), /blocked URL scheme/);
  assert.equal(UI.link('Docs', 'https://example.com').props.href, 'https://example.com');
  assert.equal(assertSafeImageSrc('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
});

test('external links opened in a new tab retain noopener and noreferrer', () => {
  const link = UI.link('External', 'https://example.com', { target: '_blank', rel: 'nofollow' });
  assert.match(link.props.rel, /noopener/);
  assert.match(link.props.rel, /noreferrer/);
  assert.match(link.props.rel, /nofollow/);
});

test('history router matches dynamic route parameters and query strings', () => {
  const oldLocation = globalThis.location;
  const oldHistory = globalThis.history;
  const oldAdd = globalThis.addEventListener;
  const oldRemove = globalThis.removeEventListener;
  globalThis.location = { pathname: '/users/ada%20lovelace', search: '?tab=activity', origin: 'https://app.example' };
  globalThis.history = { pushState() {}, replaceState() {} };
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  try {
    let match;
    const router = createRouter([{ path: '/users/:userId', component: 'UserProfile' }], (_route, _path, detail) => { match = detail; });
    router.start();
    assert.equal(match.element, 'UserProfile');
    assert.equal(match.params.userId, 'ada lovelace');
    assert.equal(match.query.get('tab'), 'activity');
    assert.equal(match.matched, true);
    router.destroy();
  } finally {
    globalThis.location = oldLocation;
    globalThis.history = oldHistory;
    globalThis.addEventListener = oldAdd;
    globalThis.removeEventListener = oldRemove;
  }
});

test('history router resolves nested layouts and not-found routes', () => {
  const oldLocation = globalThis.location;
  const oldAdd = globalThis.addEventListener;
  const oldRemove = globalThis.removeEventListener;
  globalThis.location = { pathname: '/admin/users/42', search: '', origin: 'https://app.example' };
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  try {
    let match;
    const router = createRouter([
      { path: '/admin', component: 'AdminLayout', children: [
        { path: 'users/:id', component: 'AdminUser' }
      ] }
    ], (_route, _path, detail) => { match = detail; }, { notFound: 'NotFound' });
    router.start();
    assert.equal(match.element, 'AdminUser');
    assert.equal(match.params.id, '42');
    assert.deepEqual(match.layouts.map(layout => layout.component), ['AdminLayout']);
    globalThis.location.pathname = '/missing';
    router.resolve();
    assert.equal(match.notFound, true);
    assert.equal(match.element, 'NotFound');
    router.destroy();
  } finally {
    globalThis.location = oldLocation;
    globalThis.addEventListener = oldAdd;
    globalThis.removeEventListener = oldRemove;
  }
});

test('history router navigates with pushState and supports replaceState', () => {
  const oldLocation = globalThis.location;
  const oldHistory = globalThis.history;
  const oldAdd = globalThis.addEventListener;
  const oldRemove = globalThis.removeEventListener;
  const calls = [];
  globalThis.location = { pathname: '/', search: '', origin: 'https://app.example' };
  globalThis.history = {
    pushState: (_state, _title, url) => { calls.push(['push', url]); const parsed = new URL(url, globalThis.location.origin); globalThis.location.pathname = parsed.pathname; globalThis.location.search = parsed.search; },
    replaceState: (_state, _title, url) => { calls.push(['replace', url]); const parsed = new URL(url, globalThis.location.origin); globalThis.location.pathname = parsed.pathname; globalThis.location.search = parsed.search; }
  };
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  try {
    const router = createRouter([{ path: '/', component: 'Home' }, { path: '/about', component: 'About' }]);
    router.start();
    router.navigate('/about');
    router.navigate('/about?from=home', { replace: true });
    assert.deepEqual(calls.map(call => call[0]), ['push', 'replace']);
    assert.equal(router.current().query.get('from'), 'home');
    assert.equal(router.createHref('/about'), '/about');
    assert.throws(() => router.navigate('https://other.example/'), /current origin/);
    router.destroy();
  } finally {
    globalThis.location = oldLocation;
    globalThis.history = oldHistory;
    globalThis.addEventListener = oldAdd;
    globalThis.removeEventListener = oldRemove;
  }
});

test('history router supports optional parameters and base paths', () => {
  const oldLocation = globalThis.location;
  const oldAdd = globalThis.addEventListener;
  const oldRemove = globalThis.removeEventListener;
  globalThis.location = { pathname: '/portal/search', search: '', origin: 'https://app.example' };
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  try {
    let match;
    const router = createRouter([{ path: '/search/:term?', component: 'Search' }], (_route, _path, detail) => { match = detail; }, { basePath: '/portal' });
    router.start();
    assert.equal(match.element, 'Search');
    assert.equal(match.params.term, undefined);
    assert.equal(router.createHref('/search/books'), '/portal/search/books');
    router.destroy();
  } finally {
    globalThis.location = oldLocation;
    globalThis.addEventListener = oldAdd;
    globalThis.removeEventListener = oldRemove;
  }
});

test('UI.when evaluates only the selected branch', () => {
  let trueCalls = 0;
  let falseCalls = 0;
  const yes = UI.when(true, () => { trueCalls += 1; return UI.text('yes'); }, () => { falseCalls += 1; return UI.text('no'); });
  assert.equal(yes.children[0], 'yes');
  assert.equal(trueCalls, 1);
  assert.equal(falseCalls, 0);
  const no = UI.when(false, () => { trueCalls += 1; return UI.text('yes'); }, () => { falseCalls += 1; return UI.text('no'); });
  assert.equal(no.children[0], 'no');
  assert.equal(trueCalls, 1);
  assert.equal(falseCalls, 1);
});

test('state store exposes immutable snapshots and versioned selector subscriptions', () => {
  const store = createStore({ count: 1, user: { name: 'Amina' } });
  const observed = [];
  const unsubscribe = store.subscribeSelector(state => state.count, (next, previous, _state, version) => {
    observed.push({ next, previous, version });
  });
  store.setState({ user: { name: 'Tobi' } });
  store.setState(state => ({ count: state.count + 1 }));
  assert.deepEqual(observed, [{ next: 2, previous: 1, version: 2 }]);
  assert.equal(Object.isFrozen(store.getState()), true);
  assert.equal(Object.isFrozen(store.getState().user), true);
  assert.equal(store.getVersion(), 2);
  unsubscribe();
});

test('state store batches notifications and supports safe nested updates', () => {
  const store = createStore({ profile: { name: 'Amina', tags: ['web'] }, count: 0 });
  const notifications = [];
  store.subscribe((next, previous, version) => notifications.push({ next, previous, version }));
  store.batch(() => {
    store.update('profile.name', 'Tobi');
    store.update(['profile', 'tags'], tags => [...tags, 'data']);
    store.setState(state => ({ count: state.count + 1 }));
  });
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].previous.profile.name, 'Amina');
  assert.deepEqual(store.getState().profile, { name: 'Tobi', tags: ['web', 'data'] });
  assert.equal(store.getState().count, 1);
  assert.throws(() => store.update('__proto__.polluted', true), /safe/);
  assert.equal({}.polluted, undefined);
});

test('state store reset and replacement updates are explicit', () => {
  const store = createStore({ count: 3, label: 'ready' });
  store.setState({ count: 4 }, { replace: true });
  assert.deepEqual(store.getState(), { count: 4 });
  store.reset();
  assert.deepEqual(store.getState(), { count: 3, label: 'ready' });
});

test('derived stores publish only when the selected value changes', async () => {
  const { derivedStore } = await import('../packages/state/index.js');
  const source = createStore({ count: 1, label: 'A' });
  const doubled = derivedStore(source, state => state.count * 2);
  const values = [];
  doubled.subscribe((next, previous) => values.push([next, previous]));
  source.setState({ label: 'B' });
  source.setState({ count: 2 });
  source.setState({ count: 3 });
  assert.equal(doubled.getState(), 6);
  assert.deepEqual(values, [[4, 2], [6, 4]]);
  doubled.destroy();
  assert.throws(() => doubled.getState(), /destroyed/);
});

test('state snapshots safely preserve prototype-named data keys', () => {
  const input = JSON.parse('{"safe":true,"__proto__":{"polluted":true}}');
  const store = createStore({ payload: input });
  assert.equal(Object.hasOwn(store.getState().payload, '__proto__'), true);
  assert.equal(store.getState().payload.__proto__.polluted, true);
  assert.equal({}.polluted, undefined);
  store.setState({ payload: JSON.parse('{"constructor":{"prototype":{"polluted":true}}}') });
  assert.equal({}.polluted, undefined);
});

test('keyed UI.each assigns stable scalar keys and rejects invalid or duplicate keys', () => {
  const items = [{ id: 'alpha' }, { id: 'beta' }];
  const nodes = UI.each(items, item => UI.text(item.id), item => item.id);
  assert.deepEqual(nodes.map(node => node.props.key), ['alpha', 'beta']);
  assert.throws(() => UI.each([{ id: 1 }, { id: 1 }], item => UI.text(item.id), item => item.id), /Duplicate key/);
  assert.throws(() => UI.each([{ id: {} }], item => UI.text('x'), item => item.id), /non-empty string or finite number/);
  assert.throws(() => UI.each([{ id: 'x' }], item => [UI.text(item.id), UI.text('extra')], item => item.id), /exactly one root/);
});

test('DOM renderer preserves keyed element identity across updates and reordering', async () => {
  const { render } = await import('../packages/ui/index.js');
  const { FakeDocument } = await import('./fake-dom.js');
  const doc = new FakeDocument();
  const root = doc.createRoot();
  const first = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }, { id: 'c', label: 'Gamma' }];
  const makeTree = items => h('ul', {}, UI.each(items, item => h('li', { 'data-id': item.id }, item.label), item => item.id));

  render(makeTree(first), root);
  const originalA = root.childNodes[0].childNodes[0];
  const originalB = root.childNodes[0].childNodes[1];
  const originalC = root.childNodes[0].childNodes[2];

  render(makeTree([{ id: 'c', label: 'Gamma updated' }, { id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }]), root);
  const list = root.childNodes[0];
  assert.equal(list.childNodes[0], originalC);
  assert.equal(list.childNodes[1], originalA);
  assert.equal(list.childNodes[2], originalB);
  assert.deepEqual(list.childNodes.map(node => node.textContent), ['Gamma updated', 'Alpha', 'Beta']);
});

test('DOM renderer patches properties and replaces changed event listeners', async () => {
  const { render } = await import('../packages/ui/index.js');
  const { FakeDocument } = await import('./fake-dom.js');
  const doc = new FakeDocument();
  const root = doc.createRoot();
  let oldCalls = 0;
  let newCalls = 0;
  const oldHandler = () => oldCalls++;
  const newHandler = () => newCalls++;
  const tree = (handler, disabled, label) => h('button', { key: 'submit', onClick: handler, disabled, 'aria-label': label }, 'Submit');

  render(tree(oldHandler, false, 'Old label'), root);
  const button = root.childNodes[0];
  button.dispatchEvent({ type: 'click' });
  render(tree(newHandler, true, 'New label'), root);
  assert.equal(root.childNodes[0], button);
  assert.equal(button.disabled, true);
  assert.equal(button.getAttribute('aria-label'), 'New label');
  button.dispatchEvent({ type: 'click' });
  assert.equal(oldCalls, 1);
  assert.equal(newCalls, 1);
});

test('DOM renderer removes stale children and keeps focused keyed inputs mounted', async () => {
  const { render } = await import('../packages/ui/index.js');
  const { FakeDocument } = await import('./fake-dom.js');
  const doc = new FakeDocument();
  const root = doc.createRoot();
  const tree = entries => h('div', {}, UI.each(entries, entry => h('input', { key: entry.id, value: entry.value, 'data-vdk-state': entry.id }), entry => entry.id));
  render(tree([{ id: 'email', value: 'a@b.com' }, { id: 'name', value: 'Amina' }]), root);
  const email = root.childNodes[0].childNodes[0];
  email.focus();
  render(tree([{ id: 'email', value: 'a@b.com' }]), root);
  assert.equal(root.childNodes[0].childNodes.length, 1);
  assert.equal(root.childNodes[0].childNodes[0], email);
  assert.equal(doc.activeElement, email);
});


test('Vundeka project manifest validates entry points while legacy PAXI manifests remain compatible', () => {
  const current = validateManifest({ name: 'module-demo', version: '0.1.0', language: 'vundeka', entry: 'src/main.vdk' });
  assert.equal(current.valid, true);
  assert.equal(current.format, 'vundeka');
  assert.equal(validateManifest({ name: 'module-demo', version: '0.1.0', language: 'vundeka', entry: '../outside.vdk' }).valid, false);
  assert.equal(validateManifest({ name: 'legacy-app', backend: 'paxi' }).valid, true);
  assert.equal(validateManifest({ name: 'module-demo', version: '0.10.0-alpha.1', language: 'vundeka', entry: 'src/main.vdk', runtime: { target: 'frontend', import: '@vundeka/frontend' } }).valid, true);
  assert.equal(validateManifest({ name: 'module-demo', version: '0.10.0-alpha.1', language: 'vundeka', entry: 'src/main.vdk', runtime: { target: 'unknown' } }).valid, false);
  assert.equal(validateManifest({ name: 'module-demo', version: '0.10.0-alpha.1', language: 'vundeka', entry: 'src/main.vdk', runtime: { import: 'bad\nimport' } }).valid, false);
});
