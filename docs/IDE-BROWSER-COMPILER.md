# Vundeka browser compiler and IDE bridge

Vundeka now exposes a browser-safe compiler entry point and a permission-controlled browser capability package for IDEs.

## Native multiline editor component

Use `textarea` directly in a `.vdk` page:

```vdk
import UI from "vundeka/ui"

app Editor {
  state source = "function greet() { return \"hello\" }"
  state lastKey = ""

  page Home {
    textarea(
      id: "source-editor",
      value: source,
      rows: 20,
      cols: 80,
      ariaLabel: "Vundeka source editor",
      spellcheck: false
    ) {
      onInput { update(source) }
      onKeyDown { captureKey(lastKey) }
    }
    text(lastKey)
  }
}
```

The component accepts `id`, `value`, `rows`, `cols`, `placeholder`, `name`, `disabled`, `required`, `ariaLabel`, `wrap`, `spellcheck`, `maxLength`, `autocomplete`, `autoCapitalize` and `readOnly`. Its `value` can be a string literal or a declared string state. Input and change events can update that state.

Textarea and input controls support `onKeyDown`, `onKeyUp`, `onFocus`, `onBlur`, `onSelect`, `onCopy` and `onPaste`, in addition to `onInput` and `onChange`. The `captureKey(state)` action copies the current key into a declared string state. `preventDefault()` and `stopPropagation()` are explicit actions for keyboard, copy, paste and selection handlers.

## Approved host-side browser capabilities

Import only the operations your application needs:

```vdk
import { copyText, setSelectionRange, replaceSelection } from "@vundeka/browser"
```

The available named functions are:

| Function | Purpose |
| --- | --- |
| `copyText(text)` | Write text to the browser clipboard |
| `readText()` | Read text from the clipboard |
| `focusElement(id)` | Focus an input or textarea within the host root |
| `setSelectionRange(id, start, end, direction?)` | Set the editor caret or selected range |
| `replaceSelection(id, text)` | Replace the selected text and dispatch a bubbling input event |
| `delay(milliseconds)` | Await a host timer, limited to 30 seconds |

A trusted host installs the bridge. Permissions are opt-in and scoped to a DOM root:

```js
import { installBrowserHostBridge } from "@vundeka/browser";

const disposeBridge = installBrowserHostBridge({
  root: document.querySelector("#ide-preview"),
  capabilities: [
    "clipboard.write",
    "dom.focus",
    "dom.selection",
    "dom.edit"
  ]
});

// Call disposeBridge() when the IDE or preview is unmounted.
```

Supported capability names are `clipboard.read`, `clipboard.write`, `dom.focus`, `dom.selection`, `dom.edit` and `timers.delay`. An omitted capability is denied. The bridge validates editor IDs, restricts DOM operations to input/textarea elements below the host root, rejects unknown capabilities, and does not expose `eval`, arbitrary DOM access, arbitrary JavaScript callbacks or general timer APIs.

For a keyboard shortcut or editor event, Vundeka's `invoke` action can use approved event properties such as `event.key`, `event.ctrlKey` and `event.currentTarget.value`:

```vdk
button("Copy current text") {
  onClick { invoke(copied, copyText(source), error) }
}
```

The event object itself cannot be passed as a whole. Use only the explicit properties that the compiler recognizes.

## Browser compiler

Import the browser-safe entry point:

```js
import { compileForBrowser, runInBrowser } from "@vundeka/compiler/browser";

// Compile source and inspect diagnostics or generated code.
const result = compileForBrowser(source, {
  fileName: "Editor.vdk",
  mountSelector: "#preview-root"
});

if (result.success) {
  console.log(result.code);
}

// Compile and mount into a host-selected preview element.
const preview = await runInBrowser(source, {
  mountSelector: "#preview-root"
});

// Dispose event listeners and renderer state when leaving the preview.
preview.dispose();
```

This entry point imports no Node.js modules. `compileForBrowser()` compiles a single complete `.vdk` application in the browser and uses the frontend runtime. The preview runner loads the compiler-generated ES module through a Blob URL; the generated app can import the Vundeka runtime and the curated browser bridge. The host's Content Security Policy must permit Blob-backed ES modules (for example, `blob:` in `script-src`).

### Multi-file virtual projects

For browser IDEs that hold several unsaved files, use the asynchronous virtual project API. It accepts a `Map` or object of project-relative paths to source text, resolves relative `.vdk`/`.paxi` imports, and reports module graph and project diagnostics:

```js
import { compileProjectForBrowser } from "@vundeka/compiler/browser";

const project = await compileProjectForBrowser("src/main.vdk", {
  files: {
    "src/main.vdk": mainEditorValue,
    "src/components/card.vdk": cardEditorValue,
    "src/lib/format.vdk": formatterEditorValue
  },
  resourceLimits: {
    maxSourceBytes: 1_048_576,
    maxProjectSourceBytes: 10_485_760,
    maxProjectModules: 256,
    maxDependencyDepth: 64
  },
  maxProjectDiagnostics: 500
});

if (!project.success) {
  renderDiagnostics(project.diagnostics);
} else {
  console.log(project.modules, project.moduleGraph);
  console.log(project.code);
}
```

The `source` option can override the entry file in `files` with the current unsaved editor buffer. File paths must remain within the virtual project root. Resource limits apply to all supplied files, including files not reachable from the entry point. The resolver detects missing files, circular imports, missing exports and conflicting aliases; imported declarations are linked into the same compiler program before semantic analysis and code generation. Diagnostics retain the source file path and line/column information.

The browser project resolver's current import policy is intentionally narrow: relative Vundeka source files, built-in Vundeka UI/HTTP modules, and named exports from `@vundeka/browser` are allowed. Default imports from local Vundeka source files, bare npm specifiers, and arbitrary JavaScript/TypeScript imports are rejected. The browser compiler does not yet fetch packages from a registry. A subsequent package-resolution milestone must add an IDE-host-controlled package allowlist, exact version pins, lockfile validation and content-integrity verification before any third-party package source can be loaded. Do not widen browser imports to arbitrary modules to work around this boundary.

`runInBrowser()` remains a trusted-development convenience and mounts into the current document. For untrusted or community-authored code, use the isolated preview host:

```js
import { compileForBrowser } from "@vundeka/compiler/browser";
import { createIsolatedPreviewFrame } from "@vundeka/browser";

const compiled = compileForBrowser(source, { fileName: "Editor.vdk" });
if (!compiled.success) throw new Error("Fix compiler diagnostics first");

const preview = createIsolatedPreviewFrame({
  // Deploy isolated-preview.html + isolated-preview.js on a dedicated origin.
  previewUrl: "https://preview.example.net/isolated-preview.html",
  container: document.querySelector("#preview-panel")
});
await preview.ready;
await preview.run(compiled);
 
// Dispose when the editor tab closes.
preview.dispose();
```

The helper uses `sandbox="allow-scripts"` without `allow-same-origin`, an opaque origin, no referrer, an explicit restrictive CSP, and a transferred `MessagePort`. It rejects same-origin preview URLs and bounds source size and startup time. No clipboard, parent DOM, or host bridge is granted to the preview. The preview origin must be separate at the origin level (different scheme/host/port). Configure a **response-header** Content Security Policy on the preview origin (the static HTML intentionally does not guess the trusted runtime origin), for example: `default-src 'none'; script-src 'self' blob: https://ide.example.com; style-src 'self' 'unsafe-inline'; img-src data: blob:; font-src 'self' data:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'`. Replace `https://ide.example.com` with the exact origin serving the compiler-generated Vundeka runtime modules. That runtime origin must also enable CORS for the preview origin. Do not use a wildcard script source or wildcard CORS in production. Prefer a dedicated registrable domain, not a sibling path on the IDE origin. This isolates browser authority; it is not an OS process boundary, so enforce server-side resource limits and avoid granting network access to sensitive internal services.

The browser compiler still compiles one app source file at a time. Multi-file virtual project resolution and an explicit npm package allowlist are the next compiler milestone; do not work around the current boundary by enabling arbitrary JavaScript/TypeScript imports.

## Runnable example

Start the Vundeka dev server from the repository root:

```sh
npm run vundeka -- dev examples/browser-playground/editor.vdk
```

Or serve the repository root with any static HTTP server and open `/examples/browser-playground/index.html`. The playground includes a live `.vdk` editor, compiler diagnostics, generated JavaScript, a preview mount and a permission-configured host bridge.
