import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createAsyncComponent, createContext, ErrorBoundary, h,
  renderToStaticMarkup, renderToString, renderToStringAsync, useContext, useEffect, useMemo, useState
} from '../src/index.js';

test('SSR escapes content and attributes, serializes safe styles and omits handlers', () => {
  const markup = renderToString(h('button', {
    id: 'save',
    className: 'primary',
    title: 'A "quoted" title',
    disabled: true,
    onClick() { throw new Error('must not execute'); },
    style: { backgroundColor: '#123456', marginTop: 4 }
  }, '<Save & continue>'));
  assert.match(markup, /^<button/);
  assert.match(markup, /id="save"/);
  assert.match(markup, /class="primary"/);
  assert.match(markup, /title="A &quot;quoted&quot; title"/);
  assert.match(markup, /disabled=""/);
  assert.match(markup, /style="background-color:#123456;margin-top:4"/);
  assert.match(markup, /&lt;Save &amp; continue&gt;/);
  assert.doesNotMatch(markup, /onClick|must not execute/);
});

test('SSR renders function components with state and context without running effects', () => {
  const Theme = createContext('light');
  let effects = 0;

  function ThemeLabel() {
    const theme = useContext(Theme);
    const label = useMemo(() => theme.toUpperCase(), [theme]);
    const [count] = useState(3);
    useEffect(() => {
      effects += 1;
    }, []);
    return h('p', { className: theme }, label + ':' + count);
  }

  const markup = renderToString(h(Theme.Provider, { value: 'dark' }, h(ThemeLabel, {})));
  assert.match(markup, /class="dark"/);
  assert.match(markup, /DARK:3/);
  assert.equal(effects, 0);
});

test('SSR renders fragments, stable keys and async loading fallbacks', () => {
  let loaderCalls = 0;
  const LazyPanel = createAsyncComponent(async () => {
    loaderCalls += 1;
    return { default: () => h('strong', {}, 'Loaded') };
  }, { loading: h('p', {}, 'Loading report') });

  const markup = renderToString(h('section', {},
    h('span', { key: 'stable' }, 'Keyed'),
    h(LazyPanel, {})
  ));
  assert.match(markup, /<span data-vdk-key="stable">Keyed<\/span>/);
  assert.match(markup, /<p>Loading report<\/p>/);
  assert.equal(loaderCalls, 0);
});

test('SSR error boundaries render fallbacks for descendant render failures', () => {
  function BrokenPanel() {
    throw new Error('panel unavailable');
  }
  const markup = renderToString(h(ErrorBoundary, {
    fallback: ({ error }) => h('p', { role: 'alert' }, error.message)
  }, h(BrokenPanel, {})));
  assert.match(markup, /<p role="alert">panel unavailable<\/p>/);
});

test('SSR blocks unsafe URL schemes, raw HTML injection and unsafe CSS values', () => {
  assert.throws(
    () => renderToString(h('a', { href: 'javascript:alert(1)' }, 'open')),
    /blocked href URL scheme/
  );
  assert.throws(
    () => renderToString(h('div', { dangerouslySetInnerHTML: { __html: '<script>' } })),
    /raw HTML injection/
  );
  assert.throws(
    () => renderToString(h('div', { style: { backgroundImage: 'url(javascript:alert(1))' } })),
    /unsafe CSS value/
  );
});

test('SSR rejects raw DOM nodes, raw-text elements and children on void elements', () => {
  assert.throws(() => renderToString(h('div', {}, { nodeType: 1 })), /caller-owned DOM nodes/);
  assert.throws(() => renderToString(h('script', {}, 'alert(1)')), /raw-text element/);
  assert.throws(() => renderToString(h('img', {}, 'not allowed')), /void element/);
});

test('renderToStaticMarkup is the same deterministic server renderer', () => {
  const tree = h('main', {}, h('h1', {}, 'Vundeka'));
  assert.equal(renderToStaticMarkup(tree), renderToString(tree));
});

test('hydration data serialization is HTML-safe and round-trips bounded JSON',async()=>{
 const {serializeHydrationData,deserializeHydrationData,renderHydrationScript}=await import('../src/ssr.js');
 const input={user:{displayName:'Ada',count:4},message:'</script><script>alert(1)</script>',list:[true,null,2]};
 const serialized=serializeHydrationData(input);
 assert.equal(serialized.includes('</script'),false);assert.deepEqual(deserializeHydrationData(serialized),input);
 const script=renderHydrationScript(input);assert.ok(script.startsWith('<script type="application/json"'));
 assert.equal(script.includes('</script><script>alert(1)'),false);
});
test('hydration data rejects lossy JSON values and prototype-sensitive keys',async()=>{
 const {serializeHydrationData,deserializeHydrationData}=await import('../src/ssr.js');
 assert.throws(()=>serializeHydrationData({value:undefined}),/non-JSON value/);
 assert.throws(()=>serializeHydrationData({value:Number.NaN}),/non-finite number/);
 assert.throws(()=>serializeHydrationData({constructor:'bad'}),/forbidden key/);
 const circular={};circular.self=circular;
 assert.throws(()=>serializeHydrationData(circular),/circular references/);
 assert.throws(()=>deserializeHydrationData('{"__proto__":{"polluted":true}}'),/forbidden key/);
 assert.throws(()=>deserializeHydrationData('{broken'),/not valid JSON/);
});


test('async SSR resolves lazy components with props and suppresses effects', async () => {
  let effects = 0;
  let received;
  const LazyPanel = createAsyncComponent(async context => {
    received = context;
    return { default: function LoadedPanel({ label }) {
      useEffect(() => { effects += 1; }, []);
      return h('strong', {}, label);
    } };
  }, { timeoutMs: 1000 });

  const markup = await renderToStringAsync(h('main', {}, h(LazyPanel, { label: 'Server ready' })));
  assert.equal(markup, '<main><strong>Server ready</strong></main>');
  assert.equal(received.props.label, 'Server ready');
  assert.equal(received.attempt, 0);
  assert.ok(received.signal instanceof AbortSignal);
  assert.equal(effects, 0);
});

test('async SSR renders a configured lazy-component error fallback', async () => {
  const LazyPanel = createAsyncComponent(async () => {
    throw new Error('service unavailable');
  }, {
    error: ({ error }) => h('p', { role: 'alert' }, error.message)
  });

  const markup = await renderToStringAsync(h('section', {}, h(LazyPanel, {})));
  assert.equal(markup, '<section><vdk-fragment style="display:contents"><p role="alert">service unavailable</p></vdk-fragment></section>');
});

test('async SSR timeout aborts the loader and renders its configured error fallback', async () => {
  let receivedSignal;
  const LazyPanel = createAsyncComponent(({ signal }) => {
    receivedSignal = signal;
    return new Promise(() => {});
  }, {
    timeoutMs: 10,
    error: ({ error }) => h('p', {}, error.message)
  });

  const markup = await renderToStringAsync(h(LazyPanel, {}), { asyncTimeoutMs: 100 });
  assert.match(markup, /timed out after 10ms/);
  assert.equal(receivedSignal.aborted, true);
});

test('sync SSR keeps lazy loading fallback without invoking the loader', () => {
  let calls = 0;
  const LazyPanel = createAsyncComponent(async () => { calls += 1; return () => h('b', {}, 'Loaded'); });
  assert.match(renderToString(h(LazyPanel, {})), /Loading/);
  assert.equal(calls, 0);
});

test('async SSR allows an ErrorBoundary to handle a lazy loader failure', async () => {
  const LazyPanel = createAsyncComponent(async () => {
    throw new Error('lazy failure');
  });
  const markup = await renderToStringAsync(h(ErrorBoundary, {
    fallback: ({ error }) => h('strong', {}, 'Boundary: ' + error.message)
  }, h(LazyPanel, {})));
  assert.match(markup, /Boundary: lazy failure/);
});

test('async SSR rejects invalid timeout options', async () => {
  await assert.rejects(renderToStringAsync(h('p', {}, 'x'), { asyncTimeoutMs: -1 }), /asyncTimeoutMs/);
});
