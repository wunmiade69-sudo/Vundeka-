# Vundeka 0.10.1-alpha.16 — Build Process Isolation

## Build execution model

`vundeka build` no longer runs the compiler and bundler inside the long-lived CLI process. It starts a separate Node worker using a direct `spawn()` call, never a shell command. The worker receives a bounded JSON payload and returns a structured result.

Default process budgets:

| Control | Default | Hard maximum |
|---|---:|---:|
| Wall-clock build time | 120 seconds | 300 seconds |
| V8 old-space heap | 768 MiB | 4,096 MiB |
| Captured stdout + stderr | 1 MiB | 4 MiB |
| Worker input payload | 256 KiB | 256 KiB |

The parent process terminates the entire worker process group when it exceeds its deadline or output-capture budget, including descendant processes started by a build plugin. The worker's V8 heap cap constrains JavaScript old-space; it is not a total resident-memory or OS address-space limit. The wall-clock watchdog is the hard fallback for non-terminating work.

The worker receives a sanitized environment. Only standard process values and environment variables explicitly named by the project's `publicEnv` allow-list are forwarded. Server secrets are not copied into the worker environment by default. Existing browser public-environment validation still runs during the build.

## Linux OS sandbox

Use:

```sh
vundeka build --sandbox
```

Sandbox mode requires Linux and the `bubblewrap` executable (`bwrap`). It fails closed when either requirement is unavailable; it never silently falls back to a non-sandboxed build.

The namespace sandbox:

- unshares Linux namespaces, including the network namespace;
- denies network access to the build worker;
- mounts the host filesystem read-only as a base;
- hides common host-private directories such as `/home`, `/root`, `/tmp`, `/run`, `/mnt` and `/media`;
- exposes the project at `/workspace` with write access for generated output;
- exposes the Vundeka toolchain at `/vundeka` read-only;
- provides an ephemeral `/tmp` for worker scratch data;
- kills the sandbox with its parent process.

The build needs read access to installed project packages under the project directory and to the Vundeka compiler/toolchain. It cannot fetch packages or call remote APIs while sandboxed. Install dependencies before building, preferably from a committed lockfile.

## Trust boundary and limitations

Vundeka's own build system does not run npm lifecycle scripts, invoke package executables, or evaluate imported npm module code. Rollup resolves and transforms source modules to create a browser bundle. If a developer separately runs `npm install`, npm's lifecycle-script behavior is outside the Vundeka build worker and must be managed by the developer or CI policy.

The bubblewrap sandbox is an OS namespace/filesystem boundary, not a formally audited container runtime. The read-only host base may still expose non-hidden system files. V8 heap and wall-clock limits do not impose a strict total-RSS, CPU quota or cgroup memory limit. For hostile multi-tenant builds, run Vundeka inside a dedicated container or VM with cgroup CPU/memory/PID quotas, a minimal filesystem image, no credentials and an externally enforced timeout.

On platforms without bubblewrap, the default build still receives worker-process separation, the V8 heap ceiling, output bound and wall-clock termination. That is process containment, not an OS security sandbox.

## Examples

```sh
# Bounded isolated build (default)
vundeka build

# Fail-closed Linux OS sandbox
vundeka build --sandbox
```
