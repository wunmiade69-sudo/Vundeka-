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

Changes are debounced by the polling/build cycle:

- CSS-only changes rebuild the output and replace stylesheet URLs in the current document without navigating away.
- Vundeka source, JavaScript, HTML, dependency-manifest, lockfile or asset changes rebuild and trigger a full page reload.
- Failed builds leave the last successful output available and display a development error overlay. A successful rebuild clears the overlay.
- Changes that arrive during a build are queued and rebuilt after the current build completes.

This is a conservative HMR baseline. CSS updates are hot-applied. JavaScript changes currently use a full page reload; component state is not preserved across JavaScript rebuilds, and this release does not expose a general `import.meta.hot` accept/dispose API.

## Server boundary

The server supports GET and HEAD only. It does not expose a write API, directory listing, project source tree, `node_modules`, or files outside its generated output directory. It rejects path traversal, encoded traversal, symbolic-link watching and non-loopback Host headers. SSE clients are capped at 32.

This development server is intended for local development, not public hosting or multi-user access. The generated build directory is `.vundeka/dev-dist`; production output under `dist/` is not overwritten.

## Regression tests

```sh
npm test
```

Tests cover the loopback/Host-header boundary, generated-output-only file serving, HMR client injection, SSE-triggered reloads, bounded worker timeouts and output capture.
