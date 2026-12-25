import test from "node:test";
import assert from "node:assert/strict";
import { createCompilerRuntime } from "../src/compiler.js";

test("compiler runtime exposes native multiline textarea virtual nodes", () => {
  const { UI } = createCompilerRuntime();
  const textarea = UI.textarea({
    id: "source-editor",
    value: "let answer = 42",
    rows: 18,
    cols: 80,
    "aria-label": "Vundeka source editor",
    spellcheck: false
  });
  assert.equal(textarea.type, "textarea");
  assert.equal(textarea.props.id, "source-editor");
  assert.equal(textarea.props.value, "let answer = 42");
  assert.equal(textarea.props.rows, 18);
  assert.equal(textarea.props.cols, 80);
  assert.equal(textarea.props.spellcheck, false);
});

test("compiler runtime applies a useful multiline default while allowing overrides", () => {
  const { UI } = createCompilerRuntime();
  assert.equal(UI.textarea().props.rows, 8);
  assert.equal(UI.textarea({ rows: 24 }).props.rows, 24);
});
