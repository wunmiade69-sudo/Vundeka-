# Vundeka 0.10.1-alpha.16 — Development Server and HMR

## Start the server

From a project root with a valid `vundeka.json`:

```sh
vundeka dev
vundeka dev src/main.vdk --port 5173
vundeka dev --port 0 --poll-interval 500
vundeka dev --sandbox
```

The default listener is `127.0.0.1:5173`. The server deliberately rejects non-loopback binding in this alpha. Port 0 asks the operating system to select an available port. Polling intervals must be between 100 and 5,000 milliseconds.

Every initial and subsequent build runs through the bounded build worker. The optional `--sandbox` flag additionally requires Linux bubblewrap and uses the same fail-closed OS sandbox described in the Build Process Isolation guide.

## Update channel

The HTML response is served with a small Vundeka client that connects to `/__vundeka/events` using Server-Sent Events. The server polls the project tree, ignoring `.git`, `node_modules`, generated output, build directories and coverage. It watches at most 20,000 source/config/style/static files and does not follow symbolic links.

Changes are detected by the bounded polling/build cycle:

- CSS changes rebuild the output and replace stylesheet URLs in the current document without navigating away.
- For frontend-targeted `.vdk` applications, Vundeka source and JavaScript module changes rebuild the bundle and emit a `js-update` event. The bootstrap imports a versioned app entry module, disposes the previous frontend renderer instance, and mounts the new module without a full-page navigation.
- Declared app-level `state` values are stored under `globalThis.__VUNDEKA_HMR_STATES__`, keyed by the Vundeka app name. Existing values survive replacement; newly declared state fields are initialized from their source defaults. Component-local hook state is recreated when the prior renderer is disposed.
- Legacy `.paxi` applications do not use the frontend app-entry disposal contract and therefore use a full reload. HTML, static assets, dependency manifests, lockfiles and other non-module changes also use a full reload.
- Failed builds leave the last successful output available and display a development error overlay. A successful rebuild clears the overlay.
- Changes that arrive during a build are queued and rebuilt after the current build completes.

This is an app-entry HMR contract, not a general-purpose module graph HMR runtime. It does not expose `import.meta.hot`, component-level accept/dispose callbacks or preserved component-local hook state. The frontend app entry is re-imported with a versioned URL after the previous app renderer is disposed.

## Server boundary

The server supports GET and HEAD only. It does not expose a write API, directory listing, project source tree, `node_modules`, or files outside its generated output directory. It rejects path traversal, encoded traversal, symbolic-link watching and non-loopback Host headers. SSE clients are capped at 32.

This development server is intended for local development, not public hosting or multi-user access. The generated build directory is `.vundeka/dev-dist`; production output under `dist/` is not overwritten.

## Regression tests

```sh
npm test
```

Tests cover the loopback/Host-header boundary, generated-output-only file serving, HMR client injection, SSE-triggered reloads, bounded worker timeouts and output capture.
