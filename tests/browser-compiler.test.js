import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { compileForBrowser, compileProjectForBrowser } from "../packages/compiler/browser.js";
import { createBrowserPackageInputs } from "../infrastructure/registry/package-source-client.mjs";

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
  assert.ok(result.diagnostics.some(item => /not declared as a dependency of this project/.test(item.message)));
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


function createTestSourcePackage(name, version, source, dependencies = {}, exports = { ".": "./src/index.vdk" }) {
  const files = {
    "package.json": JSON.stringify({
      name,
      version,
      dependencies,
      vundeka: { format: 1, type: "source", exports }
    }),
    "src/index.vdk": source
  };
  const hash = createHash("sha256");
  for (const [path, content] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    const bytes = Buffer.from(content, "utf8");
    hash.update(path).update("\0");
    hash.update(String(bytes.length)).update("\0");
    hash.update(bytes);
    hash.update("\0");
  }
  return { name, version, files, integrity: "sha256-" + hash.digest("hex") };
}

function createBrowserPackageOptions(packages, directDependencies) {
  const records = Object.fromEntries(Object.entries(packages).map(([name, item]) => [name, {
    version: item.version,
    resolved: "file:packages-local/" + name,
    integrity: item.integrity,
    dependencies: item.dependencies
  }]));
  return {
    dependencyLock: {
      lockfileVersion: 1,
      project: { name: "browser-ide-demo", version: "1.0.0" },
      dependencies: directDependencies,
      packages: records
    },
    packagePolicy: Object.fromEntries(Object.entries(packages).map(([name, item]) => [name, {
      version: item.version,
      integrity: item.integrity
    }])),
    packageSources: Object.fromEntries(Object.entries(packages).map(([name, item]) => [name, item.files]))
  };
}

test("browser project compiler verifies and compiles exact host-approved source package snapshots", async () => {
  const tokens = createTestSourcePackage(
    "@acme/tokens",
    "1.0.0",
    'export component BrandBadge() { text("verified brand") }'
  );
  const uiKit = createTestSourcePackage(
    "@acme/ui-kit",
    "1.2.0",
    `import { BrandBadge } from "@acme/tokens"
export component ProductCard(title) {
  card {
    heading(title, level: 2)
    BrandBadge()
  }
}`,
    { "@acme/tokens": "file:../tokens" }
  );
  const packageOptions = createBrowserPackageOptions({
    "@acme/ui-kit": { ...uiKit, dependencies: { "@acme/tokens": "file:../tokens" } },
    "@acme/tokens": { ...tokens, dependencies: {} }
  }, { "@acme/ui-kit": "file:packages-local/@acme/ui-kit" });

  const result = await compileProjectForBrowser("src/main.vdk", {
    ...packageOptions,
    files: {
      "src/main.vdk": `import UI from "vundeka/ui"
import { ProductCard } from "@acme/ui-kit"
app VerifiedPackages {
  page Home {
    ProductCard("Approved package")
  }
}`
    }
  });

  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.modules, [
    "@acme/tokens/src/index.vdk",
    "@acme/ui-kit/src/index.vdk"
  ]);
  assert.deepEqual(result.moduleGraph["@acme/ui-kit/src/index.vdk"], [
    "@acme/tokens/src/index.vdk"
  ]);
  assert.equal(result.packages["@acme/ui-kit"].version, "1.2.0");
  assert.equal(result.packages["@acme/tokens"].version, "1.0.0");
  assert.match(result.code, /Approved package/);
});

test("browser project compiler rejects package bytes that differ from the locked SHA-256 integrity", async () => {
  const pkg = createTestSourcePackage("@acme/ui-kit", "1.2.0", 'export component Card() { text("locked") }');
  const options = createBrowserPackageOptions({
    "@acme/ui-kit": { ...pkg, dependencies: {} }
  }, { "@acme/ui-kit": "file:packages-local/@acme/ui-kit" });
  options.packageSources["@acme/ui-kit"]["src/index.vdk"] = 'export component Card() { text("tampered") }';

  await assert.rejects(
    compileProjectForBrowser("main.vdk", {
      ...options,
      files: {
        "main.vdk": `import UI from "vundeka/ui"
import { Card } from "@acme/ui-kit"
app IntegrityFailure { page Home { Card() } }`
      }
    }),
    /SHA-256 integrity mismatch/
  );
});

test("browser project compiler requires host approval for the exact lockfile package version and integrity", async () => {
  const pkg = createTestSourcePackage("@acme/ui-kit", "1.2.0", 'export component Card() { text("approved") }');
  const options = createBrowserPackageOptions({
    "@acme/ui-kit": { ...pkg, dependencies: {} }
  }, { "@acme/ui-kit": "file:packages-local/@acme/ui-kit" });
  options.packagePolicy["@acme/ui-kit"].version = "1.1.0";

  await assert.rejects(
    compileProjectForBrowser("main.vdk", {
      ...options,
      files: { "main.vdk": `import UI from "vundeka/ui"
app ApprovalFailure { page Home { text("not approved") } }` }
    }),
    /not approved at the exact locked version and SHA-256 integrity/
  );
});

test("browser project compiler denies packages outside the root dependency lock and package dependency declarations", async () => {
  const pkg = createTestSourcePackage("@acme/ui-kit", "1.2.0", 'export component Card() { text("approved") }');
  const packageOptions = createBrowserPackageOptions({
    "@acme/ui-kit": { ...pkg, dependencies: {} }
  }, { "@acme/ui-kit": "file:packages-local/@acme/ui-kit" });
  const undeclaredRoot = await compileProjectForBrowser("main.vdk", {
    ...packageOptions,
    files: {
      "main.vdk": `import UI from "vundeka/ui"
import { Missing } from "@acme/unknown"
app DeniedRootPackage { page Home { text("blocked") } }`
    }
  });
  assert.equal(undeclaredRoot.success, false);
  assert.ok(undeclaredRoot.diagnostics.some(item => /not declared as a dependency of this project/.test(item.message)));

  const tokens = createTestSourcePackage("@acme/tokens", "1.0.0", 'export component BrandBadge() { text("badge") }');
  const kitWithUndeclaredImport = createTestSourcePackage(
    "@acme/ui-kit",
    "1.2.0",
    `import { BrandBadge } from "@acme/tokens"
export component Card() { BrandBadge() }`
  );
  const badGraph = createBrowserPackageOptions({
    "@acme/ui-kit": { ...kitWithUndeclaredImport, dependencies: {} },
    "@acme/tokens": { ...tokens, dependencies: {} }
  }, { "@acme/ui-kit": "file:packages-local/@acme/ui-kit" });
  await assert.rejects(compileProjectForBrowser("main.vdk", {
    ...badGraph,
    files: {
      "main.vdk": `import UI from "vundeka/ui"
import { Card } from "@acme/ui-kit"
app DeniedTransitivePackage { page Home { Card() } }`
    }
  }), error => error.message.includes("unreachable packages: @acme/tokens"));
});

test("browser project compiler rejects JavaScript package entrypoints even when the host attempts to approve them", async () => {
  const files = {
    "package.json": JSON.stringify({
      name: "@acme/javascript-only",
      version: "1.0.0",
      vundeka: { format: 1, type: "source", exports: { ".": "./src/index.js" } }
    }),
    "src/index.js": "export const value = 1;"
  };
  const hash = createHash("sha256");
  for (const [path, content] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    const bytes = Buffer.from(content, "utf8");
    hash.update(path).update("\0").update(String(bytes.length)).update("\0").update(bytes).update("\0");
  }
  const integrity = "sha256-" + hash.digest("hex");
  await assert.rejects(
    compileProjectForBrowser("main.vdk", {
      files: { "main.vdk": `import UI from "vundeka/ui"
app JavaScriptDenied { page Home { text("blocked") } }` },
      dependencyLock: {
        lockfileVersion: 1,
        project: { name: "browser-ide-demo", version: "1.0.0" },
        dependencies: { "@acme/javascript-only": "file:packages/javascript-only" },
        packages: {
          "@acme/javascript-only": {
            version: "1.0.0",
            resolved: "file:packages/javascript-only",
            integrity,
            dependencies: {}
          }
        }
      },
      packagePolicy: { "@acme/javascript-only": { version: "1.0.0", integrity } },
      packageSources: { "@acme/javascript-only": files }
    }),
    /must target a package-relative .vdk or .paxi file/
  );
});


test("registry-generated browser package lock compiles only verified Vundeka source snapshots", async () => {
  const packageFixture = createTestSourcePackage(
    "@acme/ui-kit",
    "1.2.0",
    'export component RegistryCard(title) { card { heading(title, level: 2) } }'
  );
  const registryPackage = {
    name: packageFixture.name,
    version: packageFixture.version,
    files: new Map(Object.entries(packageFixture.files)),
    dependencies: {},
    artifact: { sha256: "a".repeat(64) },
    sourceIntegrity: packageFixture.integrity
  };
  const browserInputs = createBrowserPackageInputs({
    project: { name: "registry-consumer", version: "1.0.0" },
    directDependencies: ["@acme/ui-kit"],
    packages: [registryPackage]
  });
  const compiled = await compileProjectForBrowser("src/main.vdk", {
    ...browserInputs,
    files: {
      "src/main.vdk": `import UI from "vundeka/ui"
import { RegistryCard } from "@acme/ui-kit"
app RegistryConsumer {
  page Home {
    RegistryCard("verified registry package")
  }
}`
    }
  });
  assert.equal(compiled.success, true, JSON.stringify(compiled.diagnostics));
  assert.equal(compiled.packages["@acme/ui-kit"].version, "1.2.0");
  assert.equal(compiled.packages["@acme/ui-kit"].integrity, packageFixture.integrity);
  assert.ok(compiled.modules.includes("@acme/ui-kit/src/index.vdk"));
  assert.match(compiled.code, /verified registry package/);
});
