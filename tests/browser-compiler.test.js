import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { compileForBrowser, compileProjectForBrowser } from "../packages/compiler/browser.js";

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
  assert.ok(result.code.includes("/packages/browser/index.js"));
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


test("browser project compiler resolves a multi-file virtual Vundeka application", async () => {
  const result = await compileProjectForBrowser("src/main.vdk", {
    files: {
      "src/main.vdk": `import UI from "vundeka/ui"
import { FeatureCard } from "./components/card"
app MultiFileApp {
  page Home {
    FeatureCard("Virtual modules")
  }
}`,
      "src/components/card.vdk": `export component FeatureCard(title) {
  card {
    heading(title, level: 2)
  }
}`
    }
  });
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.modules, ["src/components/card.vdk"]);
  assert.deepEqual(result.moduleGraph, {
    "src/main.vdk": ["src/components/card.vdk"],
    "src/components/card.vdk": []
  });
  assert.match(result.code, /FeatureCard/);
  assert.match(result.code, /Virtual modules/);
});

test("browser project compiler resolves transitive modules and links exported functions", async () => {
  const result = await compileProjectForBrowser("src/main.vdk", {
    files: {
      "src/main.vdk": `import UI from "vundeka/ui"
import { Greeting } from "./components/greeting"
app TransitiveApp {
  page Home {
    Greeting("Ada")
  }
}`,
      "src/components/greeting.vdk": `import { makeGreeting } from "../lib/messages"
export component Greeting(name) {
  text(makeGreeting(name))
}`,
      "src/lib/messages.vdk": `export function makeGreeting(name) {
  return "Hello " + name
}`
    }
  });
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.modules, ["src/lib/messages.vdk", "src/components/greeting.vdk"]);
  assert.deepEqual(result.moduleGraph["src/components/greeting.vdk"], ["src/lib/messages.vdk"]);
  assert.match(result.code, /Hello /);
});

test("browser project compiler reports circular imports and unknown exports", async () => {
  const circular = await compileProjectForBrowser("main.vdk", {
    files: {
      "main.vdk": `import UI from "vundeka/ui"
import { First } from "./first"
app CircularApp { page Home { First() } }`,
      "first.vdk": `import { Second } from "./second"
export component First() { Second() }`,
      "second.vdk": `import { First } from "./first"
export component Second() { First() }`
    }
  });
  assert.equal(circular.success, false);
  assert.equal(circular.code, null);
  assert.ok(circular.diagnostics.some(item => /Circular module dependency/.test(item.message)), JSON.stringify(circular.diagnostics));

  const missingExport = await compileProjectForBrowser("main.vdk", {
    files: {
      "main.vdk": `import UI from "vundeka/ui"
import { Missing } from "./module"
app MissingExport { page Home { text("no") } }`,
      "module.vdk": `export component Present() { text("present") }`
    }
  });
  assert.equal(missingExport.success, false);
  assert.ok(missingExport.diagnostics.some(item => /does not export "Missing"/.test(item.message)));
});

test("browser project compiler keeps third-party imports denied and reports module file locations", async () => {
  const result = await compileProjectForBrowser("src/main.vdk", {
    files: {
      "src/main.vdk": `import UI from "vundeka/ui"
import { Card } from "./components/card"
app DeniedPackage { page Home { Card() } }`,
      "src/components/card.vdk": `import { something } from "unapproved-package"
export component Card() { text("blocked") }`
    }
  });
  assert.equal(result.success, false);
  assert.equal(result.code, null);
  assert.equal(result.diagnostics[0].file, "src/components/card.vdk", JSON.stringify(result.diagnostics));
  assert.ok(result.diagnostics.some(item => /not in the browser compiler allowlist/.test(item.message)));
});

test("browser project compiler enforces virtual project source and dependency limits", async () => {
  const tooManyFiles = await compileProjectForBrowser("main.vdk", {
    files: {
      "main.vdk": `import UI from "vundeka/ui"
app Limited { page Home { text("limited") } }`,
      "unused.vdk": "export component Unused() { text(\"unused\") }"
    },
    resourceLimits: { maxProjectModules: 1 }
  });
  assert.equal(tooManyFiles.success, false);
  assert.ok(tooManyFiles.diagnostics.some(item => /maxProjectModules/.test(item.message)));

  const tooLarge = await compileProjectForBrowser("main.vdk", {
    files: { "main.vdk": `import UI from "vundeka/ui"
app Large { page Home { text("0123456789") } }` },
    resourceLimits: { maxSourceBytes: 8, maxProjectSourceBytes: 16 }
  });
  assert.equal(tooLarge.success, false);
  assert.ok(tooLarge.diagnostics.some(item => /maxSourceBytes/.test(item.message)));

  const tooDeep = await compileProjectForBrowser("main.vdk", {
    files: {
      "main.vdk": `import UI from "vundeka/ui"
import { A } from "./a"
app Deep { page Home { A() } }`,
      "a.vdk": `import { B } from "./b"
export component A() { B() }`,
      "b.vdk": `export component B() { text("deep") }`
    },
    resourceLimits: { maxDependencyDepth: 1 }
  });
  assert.equal(tooDeep.success, false);
  assert.ok(tooDeep.diagnostics.some(item => /maxDependencyDepth/.test(item.message)), JSON.stringify(tooDeep.diagnostics));
});

test("browser project compiler accepts curated browser capabilities inside imported modules", async () => {
  const result = await compileProjectForBrowser("main.vdk", {
    files: {
      "main.vdk": `import UI from "vundeka/ui"
import { CopyButton } from "./editor/copy-button"
app Editor {\n  state done = false\n  state error = ""\n  page Home { CopyButton() }\n}`,
      "editor/copy-button.vdk": `import { copyText } from "@vundeka/browser"
export component CopyButton() {
  button("Copy") {
    onClick { invoke(done, copyText("source"), error) }
  }
}`
    }
  });
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.ok(result.code.includes("/packages/browser/index.js"));
  assert.match(result.code, /copyText as/);
});
