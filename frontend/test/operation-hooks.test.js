import test from "node:test";
import assert from "node:assert/strict";
import { createDOMRenderer } from "../src/dom.js";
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
      dispatch(type) {
        for (const handler of [...(this.listeners.get(type) ?? [])]) {
          handler({ type, target: this, preventDefault() {} });
        }
      },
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

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const State = createStateContext();

function mount(component, props = {}) {
  const document = createDocument();
  const root = document.createElement("main");
  const view = createDOMRenderer({ document }).mount({ root, component, props });
  return { root, view };
}

test("useAsyncOperation exposes pending and success through component state", async () => {
  const task = deferred();
  let pending;
  let renders = 0;

  function Search() {
    const operation = State.useAsyncOperation(() => task.promise);
    renders += 1;
    return h("button", {
      type: "button",
      onClick: () => { pending = operation.run("vundeka"); }
    }, operation.status);
  }

  const { root, view } = mount(Search);
  assert.equal(root.textContent, "idle");
  root.children[0].dispatch("click");
  await view.flush();
  assert.equal(root.textContent, "pending");
  assert.equal(renders, 2);

  task.resolve({ count: 3 });
  assert.deepEqual(await pending, { count: 3 });
  await view.flush();
  assert.equal(root.textContent, "success");
  view.dispose();
});

test("useAsyncOperation publishes errors and preserves promise rejection", async () => {
  let pending;

  function Save() {
    const operation = State.useAsyncOperation(async () => {
      throw new Error("Save failed");
    });
    return h("button", {
      type: "button",
      onClick: () => { pending = operation.run(); }
    }, operation.status + (operation.error ? ": " + operation.error.message : ""));
  }

  const { root, view } = mount(Save);
  root.children[0].dispatch("click");
  await view.flush();
  assert.equal(root.textContent, "pending");
  await assert.rejects(pending, /Save failed/);
  await view.flush();
  assert.equal(root.textContent, "error: Save failed");
  view.dispose();
});

test("manual cancellation updates the component and settles the run promise", async () => {
  const task = deferred();
  let pending;
  let signal;

  function Download() {
    const operation = State.useAsyncOperation((_, context) => {
      signal = context.signal;
      return task.promise;
    });
    return h("button", {
      type: "button",
      onClick: () => {
        if (operation.status === "pending") operation.cancel("Stopped");
        else pending = operation.run();
      }
    }, operation.status);
  }

  const { root, view } = mount(Download);
  root.children[0].dispatch("click");
  await Promise.resolve();
  await view.flush();
  assert.equal(root.textContent, "pending");
  root.children[0].dispatch("click");
  await assert.rejects(pending, error => error.name === "AbortError");
  await view.flush();
  assert.equal(signal.aborted, true);
  assert.equal(root.textContent, "cancelled");
  view.dispose();
  task.resolve("late result");
});

test("unmount disposes the operation and aborts active component work", async () => {
  const task = deferred();
  let pending;
  let signal;

  function Download() {
    const operation = State.useAsyncOperation((_, context) => {
      signal = context.signal;
      return task.promise;
    });
    return h("button", {
      type: "button",
      onClick: () => { pending = operation.run(); }
    }, operation.status);
  }

  function App({ visible }) {
    return visible ? h(Download, {}) : h("p", {}, "removed");
  }

  const { root, view } = mount(App, { visible: true });
  root.children[0].dispatch("click");
  await Promise.resolve();
  view.update({ visible: false });
  assert.equal(signal.aborted, true);
  await assert.rejects(pending, error => error.name === "AbortError");
  assert.equal(root.textContent, "removed");
  view.dispose();
  task.resolve("late result");
});

test("the latest executor is used without replacing the operation controller", async () => {
  let firstRun;
  let secondRun;

  function Search({ execute }) {
    const operation = State.useAsyncOperation(execute);
    return h("button", {
      type: "button",
      onClick: () => {
        if (execute.name === "firstExecutor") firstRun = operation.run();
        else secondRun = operation.run();
      }
    }, operation.status);
  }

  function firstExecutor() { return Promise.resolve("first"); }
  function secondExecutor() { return Promise.resolve("second"); }

  const { root, view } = mount(Search, { execute: firstExecutor });
  root.children[0].dispatch("click");
  assert.equal(await firstRun, "first");
  await view.flush();
  view.update({ execute: secondExecutor });
  root.children[0].dispatch("click");
  assert.equal(await secondRun, "second");
  await view.flush();
  assert.equal(root.textContent, "success");
  view.dispose();
});

test("hook validates executor and controller options", () => {
  function InvalidExecutor() {
    State.useAsyncOperation(null);
    return h("p", {}, "unreachable");
  }
  assert.throws(() => mount(InvalidExecutor), /executor function/);

  function InvalidOptions() {
    State.useAsyncOperation(async () => null, { timeoutMs: -1 });
    return h("p", {}, "unreachable");
  }
  assert.throws(() => mount(InvalidOptions), /timeout/);
});
