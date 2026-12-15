import test from "node:test";
import assert from "node:assert/strict";
import { createDOMRenderer } from "../src/dom.js";
import { h } from "../src/vdom.js";
import {
  createContext, useCallback, useContext, useEffect, useMemo,
  useRef, useState
} from "../src/hooks.js";

function createDocument() {
  const documentRef = { activeElement: null };

  function makeNode(nodeType, nodeName, value = "") {
    const node = {
      nodeType, nodeName, nodeValue: value, ownerDocument: documentRef,
      parentNode: null, childNodes: [], attributesMap: new Map(),
      listeners: new Map(), style: { setProperty() {} },
      value: "", checked: false, disabled: false,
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
        if (documentRef.activeElement && child.contains(documentRef.activeElement)) {
          documentRef.activeElement = null;
        }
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
      focus() { documentRef.activeElement = this; },
      setSelectionRange(start, end, direction) {
        this.selectionStart = start;
        this.selectionEnd = end;
        this.selectionDirection = direction;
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

function setup(component, props = {}, options = {}) {
  const documentRef = createDocument();
  const root = documentRef.createElement("main");
  const errors = [];
  const renderer = createDOMRenderer({
    document: documentRef,
    onError(error, context) { errors.push([error.message, context.phase]); }
  });
  const view = renderer.mount({ component, root, props });
  return { documentRef, root, view, errors };
}

test("useState batches updates and preserves the mounted DOM node", async () => {
  let setCount;
  function Counter() {
    const [count, update] = useState(() => 0);
    setCount = update;
    return h("button", { id: "counter" }, String(count));
  }

  const { root, view } = setup(Counter);
  const original = view.element;
  setCount(value => value + 1);
  setCount(value => value + 1);
  setCount(value => value + 1);
  await view.flush();

  assert.equal(root.textContent, "3");
  assert.equal(view.element, original);
  assert.equal(view.componentCount, 1);
  view.dispose();
});

test("useEffect runs after mount, responds to dependencies and cleans up on unmount", async () => {
  const events = [];
  let setValue;
  function Effectful({ initial }) {
    const [value, update] = useState(initial);
    setValue = update;
    useEffect(() => {
      events.push("setup:" + value);
      return () => events.push("cleanup:" + value);
    }, [value]);
    return h("p", {}, String(value));
  }

  const { view } = setup(Effectful, { initial: 1 });
  assert.deepEqual(events, ["setup:1"]);
  view.update({ initial: 2 });
  assert.deepEqual(events, ["setup:1"]);
  setValue(3);
  await view.flush();
  assert.deepEqual(events, ["setup:1", "cleanup:1", "setup:3"]);
  view.dispose();
  assert.deepEqual(events, ["setup:1", "cleanup:1", "setup:3", "cleanup:3"]);
});

test("effects without dependencies rerun after each committed render", () => {
  const events = [];
  function Effectful({ value }) {
    useEffect(() => { events.push(value); });
    return h("p", {}, value);
  }

  const { view } = setup(Effectful, { value: "a" });
  view.update({ value: "b" });
  assert.deepEqual(events, ["a", "b"]);
  view.dispose();
});

test("keyed component instances retain their state when siblings are reordered", async () => {
  const setters = new Map();
  function Item({ id }) {
    const [count, setCount] = useState(0);
    setters.set(id, setCount);
    return h("li", { id: "item-" + id }, id + ":" + count);
  }
  function List({ order }) {
    return h("ul", {}, order.map(id => h(Item, { key: id, id })));
  }

  const { view } = setup(List, { order: ["a", "b", "c"] });
  const originalA = view.element.children[0];
  setters.get("a")(9);
  await view.flush();
  view.update({ order: ["c", "a", "b"] });

  assert.equal(view.element.children[1], originalA);
  assert.deepEqual(view.element.children.map(node => node.textContent), ["c:0", "a:9", "b:0"]);
  view.dispose();
});

test("createContext and useContext propagate values through keyed virtual providers", () => {
  const Locale = createContext("en");
  function Localized() {
    return h("p", {}, useContext(Locale));
  }
  function App({ locale }) {
    return h(Locale.Provider, { value: locale }, h(Localized, { key: "label" }));
  }

  const { view } = setup(App, { locale: "yo" });
  assert.equal(view.element.textContent, "yo");
  view.update({ locale: "en-GB" });
  assert.equal(view.element.textContent, "en-GB");
  view.dispose();
});

test("useMemo and useCallback retain values while dependencies are unchanged", () => {
  let observed;
  let calculations = 0;
  function Memoized({ value }) {
    const result = useMemo(() => {
      calculations += 1;
      return { value };
    }, [value]);
    const callback = useCallback(() => result.value, [result]);
    const reference = useRef("stable");
    reference.current = result.value;
    observed = { result, callback, reference };
    return h("p", {}, callback());
  }

  const { view } = setup(Memoized, { value: "same" });
  const previous = observed;
  view.update({ value: "same" });
  assert.equal(calculations, 1);
  assert.equal(observed.result, previous.result);
  assert.equal(observed.callback, previous.callback);
  assert.equal(observed.reference, previous.reference);
  view.update({ value: "changed" });
  assert.equal(calculations, 2);
  assert.equal(observed.reference, previous.reference);
  assert.equal(observed.reference.current, "changed");
  view.dispose();
});

test("hook order violations fail safely without replacing the previous DOM", () => {
  function Conditional({ extra }) {
    const [value] = useState("stable");
    if (extra) useMemo(() => value, []);
    return h("p", {}, value);
  }

  const { view } = setup(Conditional, { extra: false });
  const original = view.element;
  assert.throws(() => view.update({ extra: true }), /Hook order changed/);
  assert.equal(view.element, original);
  assert.equal(view.element.textContent, "stable");
  view.dispose();
});

test("state updates triggered by an effect schedule a follow-up committed render", async () => {
  function EffectCounter() {
    const [value, setValue] = useState(0);
    useEffect(() => {
      if (value === 0) setValue(1);
    }, [value]);
    return h("p", {}, String(value));
  }

  const { view } = setup(EffectCounter);
  await view.flush();
  assert.equal(view.element.textContent, "1");
  view.dispose();
});

test("hooks reject calls outside a component render", () => {
  assert.throws(() => useState(0), /only be called while/);
  assert.throws(() => useEffect(() => {}), /only be called while/);
  assert.throws(() => useMemo(() => 1, []), /only be called while/);
  assert.throws(() => useCallback(() => {}, []), /only be called while/);
  assert.throws(() => useRef(), /only be called while/);
  assert.throws(() => useContext(createContext(null)), /only be called while/);
});

test("unmounted keyed components run effect cleanups and stop state updates", async () => {
  const events = [];
  let updateItem;
  function Item() {
    const [value, setValue] = useState(0);
    updateItem = setValue;
    useEffect(() => {
      events.push("mount");
      return () => events.push("unmount");
    }, []);
    return h("span", {}, String(value));
  }
  function App({ visible }) {
    return h("div", {}, visible ? h(Item, { key: "item" }) : h("em", {}, "hidden"));
  }

  const { view } = setup(App, { visible: true });
  view.update({ visible: false });
  assert.deepEqual(events, ["mount", "unmount"]);
  updateItem(99);
  await view.flush();
  assert.equal(view.element.textContent, "hidden");
  view.dispose();
});


test("state updates remain uncommitted after a failed render and apply on recovery", async () => {
  let setCount;
  let shouldFail = false;
  function Counter() {
    const [count, update] = useState(0);
    setCount = update;
    if (shouldFail) throw new Error("temporary render failure");
    return h("p", {}, String(count));
  }

  const { root, view, errors } = setup(Counter);
  shouldFail = true;
  setCount(1);
  setCount(value => value + 1);
  await view.flush();

  assert.equal(root.textContent, "0");
  assert.deepEqual(errors, [["temporary render failure", "scheduled-render"]]);

  shouldFail = false;
  view.update({});
  assert.equal(root.textContent, "2");
  view.dispose();
});

test("state updates queued before unmount are discarded and stale setters are disconnected", async () => {
  const lifecycle = [];
  let setItemValue;
  function Item() {
    const [value, update] = useState(0);
    setItemValue = update;
    useEffect(() => {
      lifecycle.push("mount");
      return () => lifecycle.push("unmount");
    }, []);
    return h("span", {}, String(value));
  }
  function App({ visible }) {
    return h("div", {}, visible ? h(Item, { key: "item" }) : h("p", {}, "hidden"));
  }

  const { root, view } = setup(App, { visible: true });
  setItemValue(7);
  view.update({ visible: false });
  await view.flush();
  assert.equal(root.textContent, "hidden");
  assert.deepEqual(lifecycle, ["mount", "unmount"]);

  setItemValue(99);
  await view.flush();
  assert.equal(root.textContent, "hidden");
  assert.deepEqual(lifecycle, ["mount", "unmount"]);
  view.dispose();
});

test("all effect cleanups run even when one cleanup throws", () => {
  const events = [];
  function ResourceOwner() {
    useEffect(() => () => {
      events.push("first cleanup");
      throw new Error("cleanup failed");
    }, []);
    useEffect(() => () => {
      events.push("second cleanup");
    }, []);
    return h("p", {}, "resources mounted");
  }

  const { view, errors } = setup(ResourceOwner);
  view.dispose();
  assert.deepEqual(events, ["second cleanup", "first cleanup"]);
  assert.deepEqual(errors, [["cleanup failed", "effect-cleanup"]]);
  assert.equal(view.isDisposed, true);
});


test("functional state updater runs once when its render is retried after failure", async () => {
  let setValue;
  let updaterCalls = 0;
  let shouldFail = false;
  function Counter() {
    const [value, update] = useState(0);
    setValue = update;
    if (shouldFail) throw new Error("render temporarily unavailable");
    return h("p", {}, String(value));
  }

  const { root, view } = setup(Counter);
  shouldFail = true;
  setValue(previous => {
    updaterCalls += 1;
    return previous + 1;
  });
  await view.flush();
  assert.equal(root.textContent, "0");
  assert.equal(updaterCalls, 1);

  shouldFail = false;
  view.update({});
  assert.equal(root.textContent, "1");
  assert.equal(updaterCalls, 1);
  view.dispose();
});
