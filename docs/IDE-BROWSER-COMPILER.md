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

This entry point imports no Node.js modules. It compiles a single complete `.vdk` application in the browser and uses the frontend runtime. The preview runner loads the compiler-generated ES module through a Blob URL; the generated app can import the Vundeka runtime and the curated browser bridge. The host's Content Security Policy must permit Blob-backed ES modules (for example, `blob:` in `script-src`).

The browser compiler deliberately does **not** resolve local multi-file Vundeka packages or arbitrary npm/JavaScript/TypeScript imports. Those remain in the Node project compiler, which performs dependency resolution and validation. Do not widen browser imports to arbitrary modules to work around this boundary. For multi-file editor buffers, integrate the IDE with the Node project compiler through a trusted build service or a future explicit virtual-project resolver.

`runInBrowser()` mounts into the current document and is not an isolated iframe sandbox. Use a separately isolated preview origin/iframe when running source from untrusted authors. The compiler's restricted DSL and import allowlist reduce available authority, but they do not replace origin isolation.

## Runnable example

Start the Vundeka dev server from the repository root:

```sh
npm run vundeka -- dev examples/browser-playground/editor.vdk
```

Or serve the repository root with any static HTTP server and open `/examples/browser-playground/index.html`. The playground includes a live `.vdk` editor, compiler diagnostics, generated JavaScript, a preview mount and a permission-configured host bridge.
