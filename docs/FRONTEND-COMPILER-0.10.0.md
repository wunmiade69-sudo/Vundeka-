# Vundeka Compiler–Frontend Integration — 0.10.0-alpha.1

## Scope

This release connects the `.vdk` compiler output to the source-first frontend runtime in `frontend/`. It is deliberately additive: `.paxi` source and legacy projects keep their historical renderer unless the project explicitly selects another runtime.

## Runtime selection

`compileProject()` selects the frontend runtime for `.vdk` entries and the legacy runtime for `.paxi` entries. A Vundeka project can override the target and production module specifier in `vundeka.json`:

```json
{
  "name": "my-dashboard",
  "version": "0.1.0",
  "language": "vundeka",
  "entry": "src/main.vdk",
  "dependencies": {},
  "runtime": {
    "target": "frontend",
    "import": "@vundeka/frontend"
  }
}
```

Allowed targets are `frontend` and `legacy`. `runtime.import` is an optional JavaScript module specifier. The caller's explicit compiler options take precedence over the manifest. The CLI and Node project compiler use the same selection rules.

In the development server, the compiler injects `development: true`, so generated `.vdk` modules import `/frontend/src/index.js` and are served from the checked-out source-first runtime. Production compilation defaults to `@vundeka/frontend`; a project may point `runtime.import` at its selected package alias, workspace path or bundled runtime entry. The runtime package is still alpha/private in this source tree, so a production build must make that import resolvable through the application's build system. The compiler does not install, download or bundle runtime packages.

## Generated application lifecycle

The compiler retains its existing source-level UI calls through `createCompilerRuntime()`. That compatibility facade creates Vundeka virtual nodes; generated modules mount them with `createDOMRenderer()`. The generated module exports `__paxiRender()` and `__paxiDispose()`. Compiled state, event actions, hash navigation and API results request a render update through the mounted renderer. Disposal removes the route listener and releases the renderer-owned view and its managed listeners.

The compiler facade includes semantic layout/content primitives, inputs, forms, links, images, conditionals and keyed collection rendering. Keyed collection output uses stable Vundeka fragment keys so reconciliation can retain DOM identities across reordering. The frontend renderer remains the source of truth for DOM reconciliation, hook lifecycle, transaction rollback and event-listener disposal.

## Compatibility

- `.vdk` projects default to `frontend`.
- `.paxi` projects default to `legacy`.
- A `.vdk` project can set `runtime.target: "legacy"` during migration.
- `runtime.import` can choose the production module specifier without changing compiler source.
- Existing HTTP, state, Auth, Data, Supabase, Config and Standard Library imports keep their existing curated runtime contracts.
- The development compiler serves the new runtime directly from `/frontend/src/index.js`.

## Verification

The compiler source-chain CI restores the 0.8.5 baseline, applies the 0.10.0 integration patch, copies the current source-first frontend runtime into the restored project for dev-server tests, and runs the full Node test suite plus existing example check/build commands. The separate frontend CI runs syntax/unit tests and real Chromium browser integration tests, including compiled-runtime event updates, controlled input updates, keyed reordering, node identity retention and disposal.

## Explicit non-goals

This is not a new language syntax release. It does not add automatic React/legacy package migration, static type inference, a complete production bundler, asset hashing, source maps, package installation from a public registry, server-side rendering, hydration, hot-module replacement, native mobile UI, or a production runtime CDN. It also does not make browser configuration secret-safe by itself; the existing public environment allow-list and backend authorization boundaries remain mandatory.
