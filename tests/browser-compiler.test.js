import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { compileForBrowser } from "../packages/compiler/browser.js";

const editorSource = `import UI from "vundeka/ui"
import { copyText, setSelectionRange, replaceSelection } from "@vundeka/browser"
app BrowserEditor {
  state source = "const answer = 42"
  state lastKey = ""
  state copied = false
  state error = ""
  page Editor {
    textarea(id: "source-editor", value: source, rows: 18, cols: 80, ariaLabel: "Vundeka source editor", spellcheck: false) {
      onInput { update(source) }
      onKeyDown { captureKey(lastKey) }
      onKeyUp { invoke(copied, copyText(event.currentTarget.value), error) }
      onPaste { preventDefault() }
    }
    button("Copy") {
      onClick { invoke(copied, copyText(source), error) }
    }
  }
}`;

test("browser compiler emits a textarea with editor keyboard and text-selection events", () => {
  const result = compileForBrowser(editorSource);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /UI\.textarea\(/);
  assert.match(result.code, /onInput/);
  assert.match(result.code, /onKeyDown/);
  assert.match(result.code, /onPaste/);
  assert.match(result.code, /event\?\.key/);
  assert.match(result.code, /event\?\.preventDefault/);
});

test("browser compiler links only the curated browser host API", () => {
  const result = compileForBrowser(editorSource);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /import \{ copyText as copyText/);
  assert.match(result.code, /packages\/browser\/index\.js/);
  assert.match(result.code, /setSelectionRange as setSelectionRange/);
});

test("browser compiler rejects arbitrary and local module imports with a diagnostic", () => {
  const result = compileForBrowser(`import { something } from "some-browser-library"
app Unsafe { page Home { text("No arbitrary imports") } }`);
  assert.equal(result.success, false);
  assert.equal(result.code, null);
  assert.ok(result.diagnostics.some(item => item.code === "PAXI3020"));
});

test("browser compiler rejects unapproved @vundeka/browser exports", () => {
  const result = compileForBrowser(`import { evalCode } from "@vundeka/browser"
app Unsafe { page Home { text("No arbitrary execution") } }`);
  assert.equal(result.success, false);
  assert.equal(result.code, null);
  assert.ok(result.diagnostics.some(item => item.code === "PAXI3020"));
});

test("browser compiler validates the preview mount selector", () => {
  const result = compileForBrowser(`import UI from "vundeka/ui"
app Mount { page Home { text("Preview") } }`, { mountSelector: "body *" });
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.length > 0);
});

test("checked-in browser playground .vdk sample compiles with native textarea and browser operations", async () => {
  const sample = await readFile(new URL("../examples/browser-playground/editor.vdk", import.meta.url), "utf8");
  const result = compileForBrowser(sample);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /UI\.textarea\(/);
  assert.match(result.code, /copyText as copyText/);
  assert.match(result.code, /setSelectionRange as setSelectionRange/);
  assert.match(result.code, /replaceSelection as replaceSelection/);
});

test("browser compiler rejects raw DOM events but accepts explicit editor fields", () => {
  const unsafe = compileForBrowser(`import UI from "vundeka/ui"
import { copyText } from "@vundeka/browser"
app Unsafe {
  state copied = false
  state error = ""
  page Home {
    textarea(id: "editor") {
      onKeyUp { invoke(copied, copyText(event), error) }
    }
  }
}`);
  assert.equal(unsafe.success, false);
  assert.ok(unsafe.diagnostics.some(item => item.code === "PAXI2095"));

  const safe = compileForBrowser(`import UI from "vundeka/ui"
import { copyText } from "@vundeka/browser"
app Safe {
  state copied = false
  state error = ""
  page Home {
    textarea(id: "editor") {
      onKeyUp { invoke(copied, copyText(event.currentTarget.value), error) }
    }
  }
}`);
  assert.equal(safe.success, true, JSON.stringify(safe.diagnostics));
});
