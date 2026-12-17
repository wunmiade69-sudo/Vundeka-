# Vundeka 0.10.1-alpha.15 — Project Resource Limits

## Purpose

The Node project compiler now places explicit ceilings on the source graph it reads and parses. This protects editor, command-line and production-build workflows from unexpectedly large files, very wide module graphs and deeply nested dependency chains.

The same limits apply to `compileProject()`, `vundeka check` and `vundeka build`. A failed resource check produces no generated code.

## Default budgets

| Limit | Default | Hard maximum |
|---|---:|---:|
| `maxSourceBytes` | 1 MiB per source file | 16 MiB |
| `maxProjectSourceBytes` | 10 MiB across the project | 128 MiB |
| `maxProjectModules` | 256 unique source modules | 4,096 |
| `maxDependencyDepth` | 64 dependency edges | 256 |

The entry file counts as one module. Dependency depth counts local-module edges from the entry: a directly imported module has depth 1. Repeated imports of the same resolved file count once toward the module and aggregate-source budgets.

Source-byte limits apply to the entry and resolved local `.vdk` / `.paxi` modules, including installed Vundeka source packages. They do not count npm JavaScript package files or built-in Vundeka runtime sources.

## Configure a project

Add `resourceLimits` to the project's `vundeka.json`:

```json
{
  "name": "storefront",
  "version": "0.1.0",
  "language": "vundeka",
  "entry": "src/main.vdk",
  "resourceLimits": {
    "maxSourceBytes": 2097152,
    "maxProjectSourceBytes": 20971520,
    "maxProjectModules": 512,
    "maxDependencyDepth": 96
  }
}
```

All four fields are optional. Omitted values use the defaults above. Unknown fields, non-integers, zero/negative values, values above a hard maximum, and a project byte budget smaller than its per-file budget make the manifest invalid.

The Node API also accepts an override:

```js
import { compileProject } from "./packages/compiler/node.js";

const result = await compileProject("src/main.vdk", {
  rootDir: process.cwd(),
  resourceLimits: {
    maxProjectModules: 128
  }
});
```

API overrides replace only the named values; remaining fields continue to use the manifest value or the default. The hard maxima cannot be raised by project configuration.

## Failure behavior

Resource exhaustion is reported with stable diagnostic code `VDKC0013`. The message identifies the limit, the configured ceiling, the attempted value and the source file where the limit was reached.

The compiler stops traversing the affected graph, marks the project unsuccessful and returns `code: null`. The CLI prints the diagnostic and exits unsuccessfully. The production build does not publish a partial `dist/` directory.

## Resource accounting and guarantees

- File metadata is checked before reading each source file; UTF-8 byte length is checked again after reading.
- Aggregate source bytes are counted once per resolved source file.
- Module count is based on unique resolved source files and includes the entry.
- Dependency depth is checked before descending into a module, preventing unbounded recursive traversal.
- The limits are deterministic for the same project graph and configuration.
- Existing parser diagnostic limits remain independent and continue to bound retained syntax diagnostics.

These controls bound Vundeka source input and local module-graph traversal. They are not an operating-system sandbox, a hard process-memory limit or a wall-clock timeout for Rollup and arbitrary third-party npm packages. CI systems that build untrusted projects should also use process/container memory and CPU quotas, restricted network access and a pinned dependency lockfile.

## Regression tests

Run the complete compiler source test suite:

```sh
npm test
```

The resource-limit suite covers per-file source bytes, aggregate project bytes, unique module count, dependency depth, manifest configuration, hard ceilings and the stable failure diagnostic.
