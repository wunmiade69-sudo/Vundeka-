import test from "node:test";
import assert from "node:assert/strict";
import { createDOMRenderer } from "../src/dom.js";

function createFakeDocument() {
  const documentRef = { activeElement: null };
  function createNode(nodeType = 1) {
    return {
      nodeType, ownerDocument: documentRef, parentNode: null, children: [],
      id: "", textContent: "",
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
  documentRef.createElement = () => createNode(1);
  documentRef.createTextNode = () => createNode(3);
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
  assert.notEqual(replacement, input);
  assert.equal(documentRef.activeElement, replacement);
  assert.equal(replacement.selectionStart, 2);
  assert.equal(replacement.selectionEnd, 4);
  assert.equal(replacement.selectionDirection, "forward");
  handle.dispose();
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
  assert.throws(() => renderer.mount({ root, component: () => "not an element" }), /one DOM Element/);
  assert.throws(() => renderer.mount({ root: {}, component: () => createNode() }), /mount root/);
  assert.throws(() => createDOMRenderer({ document: null }), /document is required/);
});
