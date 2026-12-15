import test from "node:test";
import assert from "node:assert/strict";
import { createDOMRenderer } from "../src/dom.js";
import { Fragment, h, text } from "../src/vdom.js";

function createDocument() {
  const documentRef = { activeElement: null };

  function makeNode(nodeType, nodeName, value = "") {
    return {
      nodeType,
      nodeName,
      namespaceURI: nodeType === 1 ? "http://www.w3.org/1999/xhtml" : null,
      ownerDocument: documentRef,
      parentNode: null,
      childNodes: [],
      attributesMap: new Map(),
      listeners: new Map(),
      style: { setProperty() {} },
      get children() { return this.childNodes.filter(child => child.nodeType === 1); },
      get attributes() { return [...this.attributesMap].map(([name, value]) => ({ name, value })); },
      setAttribute(name, value) { this.attributesMap.set(name, String(value)); },
      getAttribute(name) { return this.attributesMap.has(name) ? this.attributesMap.get(name) : null; },
      removeAttribute(name) { this.attributesMap.delete(name); },
      appendChild(child) { return this.insertBefore(child, null); },
      insertBefore(child, reference) {
        if (child === reference) return child;
        if (child.parentNode) child.parentNode.removeChild(child);
        const index = reference === null ? this.childNodes.length : this.childNodes.indexOf(reference);
        if (index < 0) throw new Error("Reference child not found");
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
          handler({ type, currentTarget: this, preventDefault() {} });
        }
      },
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
      set textContent(value) {
        this.replaceChildren();
        if (String(value)) this.appendChild(documentRef.createTextNode(String(value)));
      }
    };
  }

  documentRef.createElement = tag => makeNode(1, String(tag).toUpperCase());
  documentRef.createTextNode = value => {
    const node = makeNode(3, "#text");
    node.nodeValue = String(value);
    return node;
  };
  return documentRef;
}

test("h creates immutable nested virtual nodes and flattens children", () => {
  const tree = h("main", { id: "app" }, [
    h("h1", {}, "Vundeka"),
    ["ready", 0, false, null]
  ]);
  assert.equal(tree.type, "main");
  assert.equal(tree.children.length, 3);
  assert.equal(tree.children[1].value, "ready");
  assert.equal(tree.children[2].value, "0");
  assert.equal(Object.isFrozen(tree), true);
  assert.throws(() => h("main", [], "bad"), /props must be an object/);
});

test("renderer reconciles nested keyed children and preserves moved node identity", () => {
  const documentRef = createDocument();
  const root = documentRef.createElement("div");
  const renderer = createDOMRenderer({ document: documentRef });
  const component = ({ items }) => h("ul", { id: "items" },
    items.map(item => h("li", { key: item.id, id: "item-" + item.id }, item.label))
  );
  const items = [
    { id: "a", label: "Alpha" },
    { id: "b", label: "Beta" },
    { id: "c", label: "Gamma" }
  ];
  const view = renderer.mount({ component, root, props: { items } });
  const originalB = view.element.children[1];

  view.update({ items: [items[2], items[1], items[0]] });

  assert.deepEqual(view.element.children.map(item => item.textContent), ["Gamma", "Beta", "Alpha"]);
  assert.equal(view.element.children[1], originalB);
  assert.equal(documentRef.getElementById, undefined);
  view.dispose();
});

test("renderer patches text, attributes and handlers without replacing elements", () => {
  const documentRef = createDocument();
  const root = documentRef.createElement("div");
  const calls = [];
  const component = ({ label, handler }) => h("button", {
    id: "action",
    className: "vdk-button",
    type: "button",
    onClick: handler
  }, label);
  const view = createDOMRenderer({ document: documentRef }).mount({
    root,
    component,
    props: { label: "Before", handler: () => calls.push("before") }
  });
  const button = view.element;

  button.dispatch("click");
  view.update({ label: "After", handler: () => calls.push("after") });
  view.element.dispatch("click");

  assert.equal(view.element, button);
  assert.equal(view.element.textContent, "After");
  assert.deepEqual(calls, ["before", "after"]);
  view.dispose();
});

test("function components and Fragment compose into a single reconciled tree", () => {
  const documentRef = createDocument();
  const root = documentRef.createElement("div");
  function Greeting(props) {
    return h("strong", {}, "Hello " + props.name);
  }
  const component = ({ name }) => h("section", {},
    h(Fragment, { key: "greeting" },
      h(Greeting, { name }),
      h("span", {}, text("!"))
    )
  );
  const view = createDOMRenderer({ document: documentRef }).mount({
    root, component, props: { name: "Vundeka" }
  });
  assert.equal(view.element.textContent, "Hello Vundeka!");
  assert.equal(view.element.children[0].nodeName, "VDK-FRAGMENT");
  view.update({ name: "World" });
  assert.equal(view.element.textContent, "Hello World!");
  view.dispose();
});

test("duplicate virtual sibling keys fail before changing the existing DOM", () => {
  const documentRef = createDocument();
  const root = documentRef.createElement("div");
  const component = ({ keys }) => h("ul", {},
    keys.map(key => h("li", { key }, key))
  );
  const view = createDOMRenderer({ document: documentRef }).mount({
    root, component, props: { keys: ["one", "two"] }
  });
  const original = view.element;
  assert.throws(() => view.update({ keys: ["one", "one"] }), /Duplicate sibling key/);
  assert.equal(view.element, original);
  assert.deepEqual(view.element.children.map(item => item.textContent), ["one", "two"]);
  view.dispose();
});
