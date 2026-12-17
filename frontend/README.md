# Vundeka Frontend Runtime — 0.10.1-alpha.7

This directory is the source-first frontend runtime track. It remains separate from the historical compressed compiler source chain and the registry infrastructure package.

## Runtime and routing

The package provides browser History API routing, deployment base paths, nested/dynamic/optional/catch-all route matching, named routes, query and hash handling, redirects, asynchronous guards, cancellation of superseded navigation, route subscriptions and nested route layout descriptors.

## Install and test

Requires Node.js 20 or newer.

    cd frontend
    npm install
    npm run check
    npm test
    npx playwright install chromium
    npm run test:browser

The default unit suite has no browser requirement. The browser suite uses Playwright and a real Chromium instance.

## Reactive component adapter

Vundeka does not force one component renderer on every application. The reactive bridge defines an explicit adapter contract. The adapter mounts a component once and returns an update/dispose handle; Vundeka connects selected state values to that handle.

    import { mountReactiveComponent } from "@vundeka/frontend";

    const view = await mountReactiveComponent({
      renderer: {
        mount({ component, root, props }) {
          const instance = mountWithYourRenderer(component, root, props);
          return {
            update(nextProps) {
              instance.update(nextProps);
            },
            dispose() {
              instance.dispose();
            }
          };
        }
      },
      component: Counter,
      root: document.querySelector("#counter"),
      state: routeState,
      props: { label: "Items" },
      bindings: {
        count: {
          store: "cart",
          select: state => state.items.length
        }
      }
    });

    // The adapter receives new props when the selected state changes.
    await view.setProps({ label: "Basket items" });
    await view.dispose();

A compatible renderer adapter must provide `mount({ component, root, props, state })` and return `{ update(nextProps), dispose() }`. Updates may be asynchronous; Vundeka serializes overlapping updates and applies the latest queued props. `setProps()` merges ordinary props, while state-bound props remain authoritative. Selector subscriptions are installed before asynchronous mounting and are released on disposal or mount failure.

This adapter is separate from the source-first runtime's built-in `createDOMRenderer()`, which provides virtual-node reconciliation and keyed updates. It does not retrofit a diffing engine into the historical `packages/ui` renderer.

## Typed component-to-state bindings — 0.10.1-alpha.1

Use `createTypedBinding()` for a component prop that must always match a declared value type. A binding selects a value from a named application store, validates the initial value and every subsequent store update, and optionally exposes a paired change callback that writes a validated value back through the state scope.

~~~js
import {
  createStateScope, createTypedBinding, mountReactiveComponent
} from "@vundeka/frontend";

const profileStore = createStore({ name: "Ada", age: 36 });
const state = createStateScope();
state.register("profile", profileStore);

const view = await mountReactiveComponent({
  renderer: yourRendererAdapter,
  component: ProfileEditor,
  root: document.querySelector("#profile"),
  state,
  bindings: {
    name: createTypedBinding({
      store: "profile",
      select: profile => profile.name,
      type: "string",
      update: (profile, name) => ({ ...profile, name })
    }),
    age: createTypedBinding({
      store: "profile",
      select: profile => profile.age,
      type: "integer",
      validate: age => age >= 0 && age <= 130 || "Age must be between 0 and 130.",
      update: (profile, age) => ({ ...profile, age })
    })
  }
});

// ProfileEditor receives name, age, onNameChange and onAgeChange props.
~~~

Supported types are `string`, finite `number`, safe `integer`, `boolean`, plain `object` and `array`. Set `nullable: true` to permit `null`. Numeric bindings convert native input strings to numbers; boolean bindings read checkbox state. A custom `parse(rawValue, context)` can define another input conversion, and `validate(value, context)` may return `true`/undefined or an error message.

For a writable binding, `update(currentStoreState, nextValue, context)` must return the next complete store state. The runtime injects `on<Name>Change` by default; `changeProp` can override that name. Read-only bindings omit the callback. State-scope `update(storeName, updater)` is synchronous by design; asynchronous workflows are handled by the dedicated async-runtime increment.

Invalid initial values fail mounting and clean up subscriptions. Invalid later values from external store writes are reported through `onError` and are not passed to the component. Invalid component input throws to the event handler and does not write to the store. See [the typed binding reference](../docs/STATE-BINDINGS-0.10.1-alpha.1.md) and the executable browser example in `frontend/examples/typed-state-binding/`.


## Route-aware links

`createRouterLink()` creates a native accessible `<a>` element and connects it to the router.

    import { createRouterLink } from "@vundeka/frontend";

    const link = createRouterLink({
      router,
      to: { name: "profile", params: { userId: "42" } },
      document,
      children: "Profile",
      className: "navigation-link",
      activeClass: "is-active"
    });

    document.querySelector("nav").append(link.element);

    // Dispose the link when its containing view is removed.
    link.dispose();

Links use the router's resolved URL, intercept ordinary same-tab clicks, preserve modified clicks and non-`_self` targets, and track active/ARIA-current state across navigation and browser history. Text children are inserted as text, not HTML. The returned controller owns the route subscription and event listener and must be disposed with the containing view.

## Application state integration

Vundeka 0.9.2 introduced application and route-view state scopes, dependency providers, store subscriptions, derived selectors and explicit versioned persistence. The reactive adapter accepts a route-view state scope so its subscriptions are automatically released when the application disposes that view.

Persistence remains opt-in and requires an injected storage adapter plus a field-selection function. Do not persist access tokens, private keys, wallet secrets or other credentials.

## Browser verification

The Playwright Chromium suite runs a real browser against the frontend source. It exercises a real click on a router link, history back navigation, active link and `aria-current` updates, state-driven DOM updates through an adapter, and subscription cleanup after app unmount.

## Current scope and limits

The renderer adapter provides lifecycle-safe prop updates, but it does not implement virtual DOM diffing, automatic component dependency tracking or a new built-in DOM renderer. Adapter authors remain responsible for efficient component updates. The native router link helper is a DOM primitive; it is not a visual design-system component. Server rendering, hydration, code splitting, hot-module replacement, visual regression and cross-browser coverage remain separate milestones.


## DOM renderer and UI kit

The source-first frontend runtime includes a small DOM renderer and an accessible starter UI kit. Import from the package root or the \`./dom\` and \`./ui\` subpaths.

    import {
      createDOMRenderer, createFrontendApp, createRouter,
      mountReactiveComponent, Card, Stack, Heading, TextField, Button
    } from "@vundeka/frontend";

    const router = createRouter({ routes, window });
    const renderer = createDOMRenderer({ document });

    function Dashboard({ email }) {
      return Card({
        document,
        children: Stack({
          document,
          gap: "1rem",
          children: [
            Heading({ document, level: 1, children: "Account" }),
            TextField({
              document,
              id: "account-email",
              label: "Email address",
              value: email
            }),
            Button({ document, children: "Continue", variant: "primary" })
          ]
        })
      });
    }

    const app = createFrontendApp({
      router,
      root: document.querySelector("#app"),
      async render({ root, state }) {
        const view = await mountReactiveComponent({
          renderer,
          component: Dashboard,
          root,
          state,
          bindings: {
            email: { store: "profile", select: profile => profile.email }
          }
        });
        return () => view.dispose();
      }
    });

    app.registerStore("profile", profileStore);
    app.onMount(() => {
      const stop = subscribeToExternalService();
      return () => stop();
    });
    await app.mount();

\`createDOMRenderer\` accepts a component function returning a Vundeka virtual node or a legacy DOM Element. Virtual nodes are reconciled recursively by type and stable sibling key; keyed nodes move rather than being recreated. The renderer now owns component instances and the public hook runtime described in [the 0.9.6 component runtime reference](../docs/FRONTEND-RUNTIME-0.9.6.md). Component state survives keyed reordering, effects run after successful commits, and effect cleanup runs on dependency changes and unmount. This remains a synchronous client-side renderer; SSR and hydration are not included.

### Starter components

The UI module exports \`Button\`, \`Card\`, \`Stack\`, \`Inline\`, \`Grid\`, \`Container\`, \`Heading\`, \`Text\`, \`Badge\`, \`Alert\`, \`TextField\`, \`SelectField\`, \`Divider\`, \`Avatar\`, \`Skeleton\`, \`EmptyState\`, \`Stat\`, and \`Table\`, plus the frozen \`VundekaUI\` namespace.

Load \`@vundeka/frontend/ui.css\` once in a CSS-aware bundler, or link the stylesheet from your application. Virtual nodes may compose native tags, function components and `Fragment`. Sibling keys must be unique and stable. The reconciler validates keys before applying a render, patches text/attributes/properties, synchronizes events created through the UI library, and moves keyed nodes in place. The components use semantic elements, text-node children, bounded data attributes, labelled form controls and explicit ARIA relationships. Form controls require stable IDs so focus and selection can survive reactive root replacement.

### Application mount lifecycle

Register an \`app.onMount(callback)\` hook before mounting (including from a plugin). The callback runs after the initial route has rendered. It may return a synchronous or asynchronous cleanup function; the runtime executes cleanups in reverse registration order on unmount or failed mounting. Hook registrations remain active if the app is mounted again.


### Virtual nodes and keyed rendering

    import { createDOMRenderer, h, Fragment } from "@vundeka/frontend";

    function TodoList({ items, onToggle }) {
      return h("ul", { className: "todo-list" },
        items.map(item => h("li", { key: item.id, className: item.done ? "done" : "" },
          h("button", {
            type: "button",
            onClick: () => onToggle(item.id)
          }, item.label)
        ))
      );
    }

    const renderer = createDOMRenderer({ document });
    const view = await mountReactiveComponent({
      renderer,
      component: TodoList,
      root: document.querySelector("#todos"),
      state,
      bindings: {
        items: { store: "todos", select: value => value.items }
      }
    });

Use stable keys for dynamic siblings. A key is scoped to its immediate sibling list; duplicates in a list are rejected before the current mounted tree is mutated. Unkeyed children are matched in order by compatible node type. Function components receive rendered DOM children and may return either a Vundeka virtual node or a DOM Element. Strings become text nodes; raw HTML injection is not supported. The \`Fragment\` helper groups multiple children without requiring application code to manage the fragment host.


## Forms runtime

\`createForm()\` provides nested values, field registration, touched/dirty state, synchronous and asynchronous validation, cancellation through AbortSignal, server errors, submission lifecycle, reset and subscriptions.

    import { createForm } from "@vundeka/frontend";

    const form = createForm({
      initialValues: { profile: { email: "" }, accepted: false },
      validate(values) {
        return values.profile.email.includes("@")
          ? {}
          : { profile: { email: "Enter a valid email address" } };
      },
      async onSubmit(values, { signal }) {
        await saveProfile(values, { signal });
      }
    });

    const email = form.registerField("profile.email", {
      label: "Email address",
      required: true
    });
    const accepted = form.registerField("accepted", {
      label: "Terms",
      required: true
    });

    await email.setValue("developer@example.dev");
    await form.submit();
    form.dispose();

For UI integration, use \`Form\`, \`FormTextField\`, \`FormTextAreaField\`, \`FormSelectField\`, \`FormCheckboxField\`, \`FormRadioGroup\`, \`FormErrorSummary\`, \`FormSubmitButton\`, and \`FormStatus\`. Field components connect registered controllers to the existing accessible UI controls. Form submission marks fields touched, validates the complete form and passes an immutable value snapshot to the submission handler.

The controller rejects prototype-polluting field paths, clones JSON-like form values, aborts stale asynchronous validation, isolates subscriber failures and releases active work on reset/disposal. It does not impose a validation schema library or network client.

## Reusable themes

    import { createTheme, darkTheme, ThemeProvider } from "@vundeka/frontend";

    const brand = createTheme({
      name: "brand",
      mode: "light",
      tokens: {
        primary: "#3159c8",
        primaryStrong: "#2444a5",
        radiusLg: "1.25rem"
      }
    });

    const page = ThemeProvider({
      document,
      theme: brand,
      children: Card({ document, children: "Branded content" })
    });

The built-in \`lightTheme\` and \`darkTheme\` are immutable. Custom themes override a defined set of CSS custom-property tokens; unknown tokens and unsafe CSS values are rejected. \`applyTheme(element, theme)\` returns a cleanup function that restores the element's prior token values and color scheme.

## Advanced UI and interactions

The starter UI kit now includes TextAreaField, CheckboxField, RadioGroup, ThemeProvider, Tabs, Accordion and Dialog in addition to the 0.9.4 components. Tabs supports keyboard navigation and ARIA tab semantics. Accordion uses native details/summary elements and can enforce one open section. Dialog exposes a modal component; pair it with \`createDialogController()\` for Escape handling, focus trapping, focus restoration and cleanup.

    import { Dialog, createDialogController } from "@vundeka/frontend";

    const dialogElement = Dialog({
      document,
      id: "account-help",
      title: "Account help",
      children: "Help content"
    });
    document.body.append(dialogElement);

    const dialog = createDialogController(dialogElement, {
      trigger: document.querySelector("#open-help")
    });
    dialog.open();
    // later: dialog.close(); dialog.dispose();

All UI components return semantic DOM Elements and can be composed as children or from Vundeka function components. For larger component trees, use \`h()\` and keyed VNodes so the virtual DOM retains compatible elements and moves keyed list items without rebuilding them.

## Component runtime and hooks

Function components rendered by `createDOMRenderer()` can use the component hooks:

```js
import {
  createDOMRenderer, h, useEffect, useMemo, useState
} from "@vundeka/frontend";

function Counter() {
  const [count, setCount] = useState(0);
  const label = useMemo(() => "Clicks: " + count, [count]);

  useEffect(() => {
    document.title = label;
    return () => {
      // Clean up resources created for this effect.
    };
  }, [label]);

  return h("button", {
    type: "button",
    onClick: () => setCount(value => value + 1)
  }, label);
}

const view = createDOMRenderer().mount({
  component: Counter,
  root: document.querySelector("#app")
});
```

Updates are batched into a microtask; `await view.flush()` waits for pending state-driven renders. Hook order must remain stable. The public API also includes `useCallback`, `useRef`, `createContext` and `useContext`. Read the [0.9.6 component runtime guide](../docs/FRONTEND-RUNTIME-0.9.6.md) for identity, effects, cleanup and error semantics.

## Async components and render recovery

The runtime exports `createAsyncComponent(loader, options)` and the `ErrorBoundary` renderer primitive. Async components provide loading and error fallbacks, retries, timeout handling, and AbortSignal cancellation when their component instance is removed or its configured resource key changes. Set `loadKey: props => props.accountId` when a changed prop must trigger a fresh load; unchanged keys do not reload for ordinary prop updates. A loaded module may export its component as `default`.

```js
import { createAsyncComponent, h } from "@vundeka/frontend";

const Reports = createAsyncComponent(
  ({ signal }) => import("./Reports.js"),
  {
    timeoutMs: 15000,
    loading: h("p", { role: "status" }, "Loading reports…"),
    error: ({ error, retry }) => h("button", {
      type: "button",
      onClick: retry
    }, "Retry: " + error.message)
  }
);
```

Wrap synchronous render subtrees in `h(ErrorBoundary, { fallback, resetKey }, child)`. Its fallback callback receives `{ error, reset, resetKey }`. Calling `reset()` or changing `resetKey` retries the subtree. Failed subtree component drafts are rolled back; the prior committed outer view remains mounted. See the [0.9.7 async and recovery reference](../docs/FRONTEND-RUNTIME-0.9.7.md) for cancellation rules, timeout semantics and error-boundary limits.

These features do not introduce concurrent rendering, SSR, hydration or automatic cancellation for arbitrary application work.


## 0.9.8 — Resource-aware async component lifecycle

Async components may now declare `loadKey(props)` when the loaded resource depends on props. The loader receives that value as `resourceKey`. When the value changes, Vundeka aborts the previous load, renders the loading fallback and starts a replacement request. Results from an obsolete request are ignored. Ordinary prop updates do not reload a module while the resource key remains equal under `Object.is`.

See the [0.9.8 runtime hardening guide](../docs/FRONTEND-RUNTIME-0.9.8.md).


## 0.9.9.1 — DOM transaction safety

The DOM renderer now snapshots the previously committed DOM tree, reflected form properties and renderer-managed event listeners before applying a commit. If a DOM mutation fails partway through reconciliation, Vundeka restores the original nodes, order, attributes, properties, event bindings and focus/selection before rethrowing the original error. Raw DOM nodes used as VNodes are staged behind placeholders and moved only during the commit phase.

Subtrees removed or replaced by a successful commit have renderer-managed event listeners released after the commit succeeds. Disposing a mounted view also releases listeners from its owned root subtree.

See the [0.9.9.1 transaction safety guide](../docs/FRONTEND-RUNTIME-0.9.9.1.md).


## 0.9.9.2 — Lifecycle and memory safety

Component state setters now queue updates without mutating the committed hook state. Queued values are applied to the next render draft and are consumed only after the DOM commit succeeds. A failed render or failed DOM transaction therefore leaves the previously committed state intact and keeps updates available for a later successful render.

On component unmount, Vundeka runs effect cleanups in reverse hook order, disconnects retained state setters from the renderer, clears pending updates and releases hook slots that may retain large object graphs. Pending updates for components removed before commit are discarded. Renderer-managed DOM listeners are released when subtrees are removed or a view is disposed.

See the [0.9.9.2 lifecycle and memory safety guide](../docs/FRONTEND-RUNTIME-0.9.9.2.md).


## Compiler integration — 0.10.0-alpha.1

The frontend package exports `createCompilerRuntime()`, a compatibility facade for the compiler's existing UI calls. It returns the `UI` namespace and Vundeka virtual-node helpers; it does not use the historical DOM renderer. Compiled `.vdk` applications mount through `createDOMRenderer()`, so keyed reconciliation, component hooks, transaction rollback and event cleanup remain owned by the source-first runtime.

The facade preserves the compiler's layout, form, typography, media, table, link, conditional and keyed-collection helpers. `each()` can receive a key selector; stable keys are represented by keyed Vundeka fragments and duplicate keys are rejected. Link and image helpers reject executable URL schemes. `.paxi` projects continue to use the legacy runtime unless explicitly migrated.

The compiler development server imports `/frontend/src/index.js`. Production output defaults to `@vundeka/frontend`; configure `runtime.import` in `vundeka.json` when the application uses another package alias or bundled entry. This alpha package remains private and the compiler does not install or bundle it automatically.


## Runtime event error reporting — 0.10.1-alpha.3

The DOM renderer now routes exceptions and rejected promises from renderer-managed event handlers through its `onError(error, context)` callback. This covers VNode `onClick`-style props and listeners created by Vundeka's UI helpers.

```js
const renderer = createDOMRenderer({
  onError(error, context) {
    if (context.phase === "event-handler") {
      console.error(context.eventType, error);
    }
  }
});
```

The context includes `phase: "event-handler"`, the normalized `eventType`, and the mounted root `component`. Synchronous exceptions are reported instead of escaping the DOM event dispatch. Returned promises are observed and their rejections are reported without creating an unhandled rejection. The original returned value is preserved.

Event-handler errors are not render errors and are not caught by `ErrorBoundary`; boundaries continue to handle synchronous descendant render failures. Native listeners added directly with `addEventListener()` are outside the renderer's managed event table and are not intercepted. See [the 0.10.1-alpha.3 error propagation contract](../docs/ERROR-PROPAGATION-0.10.1-alpha.3.md).


## Component state hooks — 0.10.1-alpha.4

Create a state context once, provide the application or route-view scope, and consume it directly from function components:

```js
import { createStateContext, h } from "@vundeka/frontend";

const State = createStateContext();

function Counter() {
  const count = State.useSelector("counter", state => state.count);
  const update = State.useUpdate("counter");
  return h("button", {
    onClick: () => update(state => ({ ...state, count: state.count + 1 }))
  }, "Count: " + count);
}

const tree = h(State.Provider, { value: appState }, h(Counter, {}));
```

The context exposes `useStateScope()`, `useStore(name)`, `useSelector(name, selector, options?)`, and `useUpdate(name)`. Selector subscriptions are created in component effects, receive an immediate current value, use `Object.is` by default, and are cleaned up automatically when their component unmounts. See [the 0.10.1-alpha.4 component state hooks guide](../docs/COMPONENT-STATE-HOOKS-0.10.1-alpha.4.md) and the runnable `frontend/examples/component-state-hooks/` example.


## Async operations in components — 0.10.1-alpha.5

Use the component-owned async hook to expose an application's pending, success, error and cancellation lifecycle as reactive component state.

    import { createStateContext, h } from "@vundeka/frontend";

    const State = createStateContext();

    function Search() {
      const request = State.useAsyncOperation(
        async (term, { signal }) => {
          const response = await fetch("/api/search?q=" + encodeURIComponent(term), { signal });
          if (!response.ok) throw new Error("Search failed");
          return response.json();
        },
        { timeoutMs: 15000 }
      );

      return h("section", {},
        h("button", {
          disabled: request.status === "pending",
          onClick: () => request.run("vundeka")
        }, "Search"),
        h("p", { role: "status" }, request.status),
        request.error ? h("p", { role: "alert" }, request.error.message) : null
      );
    }

The hook returns snapshot fields plus stable run(input), cancel(reason) and reset() methods. Its controller is component-owned, uses the existing cancellable async-operation contract, and is disposed automatically when the component unmounts. The latest executor function is used on future runs; controller options are captured on the first render. Call State.useUpdate(name) explicitly to commit successful results into application state. See the alpha.5 async component state guide and the runnable example at frontend/examples/async-component-state/.


## Compiler diagnostics — 0.10.1-alpha.6

The frontend package now provides a shared structured diagnostic contract for compiler integrations and developer tools:

    import {
      DiagnosticCode, DiagnosticBag, createDiagnostic,
      formatDiagnostics
    } from "@vundeka/frontend";

    const diagnostics = new DiagnosticBag();
    diagnostics.add(createDiagnostic({
      code: DiagnosticCode.UNKNOWN_IDENTIFIER,
      severity: "error",
      message: "Unknown identifier 'total'",
      source: { name: "src/main.vdk", text: source },
      range: { start: 18, end: 23 },
      help: "Declare the value or import it from another module."
    }));

    console.error(formatDiagnostics(diagnostics.diagnostics));
    diagnostics.throwIfErrors();

Diagnostics carry stable codes, severity, source offsets, one-based line/column locations, notes, help text and optional source edits. The formatter produces terminal-readable source excerpts. DiagnosticBag collects warnings and errors without stopping analysis; throwIfErrors() raises a VundekaDiagnosticError containing only errors. applyDiagnosticFixes() applies non-overlapping edits from a single source buffer and rejects mismatched or conflicting edits.

See [the alpha.6 diagnostic contract](../docs/COMPILER-DIAGNOSTICS-0.10.1-alpha.6.md) and the runnable diagnostic example in frontend/examples/compiler-diagnostics/. This is the reusable diagnostics foundation; migration of every historical compiler parser and CLI error site to this contract remains a separate integration task.

## Server rendering and hydration — 0.10.1-alpha.7

Vundeka can render a VNode tree to escaped HTML on the server and hydrate compatible server markup in the browser. The SSR renderer supports function components, component state/memo/ref hooks, context providers, fragments, async-component loading fallbacks and error boundaries. Effects are deliberately not executed during server rendering.

```js
import { h, renderToString } from "@vundeka/frontend";

function Page({ title }) {
  return h("main", { className: "page" },
    h("h1", {}, title),
    h("p", {}, "Rendered on the server")
  );
}

const html = renderToString(h(Page, { title: "Vundeka" }));
// Send html as the response body inside your application's document shell.
```

On the client, use the matching component and initial props to reconcile that markup without replacing compatible nodes:

```js
import { createDOMRenderer } from "@vundeka/frontend";

const view = createDOMRenderer({ document }).hydrate({
  root: document.querySelector("#app"),
  component: Page,
  props: { title: "Vundeka" }
});

console.log(view.wasHydrated); // true when the existing root was reused.
```

Hydration validates the root element type and recursively reconciles attributes, text, keyed children, reflected control properties and renderer-managed event handlers. A root mismatch safely falls back to a client render. Existing DOM form values that differ from their server defaults are preserved during the initial hydration pass. The returned view supports the regular `update()`, `flush()` and `dispose()` lifecycle.

SSR security rules: text and attribute values are escaped; event handlers are omitted from HTML and attached during hydration; executable URL schemes, unsafe inline CSS, `srcdoc`, raw HTML injection, raw-text tags and caller-owned DOM nodes are rejected. Void elements cannot have children. The server renderer does not provide a network server, request router, streaming response API, automatic data loader or serialized server-state transport. Pass the same initial component props/state to the client for consistent hydration. Async components render their loading fallback on the server; their loaders are not run until the client effects mount.
