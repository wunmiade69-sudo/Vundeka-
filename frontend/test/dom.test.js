import test from "node:test";
import assert from "node:assert/strict";
import { createDOMRenderer } from "../src/dom.js";
import { h } from "../src/vdom.js";
import { Button } from "../src/ui.js";

function createFakeDocument() {
  const documentRef = { activeElement: null };
  function createNode(nodeType = 1) {
    return {
      nodeType, ownerDocument: documentRef, parentNode: null, children: [],
      id: "", _textContent: "", nodeName: nodeType === 3 ? "#text" : "DIV",
      namespaceURI: "http://www.w3.org/1999/xhtml",
      get textContent() {
        if (nodeType === 3) return this.nodeValue ?? this._textContent;
        return this.children.length ? this.children.map(child => child.textContent).join("") : this._textContent;
      },
      set textContent(value) {
        this._textContent = String(value);
        if (nodeType === 3) {
          this.nodeValue = String(value);
          return;
        }
        for (const child of [...this.children]) this.removeChild(child);
        if (String(value)) this.appendChild(documentRef.createTextNode(String(value)));
      },
      _attributes: new Map(),
      _events: new Map(),
      get attributes() { return [...this._attributes].map(([name, value]) => ({ name, value })); },
      setAttribute(name, value) { this._attributes.set(name, String(value)); },
      getAttribute(name) { return this._attributes.has(name) ? this._attributes.get(name) : null; },
      removeAttribute(name) { this._attributes.delete(name); },
      addEventListener(type, handler) {
        if (!this._events.has(type)) this._events.set(type, new Set());
        this._events.get(type).add(handler);
      },
      removeEventListener(type, handler) { this._events.get(type)?.delete(handler); },
      insertBefore(child, reference) {
        if (child === reference) return child;
        if (child.parentNode) child.parentNode.removeChild(child);
        const index = reference === null ? this.children.length : this.children.indexOf(reference);
        if (index < 0) throw new Error("Reference node is not a child");
        child.parentNode = this;
        this.children.splice(index, 0, child);
        return child;
      },
      replaceChild(next, previous) {
        const index = this.children.indexOf(previous);
        if (index < 0) throw new Error("Node is not a child");
        if (next.parentNode) next.parentNode.removeChild(next);
        this.children[index] = next;
        next.parentNode = this;
        previous.parentNode = null;
        return previous;
      },
      appendChild(child) {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      removeChild(child) {
        const index = this.children.indexOf(child);
        if (index < 0) throw new Error("Node is not a child");
        this.children.splice(index, 1);
        child.parentNode = null;
        if (documentRef.activeElement && child.contains?.(documentRef.activeElement)) documentRef.activeElement = null;
        return child;
      },
      replaceChildren(...children) {
        for (const child of [...this.children]) this.removeChild(child);
        for (const child of children) this.appendChild(child);
      },
      contains(target) {
        return target === this || this.children.some(child => child.contains?.(target));
      },
      focus() { documentRef.activeElement = this; },
      setSelectionRange(start, end, direction) {
        this.selectionStart = start;
        this.selectionEnd = end;
        this.selectionDirection = direction;
      }
    };
  }
  documentRef.createElement = tag => {
    const element = createNode(1);
    element.nodeName = String(tag).toUpperCase();
    element.style = { setProperty(name, value) { element._style ??= new Map(); element._style.set(name, value); } };
    return element;
  };
  documentRef.createTextNode = value => {
    const node = createNode(3);
    node.nodeValue = String(value);
    node.textContent = String(value);
    return node;
  };
  return { documentRef, createNode };
}

test("DOM renderer mounts, updates and disposes a component root", () => {
  const { documentRef, createNode } = createFakeDocument();
  const root = createNode();
  const handle = createDOMRenderer({ document: documentRef }).mount({
    root, props: { title: "first" },
    component: props => {
      const element = createNode();
      element.textContent = props.title;
      return element;
    }
  });
  assert.equal(root.children.length, 1);
  assert.equal(handle.element.textContent, "first");
  handle.update({ title: "second" });
  assert.equal(root.children.length, 1);
  assert.equal(handle.element.textContent, "second");
  handle.dispose();
  handle.dispose();
  assert.equal(root.children.length, 0);
  assert.equal(handle.isDisposed, true);
});

test("failed component updates leave the last rendered element intact", () => {
  const { documentRef, createNode } = createFakeDocument();
  const root = createNode();
  const handle = createDOMRenderer({ document: documentRef }).mount({
    root,
    props: { fail: false },
    component: props => {
      if (props.fail) throw new Error("render failed");
      return createNode();
    }
  });
  const original = handle.element;
  assert.throws(() => handle.update({ fail: true }), /render failed/);
  assert.equal(root.children[0], original);
  handle.dispose();
});

test("DOM renderer preserves focus and text selection by stable element ID", () => {
  const { documentRef, createNode } = createFakeDocument();
  const root = createNode();
  const handle = createDOMRenderer({ document: documentRef }).mount({
    root, props: { value: "hello" },
    component: props => {
      const section = createNode();
      const input = createNode();
      input.id = "profile-name";
      input.value = props.value;
      section.appendChild(input);
      return section;
    }
  });
  const input = handle.element.children[0];
  input.focus();
  input.setSelectionRange(2, 4, "forward");
  handle.update({ value: "hello!" });
  const replacement = handle.element.children[0];
  assert.equal(replacement, input);
  assert.equal(documentRef.activeElement, replacement);
  assert.equal(replacement.selectionStart, 2);
  assert.equal(replacement.selectionEnd, 4);
  assert.equal(replacement.selectionDirection, "forward");
  handle.dispose();
});



test("hydrate attaches Vundeka events and updates existing server markup in place", () => {
  const { documentRef, createNode } = createFakeDocument();
  const root = createNode();
  const serverButton = createNode();
  serverButton.nodeName = "BUTTON";
  serverButton.setAttribute("id", "server-action");
  serverButton.appendChild(documentRef.createTextNode("Server count: 2"));
  root.appendChild(serverButton);

  let clicks = 0;
  const view = createDOMRenderer({ document: documentRef }).hydrate({
    root,
    props: { count: 2 },
    component: ({ count }) => h("button", {
      id: "server-action",
      type: "button",
      onClick: () => { clicks += 1; }
    }, "Server count: " + count)
  });

  assert.equal(view.wasHydrated, true);
  assert.equal(view.element, serverButton);
  assert.equal(root.children[0], serverButton);
  assert.equal(serverButton._events.get("click").size, 1);
  [...serverButton._events.get("click")][0]({ type: "click", currentTarget: serverButton });
  assert.equal(clicks, 1);

  view.update({ count: 3 });
  assert.equal(view.element, serverButton);
  assert.equal(serverButton.textContent, "Server count: 3");
  view.dispose();
});

test("hydrate safely replaces incompatible server markup", () => {
  const { documentRef, createNode } = createFakeDocument();
  const root = createNode();
  const serverSection = createNode();
  serverSection.nodeName = "SECTION";
  root.appendChild(serverSection);

  const view = createDOMRenderer({ document: documentRef }).hydrate({
    root,
    component: () => h("button", { id: "replacement" }, "Client view")
  });
  assert.equal(view.wasHydrated, false);
  assert.notEqual(view.element, serverSection);
  assert.equal(root.children[0], view.element);
  assert.equal(view.element.textContent, "Client view");
  view.dispose();
});

test("dispose removes only the renderer-owned element", () => {
  const { documentRef, createNode } = createFakeDocument();
  const root = createNode();
  const handle = createDOMRenderer({ document: documentRef }).mount({ root, component: () => createNode() });
  const external = createNode();
  root.appendChild(external);
  handle.dispose();
  assert.deepEqual(root.children, [external]);
});

test("DOM renderer rejects invalid component results and roots", () => {
  const { documentRef, createNode } = createFakeDocument();
  const renderer = createDOMRenderer({ document: documentRef });
  const root = createNode();
  assert.throws(() => renderer.mount({ root, component: () => "not an element" }), /virtual node or DOM root/);
  assert.throws(() => renderer.mount({ root: {}, component: () => createNode() }), /mount root/);
  assert.throws(() => createDOMRenderer({ document: null }), /document is required/);
});


test("keyed DOM children are moved without replacing their node identities", () => {
  const { documentRef, createNode } = createFakeDocument();
  const root = createNode();
  const handle = createDOMRenderer({ document: documentRef }).mount({
    root,
    props: { order: ["a", "b", "c"] },
    component: ({ order }) => {
      const list = documentRef.createElement("ul");
      for (const key of order) {
        const item = documentRef.createElement("li");
        item.setAttribute("data-vdk-key", key);
        item.textContent = key;
        list.appendChild(item);
      }
      return list;
    }
  });

  const originalB = handle.element.children[1];
  handle.update({ order: ["c", "b", "a"] });
  assert.deepEqual(handle.element.children.map(item => item.textContent), ["c", "b", "a"]);
  assert.equal(handle.element.children[1], originalB);
  handle.dispose();
});

test("duplicate sibling keys are rejected without corrupting the mounted tree", () => {
  const { documentRef } = createFakeDocument();
  const root = documentRef.createElement("div");
  const handle = createDOMRenderer({ document: documentRef }).mount({
    root,
    props: { keys: ["a", "b"] },
    component: ({ keys }) => {
      const list = documentRef.createElement("ul");
      for (const key of keys) {
        const item = documentRef.createElement("li");
        item.setAttribute("data-vdk-key", key);
        item.textContent = key;
        list.appendChild(item);
      }
      return list;
    }
  });
  const originalRoot = handle.element;
  assert.throws(() => handle.update({ keys: ["a", "a"] }), /Duplicate sibling key/);
  assert.equal(handle.element, originalRoot);
  assert.deepEqual(handle.element.children.map(item => item.textContent), ["a", "b"]);
  handle.dispose();
});


test("failed nested DOM reconciliation restores attributes, text and node identity", () => {
  const { documentRef } = createFakeDocument();
  const root = documentRef.createElement("main");
  const renderer = createDOMRenderer({ document: documentRef });

  function App({ version }) {
    const section = documentRef.createElement("section");
    section.setAttribute("data-version", version);
    const label = documentRef.createElement("span");
    label.setAttribute(version === "one" ? "data-old" : "data-new", version);
    label.textContent = version;
    section.appendChild(label);
    return section;
  }

  const view = renderer.mount({ root, component: App, props: { version: "one" } });
  const originalSection = view.element;
  const originalLabel = originalSection.children[0];
  const originalSetAttribute = originalLabel.setAttribute.bind(originalLabel);
  let injected = false;
  originalLabel.setAttribute = (name, value) => {
    if (!injected && name === "data-new") {
      injected = true;
      throw new Error("injected DOM write failure");
    }
    return originalSetAttribute(name, value);
  };

  assert.throws(
    () => view.update({ version: "two" }),
    /injected DOM write failure/
  );

  assert.equal(view.element, originalSection);
  assert.equal(root.children[0], originalSection);
  assert.equal(originalSection.getAttribute("data-version"), "one");
  assert.equal(originalLabel.getAttribute("data-old"), "one");
  assert.equal(originalLabel.getAttribute("data-new"), null);
  assert.equal(originalLabel.textContent, "one");

  originalLabel.setAttribute = originalSetAttribute;
  view.update({ version: "three" });
  assert.equal(originalSection.getAttribute("data-version"), "three");
  assert.equal(originalLabel.textContent, "three");
  view.dispose();
});

test("failed reconciliation restores managed event handlers without duplicating listeners", () => {
  const { documentRef } = createFakeDocument();
  const root = documentRef.createElement("main");
  let oldClicks = 0;
  let newClicks = 0;
  const oldHandler = () => { oldClicks += 1; };
  const newHandler = () => { newClicks += 1; };

  function App({ next }) {
    return h("button", {
      onClick: next ? newHandler : oldHandler
    }, next ? h("span", {}, "after") : "before");
  }

  const view = createDOMRenderer({ document: documentRef }).mount({
    root, component: App, props: { next: false }
  });
  const originalButton = view.element;
  const originalInsertBefore = originalButton.insertBefore.bind(originalButton);
  let injected = false;
  originalButton.insertBefore = (next, reference) => {
    if (!injected) {
      injected = true;
      throw new Error("injected child insertion failure");
    }
    return originalInsertBefore(next, reference);
  };

  assert.throws(
    () => view.update({ next: true }),
    /injected child insertion failure/
  );
  assert.equal(view.element, originalButton);
  assert.equal(originalButton.textContent, "before");
  assert.equal(originalButton._events.get("click")?.size ?? 0, 1);

  for (const listener of originalButton._events.get("click") ?? []) {
    listener({ type: "click", currentTarget: originalButton, target: originalButton });
  }
  assert.equal(oldClicks, 1);
  assert.equal(newClicks, 0);

  originalButton.insertBefore = originalInsertBefore;
  view.update({ next: true });
  assert.equal(originalButton.textContent, "after");
  assert.equal(originalButton._events.get("click")?.size ?? 0, 1);
  for (const listener of originalButton._events.get("click") ?? []) {
    listener({ type: "click", currentTarget: originalButton, target: originalButton });
  }
  assert.equal(oldClicks, 1);
  assert.equal(newClicks, 1);

  view.dispose();
  assert.equal(originalButton._events.get("click")?.size ?? 0, 0);
});;


test("committed subtree removal and view disposal release managed event listeners", () => {
  const { documentRef } = createFakeDocument();
  const root = documentRef.createElement("main");
  let calls = 0;
  const handler = () => { calls += 1; };

  function App({ visible }) {
    return h("div", {}, visible
      ? h("button", { onClick: handler }, "active")
      : h("p", {}, "inactive"));
  }

  const view = createDOMRenderer({ document: documentRef }).mount({
    root, component: App, props: { visible: true }
  });
  const oldButton = view.element.children[0];
  assert.equal(oldButton._events.get("click")?.size, 1);

  view.update({ visible: false });
  assert.equal(oldButton._events.get("click")?.size ?? 0, 0);
  assert.equal(view.element.textContent, "inactive");

  view.update({ visible: true });
  const currentButton = view.element.children[0];
  assert.equal(currentButton._events.get("click")?.size, 1);
  view.dispose();
  assert.equal(currentButton._events.get("click")?.size ?? 0, 0);
  assert.equal(calls, 0);
});


test("reports synchronous VNode event handler failures through onError", () => {
  const { documentRef } = createFakeDocument();
  const root = documentRef.createElement("main");
  const failures = [];

  function App() {
    return h("button", {
      onClick() { throw new Error("synchronous click failed"); }
    }, "Trigger");
  }

  const view = createDOMRenderer({
    document: documentRef,
    onError(error, context) { failures.push([error.message, context.phase, context.eventType, context.component]); }
  }).mount({ root, component: App });
  const button = view.element;

  for (const listener of button._events.get("click") ?? []) {
    listener({ type: "click", currentTarget: button, target: button });
  }

  assert.deepEqual(failures, [["synchronous click failed", "event-handler", "click", App]]);
  view.dispose();
});

test("reports rejected asynchronous Vundeka UI event handlers without an unhandled rejection", async () => {
  const { documentRef } = createFakeDocument();
  const root = documentRef.createElement("main");
  let report;
  const reported = new Promise(resolve => { report = resolve; });

  function App() {
    return Button({
      document: documentRef,
      children: "Save",
      onClick: async () => { throw new Error("asynchronous save failed"); }
    });
  }

  const view = createDOMRenderer({
    document: documentRef,
    onError(error, context) { report([error, context]); }
  }).mount({ root, component: App });

  const button = view.element;
  for (const listener of button._events.get("click") ?? []) {
    listener({ type: "click", currentTarget: button, target: button });
  }

  const [error, context] = await reported;
  assert.equal(error.message, "asynchronous save failed");
  assert.equal(context.phase, "event-handler");
  assert.equal(context.eventType, "click");
  assert.equal(context.component, App);
  view.dispose();
});

test("keeps guarded event listener identity stable across ordinary rerenders", () => {
  const { documentRef } = createFakeDocument();
  const root = documentRef.createElement("main");
  const onClick = () => {};

  function App({ label }) {
    return h("button", { onClick }, label);
  }

  const view = createDOMRenderer({ document: documentRef }).mount({
    root, component: App, props: { label: "Before" }
  });
  const button = view.element;
  const originalListener = [...button._events.get("click")][0];

  view.update({ label: "After" });

  assert.equal(button._events.get("click").size, 1);
  assert.equal([...button._events.get("click")][0], originalListener);
  view.dispose();
});

test('hydration reports empty-root recovery without claiming server markup was reused',()=>{
 const {documentRef,createNode}=createFakeDocument(),root=createNode(),mismatches=[];
 function App(){return h('main',{},'Client rendered');}
 const view=createDOMRenderer({document:documentRef,onHydrationMismatch(info){mismatches.push(info);}}).hydrate({root,component:App});
 assert.equal(view.wasHydrated,false);assert.equal(view.hydrationStatus,'recovered');
 assert.deepEqual(view.hydrationMismatch,{reason:'empty-root',expectedNodeName:'MAIN',actualNodeNames:[]});
 assert.deepEqual(mismatches,[view.hydrationMismatch]);assert.equal(root.children[0],view.element);view.dispose();
});
test('hydration reports incompatible server root markup and recovers through client rendering',()=>{
 const {documentRef,createNode}=createFakeDocument(),root=createNode(),serverNode=documentRef.createElement('aside');root.appendChild(serverNode);
 let mismatch;function App(){return h('main',{},'Recovered');}
 const view=createDOMRenderer({document:documentRef,onHydrationMismatch(info){mismatch=info;}}).hydrate({root,component:App});
 assert.equal(mismatch.reason,'root-node-mismatch');assert.equal(mismatch.expectedNodeName,'MAIN');
 assert.deepEqual(mismatch.actualNodeNames,['ASIDE']);assert.equal(view.hydrationStatus,'recovered');assert.equal(view.wasHydrated,false);
 assert.equal(root.children[0],view.element);assert.equal(serverNode.parentNode,null);view.dispose();
});


test('hydration reports text and attribute mismatches while retaining the compatible root', () => {
  const { documentRef } = createFakeDocument();
  const root = documentRef.createElement('div');
  const serverMain = documentRef.createElement('main');
  serverMain.setAttribute('data-mode', 'server');
  serverMain.appendChild(documentRef.createTextNode('Server output'));
  root.appendChild(serverMain);
  const reports = [];

  const view = createDOMRenderer({
    document: documentRef,
    onHydrationMismatch(info) { reports.push(info); }
  }).hydrate({
    root,
    component: () => h('main', { 'data-mode': 'client' }, 'Client output')
  });

  assert.equal(view.wasHydrated, true);
  assert.equal(view.hydrationStatus, 'recovered');
  assert.equal(view.element, serverMain);
  assert.equal(serverMain.textContent, 'Client output');
  assert.equal(serverMain.getAttribute('data-mode'), 'client');
  assert.equal(reports.length, 1);
  assert.equal(reports[0], view.hydrationMismatch);
  assert.equal(reports[0].reason, 'nested-mismatch');
  assert.deepEqual(reports[0].mismatches.map(item => item.reason).sort(), [
    'attribute-mismatch',
    'text-mismatch'
  ]);
});

test('hydration reports missing and unexpected nested nodes before repairing them', () => {
  const { documentRef } = createFakeDocument();
  const root = documentRef.createElement('div');
  const serverMain = documentRef.createElement('main');
  const oldChild = documentRef.createElement('span');
  oldChild.textContent = 'old';
  serverMain.appendChild(oldChild);
  root.appendChild(serverMain);
  let report;

  const view = createDOMRenderer({
    document: documentRef,
    onHydrationMismatch(info) { report = info; }
  }).hydrate({
    root,
    component: () => h('main', {}, h('button', {}, 'new'))
  });

  assert.equal(view.hydrationStatus, 'recovered');
  assert.equal(view.element, serverMain);
  assert.equal(serverMain.children[0].nodeName, 'BUTTON');
  assert.equal(oldChild.parentNode, null);
  assert.ok(report.mismatches.some(item => item.reason === 'missing-child'));
  assert.ok(report.mismatches.some(item => item.reason === 'unexpected-child'));
  view.dispose();
});


test("DOM renderer normalizes multiword event props to native lowercase event names", () => {
  const { documentRef } = createFakeDocument();
  const root = documentRef.createElement("main");
  const received = [];
  const view = createDOMRenderer({ document: documentRef }).mount({
    root,
    component: () => h("textarea", {
      onKeyDown: event => received.push(["keydown", event.key]),
      onKeyUp: event => received.push(["keyup", event.key]),
      onDoubleClick: event => received.push(["dblclick", event.type])
    })
  });

  const editor = view.element;
  assert.equal(editor._events.has("keydown"), true);
  assert.equal(editor._events.has("keyup"), true);
  assert.equal(editor._events.has("doubleclick"), true);
  for (const [type, key] of [["keydown", "q"], ["keyup", "q"], ["doubleclick", "q"]]) {
    for (const listener of editor._events.get(type) ?? []) listener({ type, key, currentTarget: editor, target: editor });
  }
  assert.deepEqual(received, [["keydown", "q"], ["keyup", "q"], ["dblclick", "doubleclick"]]);
  view.dispose();
});
