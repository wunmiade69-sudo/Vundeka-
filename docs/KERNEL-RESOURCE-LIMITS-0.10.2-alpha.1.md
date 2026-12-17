# Kernel-enforced build process limits — 0.10.2-alpha.1

Vundeka's build worker keeps its existing V8 heap ceiling, captured-output limit, wall-clock timeout and process-group termination. On Linux, it now adds kernel-enforced resource limits through the `prlimit` utility from util-linux.

## Default policy

The default `auto` policy applies kernel limits when the host is Linux and `prlimit` is installed. When unavailable, the worker retains its runtime controls and reports the fallback reason in `resourceControls`.

Use `vundeka build --require-kernel-limits` or `vundeka dev --require-kernel-limits` to fail before starting a worker unless the kernel limiter is available. Use `--no-kernel-limits` only to deliberately disable this layer. The programmatic API accepts `kernelLimitsMode: 'auto' | 'required' | 'off'`.

## Enforced limits

| Limit | Default | Kernel mechanism | Meaning |
|---|---:|---|---|
| CPU time | Wall-clock timeout rounded up, plus one second | `RLIMIT_CPU` | Per-process CPU seconds before the kernel sends `SIGXCPU`, then hard termination at the hard limit |
| Virtual address space | At least 4,096 MiB and at least V8 heap + 1,024 MiB | `RLIMIT_AS` | Maximum virtual address space for the worker; this is **not** RSS or cgroup memory |
| File size | 512 MiB per file | `RLIMIT_FSIZE` | Maximum size of an individual file created by the worker |
| Open files | 256 descriptors | `RLIMIT_NOFILE` | Maximum simultaneously open file descriptors |
| Core dumps | 0 bytes | `RLIMIT_CORE` | Prevents core-dump files |

The API can override CPU seconds (maximum 600), address space (maximum 16,384 MiB), file size (maximum 8,192 MiB) and open file descriptors (32–4,096). Address space must leave at least 256 MiB above the configured V8 heap. Values are validated before a process is created.

## Security and portability boundaries

- The limits are applied by the Linux kernel and inherited by the worker after `prlimit` replaces itself with the requested process.
- The CPU-time ceiling is per process, not an aggregate process-tree CPU-rate quota. `RLIMIT_AS` restricts virtual address space, not actual resident memory. This release does not claim cgroup v2 memory or CPU controls.
- On macOS, Windows and Linux hosts without `prlimit`, automatic mode retains V8 heap, wall-clock and output limits. Required mode refuses to start instead of silently weakening the policy.
- Bubblewrap remains a separate optional Linux isolation layer. Kernel rlimits do not isolate the filesystem or network.
- The Vundeka compiler does not install npm dependencies or execute package lifecycle scripts as part of this build worker.

## Verification

The isolation regression suite verifies the actual values exposed by `/proc/self/limits`, verifies that CPU-bound work is terminated by the kernel ceiling, validates invalid configuration, and checks the explicit runtime-only mode.

Run:

```sh
npm test
node packages/cli/index.mjs --help
```
