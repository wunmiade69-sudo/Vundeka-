import test from "node:test";
import assert from "node:assert/strict";
import { createCompilerRuntime } from "../src/compiler.js";
import { isVNode, Fragment } from "../src/vdom.js";

test("compiler facade creates native Vundeka virtual nodes", () => {
  const { UI, h } = createCompilerRuntime();
  const tree = UI.container(
    UI.heading("Dashboard", 1),
    UI.button("Continue", () => {}, { id: "continue" }),
    UI.input({ id: "email", type: "email", value: "demo@example.test" }),
    h("p", {}, "Compiled by Vundeka")
  );
  assert.equal(isVNode(tree), true);
  assert.equal(tree.type, "div");
  assert.equal(tree.children.length, 4);
  assert.equal(tree.children[0].type, "h1");
  assert.equal(tree.children[1].props.id, "continue");
  assert.equal(typeof tree.children[1].props.onClick, "function");
});

test("fragment helper preserves component composition", () => {
  const { UI, h } = createCompilerRuntime();
  const group = h(({ children = [] } = {}) =>
    UI.fragment(UI.heading("Group"), ...children), {}, h("strong", {}, "Child"));
  assert.equal(isVNode(group), true);
  assert.equal(typeof group.type, "function");
});

test("keyed each emits stable fragment keys and rejects duplicates", () => {
  const { UI } = createCompilerRuntime();
  const items = [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }];
  const result = UI.each(items, item => UI.text(item.label), item => item.id);
  assert.equal(result.length, 2);
  assert.equal(result[0].type, Fragment);
  assert.equal(result[0].key, "a");
  assert.equal(result[1].key, "b");
  assert.throws(
    () => UI.each([{ id: "x" }, { id: "x" }], item => UI.text(item.id), item => item.id),
    /Duplicate key/
  );
  assert.deepEqual(UI.each(null, () => null), []);
});

test("conditional helper evaluates only the selected branch", () => {
  const { UI } = createCompilerRuntime();
  let falseBranchCalls = 0;
  const result = UI.when(true, () => UI.text("Visible"), () => {
    falseBranchCalls += 1;
    return UI.text("Hidden");
  });
  assert.equal(result.children[0].value, "Visible");
  assert.equal(falseBranchCalls, 0);
});

test("compiler runtime blocks executable URL schemes", () => {
  const { UI } = createCompilerRuntime();
  assert.throws(() => UI.link("Open", "javascript:alert(1)"), /blocked URL scheme/);
  assert.throws(() => UI.image("data:text/html;base64,SGVsbG8="), /blocked URL scheme/);
  assert.equal(UI.link("Home", "/catalog").props.href, "#/catalog");
  assert.equal(UI.image("https://example.test/photo.png", "Photo").props.src,
    "https://example.test/photo.png");
});
