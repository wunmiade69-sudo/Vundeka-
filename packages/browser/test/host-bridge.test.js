import test from "node:test";
import assert from "node:assert/strict";
import {
  createBrowserHostBridge,
  installBrowserHostBridge,
  copyText,
  readText,
  browserCapabilities
} from "../index.js";

function mockEditor() {
  const editor = {
    id: "source-editor",
    tagName: "TEXTAREA",
    disabled: false,
    value: "alpha beta",
    selectionStart: 6,
    selectionEnd: 10,
    selectionDirection: "forward",
    focused: false,
    events: [],
    ownerDocument: { defaultView: { Event: class { constructor(type, init) { this.type = type; this.bubbles = init?.bubbles === true; } } } },
    setSelectionRange(start, end, direction = "none") {
      this.selectionStart = Math.min(start, this.value.length);
      this.selectionEnd = Math.min(end, this.value.length);
      this.selectionDirection = direction;
    },
    setRangeText(text, start, end, mode) {
      this.value = this.value.slice(0, start) + text + this.value.slice(end);
      const caret = start + text.length;
      this.selectionStart = this.selectionEnd = mode === "end" ? caret : start;
    },
    focus() { this.focused = true; },
    dispatchEvent(event) { this.events.push(event); return true; }
  };
  const root = {
    id: "editor-root",
    querySelectorAll(selector) { assert.equal(selector, "[id]"); return [editor]; },
    contains(value) { return value === editor || value === this; }
  };
  return { root, editor };
}

test("host bridge grants no browser capabilities by default", async () => {
  const { root } = mockEditor();
  const bridge = createBrowserHostBridge({ root });
  await assert.rejects(bridge.copyText("code"), /clipboard\.write.*not been granted/);
  await assert.rejects(bridge.readText(), /clipboard\.read.*not been granted/);
  assert.throws(() => bridge.focusElement("source-editor"), /dom\.focus.*not been granted/);
  bridge.dispose();
});

test("host bridge limits clipboard access to explicit grants", async () => {
  let written = "";
  const clipboard = {
    async writeText(value) { written = value; },
    async readText() { return "from clipboard"; }
  };
  const bridge = createBrowserHostBridge({
    ...mockEditor(),
    capabilities: ["clipboard.read", "clipboard.write"],
    clipboard
  });
  assert.equal(await bridge.copyText("selected code"), true);
  assert.equal(written, "selected code");
  assert.equal(await bridge.readText(), "from clipboard");
  bridge.dispose();
});

test("host bridge scopes focus and caret selection to an editor inside its root", () => {
  const { root, editor } = mockEditor();
  const bridge = createBrowserHostBridge({
    root,
    capabilities: ["dom.focus", "dom.selection"]
  });
  assert.equal(bridge.focusElement("source-editor"), true);
  assert.equal(editor.focused, true);
  assert.deepEqual(bridge.setSelectionRange("source-editor", 0, 5, "forward"), {
    start: 0, end: 5, direction: "forward"
  });
  assert.throws(() => bridge.setSelectionRange("missing", 0, 1), /not found inside/);
  assert.throws(() => bridge.setSelectionRange("source-editor", 5, 2), /ordered integers/);
  bridge.dispose();
});

test("host bridge replaces selected text and dispatches a bubbling input event", () => {
  const { root, editor } = mockEditor();
  const bridge = createBrowserHostBridge({ root, capabilities: ["dom.edit"] });
  assert.equal(bridge.replaceSelection("source-editor", "Vundeka"), "alpha Vundeka");
  assert.equal(editor.selectionStart, 13);
  assert.equal(editor.events.length, 1);
  assert.equal(editor.events[0].type, "input");
  assert.equal(editor.events[0].bubbles, true);
  bridge.dispose();
});

test("host bridge enforces capability names, identifier and delay bounds", async () => {
  const { root } = mockEditor();
  assert.throws(() => createBrowserHostBridge({ root, capabilities: ["dom.raw"] }), /Unknown Vundeka browser capability/);
  const bridge = createBrowserHostBridge({ root, capabilities: ["dom.focus", "timers.delay"], setTimeout: callback => callback() });
  assert.throws(() => bridge.focusElement("source-editor;body"), /valid identifier/);
  assert.equal(await bridge.delay(5), true);
  assert.throws(() => bridge.delay(30_001), /between 0 and 30000/);
  bridge.dispose();
});

test("installed bridge exposes curated Vundeka imports and disposes cleanly", async () => {
  const { root } = mockEditor();
  const restore = installBrowserHostBridge({
    root,
    capabilities: ["clipboard.write"],
    clipboard: { async writeText() {} }
  });
  try {
    assert.equal(await copyText("hello"), true);
    assert.ok(browserCapabilities.includes("dom.edit"));
    assert.equal(typeof readText, "function");
  } finally {
    restore();
  }
  await assert.rejects(async () => copyText("after dispose"), /No Vundeka browser host bridge is installed/);
});
