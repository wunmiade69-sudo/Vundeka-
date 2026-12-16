import test from "node:test";
import assert from "node:assert/strict";
import { createDOMRenderer } from "../src/dom.js";
import { createStateScope } from "../src/state.js";
import { createStateContext } from "../src/state-hooks.js";
import { h } from "../src/vdom.js";

function createDocument() {
  const documentRef = {};
  function node(nodeType, nodeName, value = "") {
    return {
      nodeType, nodeName, nodeValue: value, ownerDocument: documentRef,
      parentNode: null, childNodes: [], attributesMap: new Map(), listeners: new Map(),
      style: { setProperty() {} },
      get children() { return this.childNodes.filter(child => child.nodeType === 1); },
      get attributes() { return [...this.attributesMap].map(([name, value]) => ({ name, value })); },
      setAttribute(name, value) { this.attributesMap.set(name, String(value)); },
      getAttribute(name) { return this.attributesMap.get(name) ?? null; },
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
      replaceChildren(...children) {
        for (const child of [...this.childNodes]) this.removeChild(child);
        for (const child of children) this.appendChild(child);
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
      contains(target) {
        return target === this || this.childNodes.some(child => child.contains(target));
      },
      addEventListener(type, handler) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(handler);
      },
      removeEventListener(type, handler) { this.listeners.get(type)?.delete(handler); },
      get textContent() {
        return this.nodeType === 3 ? this.nodeValue : this.childNodes.map(child => child.textContent).join("");
      },
      set textContent(value) {
        if (this.nodeType === 3) { this.nodeValue = String(value); return; }
        for (const child of [...this.childNodes]) this.removeChild(child);
        if (String(value)) this.appendChild(documentRef.createTextNode(String(value)));
      }
    };
  }
  documentRef.createElement = tag => node(1, String(tag).toUpperCase());
  documentRef.createTextNode = value => node(3, "#text", String(value));
  return documentRef;
}

function createStore(initial) {
  let value = initial;
  const listeners = new Set();
  return {
    getState: () => value,
    setState(next) {
      value = typeof next === "function" ? next(value) : next;
      for (const listener of [...listeners]) listener(value);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get listenerCount() { return listeners.size; }
  };
}

function mount(component, scope) {
  const document = createDocument();
  const root = document.createElement("main");
  const renderer = createDOMRenderer({ document });
  const view = renderer.mount({
    root,
    component: () => h(State.Provider, { value: scope }, h(component, {}))
  });
  return { root, view };
}

const State = createStateContext();

test("useSelector renders the initial selected state and reacts to store changes", async () => {
  const scope = createStateScope();
  const store = createStore({ count: 1, label: "one" });
  scope.register("counter", store);

  function Counter() {
    const count = State.useSelector("counter", state => state.count);
    return h("p", {}, String(count));
  }

  const { root, view } = mount(Counter, scope);
  assert.equal(root.textContent, "1");
  assert.equal(store.listenerCount, 1);

  store.setState({ count: 2, label: "two" });
  await view.flush();
  assert.equal(root.textContent, "2");
  view.dispose();
  assert.equal(store.listenerCount, 0);
  scope.dispose();
});

test("useSelector equality prevents renders when the selected value is unchanged", async () => {
  const scope = createStateScope();
  const store = createStore({ count: 1, label: "first" });
  scope.register("counter", store);
  let renders = 0;

  function Counter() {
    const count = State.useSelector("counter", state => state.count);
    renders += 1;
    return h("p", {}, String(count));
  }

  const { root, view } = mount(Counter, scope);
  assert.equal(renders, 1);
  store.setState({ count: 1, label: "second" });
  await view.flush();
  assert.equal(renders, 1);
  assert.equal(root.textContent, "1");
  view.dispose();
  scope.dispose();
});

test("useUpdate writes through the state scope and triggers subscribed components", async () => {
  const scope = createStateScope();
  const store = createStore({ count: 0 });
  scope.register("counter", store);
  let increment;

  function Counter() {
    const count = State.useSelector("counter", state => state.count);
    increment = State.useUpdate("counter");
    return h("button", { onClick: () => increment(state => ({ count: state.count + 1 })) }, String(count));
  }

  const { root, view } = mount(Counter, scope);
  increment(state => ({ count: state.count + 1 }));
  await view.flush();
  assert.equal(root.textContent, "1");
  view.dispose();
  assert.equal(store.listenerCount, 0);
  scope.dispose();
});

test("useStore and useStateScope expose the nearest provided scope", () => {
  const scope = createStateScope();
  const store = createStore({ ready: true });
  scope.register("session", store);
  let observed;

  function Consumer() {
    observed = {
      scope: State.useStateScope(),
      store: State.useStore("session")
    };
    return h("p", {}, "ready");
  }

  const { view } = mount(Consumer, scope);
  assert.equal(observed.scope, scope);
  assert.equal(observed.store, store);
  view.dispose();
  scope.dispose();
});

test("state hooks fail clearly outside a provider and reject invalid selectors", () => {
  const document = createDocument();
  const root = document.createElement("main");
  const renderer = createDOMRenderer({ document });
  function MissingProvider() {
    State.useStateScope();
    return h("p", {}, "unreachable");
  }
  assert.throws(() => renderer.mount({ root, component: MissingProvider }), /StateProvider ancestor/);

  const scope = createStateScope();
  scope.register("counter", createStore({ count: 1 }));
  function InvalidSelector() {
    State.useSelector("counter", null);
    return h("p", {}, "unreachable");
  }
  assert.throws(() => mount(InvalidSelector, scope), /selector must be a function/);
  scope.dispose();
});

test("component state subscriptions are released when keyed components unmount", async () => {
  const scope = createStateScope();
  const store = createStore({ count: 0 });
  scope.register("counter", store);
  function Counter() {
    const count = State.useSelector("counter", state => state.count);
    return h("span", {}, String(count));
  }
  function App({ visible }) {
    return h("div", {}, visible ? h(State.Provider, { value: scope }, h(Counter, { key: "counter" })) : h("p", {}, "hidden"));
  }

  const document = createDocument();
  const root = document.createElement("main");
  const view = createDOMRenderer({ document }).mount({ root, component: App, props: { visible: true } });
  assert.equal(store.listenerCount, 1);
  view.update({ visible: false });
  assert.equal(store.listenerCount, 0);
  store.setState({ count: 5 });
  await view.flush();
  assert.equal(root.textContent, "hidden");
  view.dispose();
  scope.dispose();
});


test("useSelector reads the new provider scope immediately when the provider changes", () => {
  const firstScope = createStateScope();
  const secondScope = createStateScope();
  const firstStore = createStore({ count: 1 });
  const secondStore = createStore({ count: 9 });
  firstScope.register("counter", firstStore);
  secondScope.register("counter", secondStore);

  function Counter() {
    const count = State.useSelector("counter", state => state.count);
    return h("p", {}, String(count));
  }
  function App({ scope }) {
    return h(State.Provider, { value: scope }, h(Counter, {}));
  }

  const document = createDocument();
  const root = document.createElement("main");
  const view = createDOMRenderer({ document }).mount({
    root, component: App, props: { scope: firstScope }
  });
  assert.equal(root.textContent, "1");

  view.update({ scope: secondScope });
  assert.equal(root.textContent, "9");
  view.dispose();
  assert.equal(firstStore.listenerCount, 0);
  assert.equal(secondStore.listenerCount, 0);
  firstScope.dispose();
  secondScope.dispose();
});
