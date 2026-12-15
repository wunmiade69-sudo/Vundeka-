import test from "node:test";
import assert from "node:assert/strict";
import { createDOMRenderer } from "../src/dom.js";
import { createAsyncComponent, ErrorBoundary } from "../src/async-components.js";
import { h } from "../src/vdom.js";
import { useEffect } from "../src/hooks.js";

function createDocument() {
  const documentRef = { activeElement: null };
  function makeNode(nodeType, nodeName, value = "") {
    const node = {
      nodeType, nodeName, nodeValue: value, ownerDocument: documentRef,
      parentNode: null, childNodes: [], attributesMap: new Map(),
      listeners: new Map(), style: { setProperty() {} },
      get children() { return this.childNodes.filter(child => child.nodeType === 1); },
      get attributes() {
        return [...this.attributesMap].map(([name, value]) => ({ name, value }));
      },
      setAttribute(name, next) { this.attributesMap.set(name, String(next)); },
      getAttribute(name) { return this.attributesMap.has(name) ? this.attributesMap.get(name) : null; },
      removeAttribute(name) { this.attributesMap.delete(name); },
      appendChild(child) { return this.insertBefore(child, null); },
      insertBefore(child, reference) {
        if (child === reference) return child;
        if (child.parentNode) child.parentNode.removeChild(child);
        const index = reference === null ? this.childNodes.length : this.childNodes.indexOf(reference);
        if (index < 0) throw new Error("Reference node not found");
        child.parentNode = this;
        this.childNodes.splice(index, 0, child);
        return child;
      },
      removeChild(child) {
        const index = this.childNodes.indexOf(child);
        if (index < 0) throw new Error("Child not found");
        this.childNodes.splice(index, 1);
        child.parentNode = null;
        return child;
      },
      replaceChild(next, previous) {
        const index = this.childNodes.indexOf(previous);
        if (index < 0) throw new Error("Child not found");
        if (next.parentNode) next.parentNode.removeChild(next);
        this.childNodes[index] = next;
        next.parentNode = this;
        previous.parentNode = null;
        return previous;
      },
      replaceChildren(...children) {
        for (const child of [...this.childNodes]) this.removeChild(child);
        for (const child of children) this.appendChild(child);
      },
      contains(target) {
        return target === this || this.childNodes.some(child => child.contains(target));
      },
      addEventListener(type, handler) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(handler);
      },
      removeEventListener(type, handler) { this.listeners.get(type)?.delete(handler); },
      dispatch(type) {
        for (const handler of [...(this.listeners.get(type) ?? [])]) {
          handler({ type, currentTarget: this, target: this, preventDefault() {} });
        }
      },
      get textContent() {
        if (this.nodeType === 3) return this.nodeValue;
        return this.childNodes.map(child => child.textContent).join("");
      },
      set textContent(next) {
        if (this.nodeType === 3) {
          this.nodeValue = String(next);
          return;
        }
        this.replaceChildren();
        if (String(next)) this.appendChild(documentRef.createTextNode(String(next)));
      }
    };
    return node;
  }
  documentRef.createElement = tag => makeNode(1, String(tag).toUpperCase());
  documentRef.createTextNode = value => makeNode(3, "#text", String(value));
  return documentRef;
}

function mount(component, props = {}, onError = () => {}) {
  const document = createDocument();
  const root = document.createElement("main");
  const view = createDOMRenderer({ document, onError }).mount({ component, root, props });
  return { document, root, view };
}

function findById(root, id) {
  if (root?.getAttribute?.("id") === id) return root;
  for (const child of root?.childNodes ?? []) {
    const found = findById(child, id);
    if (found) return found;
  }
  return null;
}

function tick(ms = 0) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitFor(predicate, message = "condition did not become true") {
  for (let index = 0; index < 40; index += 1) {
    if (predicate()) return;
    await tick(2);
  }
  assert.fail(message);
}

test("async component shows loading fallback then renders the loaded component", async () => {
  let resolveLoad;
  const AsyncPanel = createAsyncComponent(() => new Promise(resolve => {
    resolveLoad = resolve;
  }), {
    loading: h("p", { id: "loading" }, "Fetching module…")
  });
  function App() { return h("main", {}, h(AsyncPanel, { title: "Loaded safely" })); }

  const { root, view } = mount(App);
  assert.match(root.textContent, /Fetching module/);
  await waitFor(() => typeof resolveLoad === "function");

  resolveLoad({
    default: ({ title }) => h("h2", { id: "loaded" }, title)
  });
  await waitFor(() => root.textContent.includes("Loaded safely"));
  await view.flush();

  assert.match(root.textContent, /Loaded safely/);
  assert.equal(root.childNodes[0].children[0].nodeName, "H2");
  view.dispose();
});

test("async component reports loader errors and retry starts a fresh request", async () => {
  let attempts = 0;
  let lastSignal;
  const AsyncPanel = createAsyncComponent(({ signal }) => {
    attempts += 1;
    lastSignal = signal;
    if (attempts === 1) return Promise.reject(new Error("network unavailable"));
    return Promise.resolve(({ children }) => h("strong", {}, children));
  }, {
    error: ({ error, retry }) => h("button", {
      id: "retry",
      onClick: retry
    }, "Retry: " + error.message)
  });
  function App() { return h("section", {}, h(AsyncPanel, {}, "Loaded after retry")); }

  const { root, view } = mount(App);
  await waitFor(() => root.textContent.includes("Retry: network unavailable"));
  const button = findById(root, "retry");
  assert.ok(button);
  button.dispatch("click");
  await waitFor(() => root.textContent.includes("Loaded after retry"));
  assert.equal(attempts, 2);
  assert.equal(lastSignal.aborted, false);
  view.dispose();
});

test("async component aborts its loader when its component unmounts", async () => {
  let capturedSignal;
  let resolveLoad;
  const AsyncPanel = createAsyncComponent(({ signal }) => {
    capturedSignal = signal;
    return new Promise(resolve => { resolveLoad = resolve; });
  });
  function App({ visible }) {
    return h("div", {}, visible ? h(AsyncPanel, { key: "async" }) : h("p", {}, "Gone"));
  }
  const { root, view } = mount(App, { visible: true });
  await waitFor(() => typeof resolveLoad === "function");
  view.update({ visible: false });
  assert.equal(capturedSignal.aborted, true);
  resolveLoad(() => h("p", {}, "Stale result"));
  await tick(5);
  await view.flush();
  assert.match(root.textContent, /Gone/);
  assert.doesNotMatch(root.textContent, /Stale result/);
  view.dispose();
});

test("async component timeout transitions to the error fallback", async () => {
  const AsyncPanel = createAsyncComponent(() => new Promise(() => {}), {
    timeoutMs: 5,
    error: ({ error }) => h("p", { role: "alert" }, error.message)
  });
  function App() { return h("div", {}, h(AsyncPanel, {})); }
  const { root, view } = mount(App);
  await waitFor(() => root.textContent.includes("timed out"));
  assert.match(root.textContent, /timed out after 5ms/);
  view.dispose();
});

test("error boundary catches descendant rendering errors and retry recovers", async () => {
  let shouldFail = true;
  function BrokenPanel() {
    if (shouldFail) throw new Error("panel crashed");
    return h("p", {}, "Panel recovered");
  }
  function App() {
    return h("main", {}, h(ErrorBoundary, {
      fallback: ({ error, reset }) => h("button", {
        id: "recover",
        onClick() {
          shouldFail = false;
          reset();
        }
      }, "Recover: " + error.message)
    }, h(BrokenPanel, {})));
  }

  const errors = [];
  const { root, view } = mount(App, {}, (error, context) => errors.push([error.message, context.phase]));
  assert.match(root.textContent, /Recover: panel crashed/);
  assert.deepEqual(errors, [["panel crashed", "boundary-render"]]);

  const retryButton = findById(root, "recover");
  assert.ok(retryButton);
  retryButton.dispatch("click");
  await waitFor(() => root.textContent.includes("Panel recovered"));
  await view.flush();
  assert.deepEqual(errors, [["panel crashed", "boundary-render"]]);
  view.dispose();
});

test("error boundary resetKey retries a failed subtree when the key changes", () => {
  function Broken({ version }) {
    if (version === 1) throw new Error("version one failed");
    return h("p", {}, "version " + version);
  }
  function App({ version }) {
    return h(ErrorBoundary, {
      resetKey: version,
      fallback: ({ error }) => h("p", { role: "alert" }, error.message)
    }, h(Broken, { version }));
  }

  const { root, view } = mount(App, { version: 1 });
  assert.match(root.textContent, /version one failed/);
  view.update({ version: 2 });
  assert.match(root.textContent, /version 2/);
  view.dispose();
});

test("a boundary removes descendant component instances from a failed render transaction", () => {
  function Stateful() {
    return h("span", {}, "partial subtree");
  }
  function Broken() {
    h("div", {}, h(Stateful, {}));
    throw new Error("discard subtree");
  }
  function App() {
    return h(ErrorBoundary, {
      fallback: h("p", {}, "safe fallback")
    }, h(Broken, {}));
  }

  const { root, view } = mount(App);
  assert.match(root.textContent, /safe fallback/);
  assert.equal(view.componentCount, 1);
  view.dispose();
});

test("async components defer child component instances and effects until the module resolves", async () => {
  let resolveLoad;
  const lifecycle = [];
  const AsyncPanel = createAsyncComponent(() => new Promise(resolve => {
    resolveLoad = resolve;
  }));
  function Child() {
    useEffect(() => {
      lifecycle.push("mounted");
      return () => lifecycle.push("unmounted");
    }, []);
    return h("span", {}, "Deferred child");
  }
  function App() {
    return h("main", {}, h(AsyncPanel, {}, h(Child, {})));
  }

  const { root, view } = mount(App);
  await waitFor(() => typeof resolveLoad === "function");
  assert.deepEqual(lifecycle, []);
  assert.equal(view.componentCount, 2);

  resolveLoad(({ children }) => h("section", {}, children));
  await waitFor(() => root.textContent.includes("Deferred child"));
  await view.flush();
  assert.deepEqual(lifecycle, ["mounted"]);
  assert.equal(view.componentCount, 4);

  view.dispose();
  assert.deepEqual(lifecycle, ["mounted", "unmounted"]);
});

test("error-boundary caches are isolated between mounts from the same renderer", () => {
  const document = createDocument();
  const renderer = createDOMRenderer({ document });
  const firstRoot = document.createElement("main");
  const secondRoot = document.createElement("main");
  function Broken() { throw new Error("first mount failed"); }
  function Healthy() { return h("p", {}, "second mount healthy"); }
  function FirstApp() {
    return h(ErrorBoundary, {
      fallback: h("p", {}, "first mount fallback")
    }, h(Broken, {}));
  }
  function SecondApp() {
    return h(ErrorBoundary, {
      fallback: h("p", {}, "second mount fallback")
    }, h(Healthy, {}));
  }

  const first = renderer.mount({ component: FirstApp, root: firstRoot });
  const second = renderer.mount({ component: SecondApp, root: secondRoot });
  assert.match(firstRoot.textContent, /first mount fallback/);
  assert.match(secondRoot.textContent, /second mount healthy/);
  first.dispose();
  second.dispose();
});


test("async component reloads on resource-key changes and ignores stale results", async () => {
  const requests = [];
  const AsyncPanel = createAsyncComponent(({ signal, resourceKey, props }) =>
    new Promise(resolve => requests.push({ signal, resourceKey, props, resolve })), {
    loadKey: props => props.accountId,
    loading: ({ props }) => h("p", {}, "Loading " + props.accountId)
  });

  function App({ accountId }) {
    return h("main", {}, h(AsyncPanel, { accountId }));
  }

  const { root, view } = mount(App, { accountId: "account-a" });
  await waitFor(() => requests.length === 1);
  assert.match(root.textContent, /Loading account-a/);
  assert.equal(requests[0].resourceKey, "account-a");

  view.update({ accountId: "account-b" });
  await waitFor(() => requests.length === 2);
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(requests[1].resourceKey, "account-b");
  assert.match(root.textContent, /Loading account-b/);

  requests[0].resolve(({ props }) => h("p", {}, "Stale " + props.accountId));
  await tick(5);
  await view.flush();
  assert.doesNotMatch(root.textContent, /Stale account-a/);

  requests[1].resolve(({ props }) => h("p", {}, "Loaded " + props.accountId));
  await waitFor(() => root.textContent.includes("Loaded account-b"));
  await view.flush();
  assert.match(root.textContent, /Loaded account-b/);
  view.dispose();
});

test("ordinary prop changes do not reload an async module when loadKey is stable", async () => {
  let loads = 0;
  const AsyncPanel = createAsyncComponent(async () => {
    loads += 1;
    return ({ title }) => h("p", {}, title);
  }, {
    loadKey: props => props.accountId
  });

  function App({ accountId, title }) {
    return h("main", {}, h(AsyncPanel, { accountId, title }));
  }

  const { root, view } = mount(App, {
    accountId: "account-a",
    title: "First title"
  });
  await waitFor(() => root.textContent.includes("First title"));
  view.update({ accountId: "account-a", title: "Updated title" });
  assert.match(root.textContent, /Updated title/);
  assert.equal(loads, 1);
  view.dispose();
});

test("async component rejects invalid resource-key definitions", () => {
  assert.throws(
    () => createAsyncComponent(() => Promise.resolve(() => h("p", {}, "ok")), {
      loadKey: "account-id"
    }),
    /loadKey must be a function/
  );

  const AsyncPanel = createAsyncComponent(
    () => Promise.resolve(() => h("p", {}, "ok")),
    { loadKey: () => Promise.resolve("not synchronous") }
  );
  function App() { return h(AsyncPanel, {}); }
  assert.throws(() => mount(App), /loadKey must return a synchronous value/);
});
