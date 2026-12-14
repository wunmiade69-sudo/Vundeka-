# Vundeka Library Architecture
Status: staged architecture; the initial JavaScript standard-library package is implemented in 0.6.5.
Scope: language modules, standard library, first-party libraries and future packages

## 1. Purpose

Vundeka must provide a dependable library system for developers building websites and applications. The system should support first-party and third-party modules without making a particular backend, UI kit, AI provider or hosting service mandatory.

A directory named `packages/` in the compiler repository is not, by itself, a package ecosystem. Developers must eventually be able to import documented public APIs, resolve dependencies deterministically, upgrade safely and publish reusable packages.

## 2. Four library layers

### 2.1 Standard library

The standard library provides foundational, predictable language capabilities. Initial domains:

- `@vundeka/std/string`: safe string operations and formatting.
- `@vundeka/std/number`: numeric utilities and formatting.
- `@vundeka/std/array`: array operations and immutable helpers.
- `@vundeka/std/collection`: maps, sets and iteration helpers.
- `@vundeka/std/object`: safe object operations.
- `@vundeka/std/json`: JSON parsing and serialization with explicit errors.
- `@vundeka/std/date`: date/time parsing and formatting.
- `@vundeka/std/result`: result/error primitives.
- `@vundeka/std/async`: asynchronous composition and cancellation helpers.

The standard library must not silently install dependencies, access the network, read secrets or perform privileged operations. Browser-only and server-only APIs must be clearly distinguished.

### 2.2 First-party Vundeka libraries

These are optional, versioned libraries maintained by the Vundeka project:

| Proposed package | Responsibility |
| --- | --- |
| `@vundeka/ui` | Accessible UI primitives and reusable components |
| `@vundeka/style` | Design tokens, themes, responsive styling utilities |
| `@vundeka/forms` | Form state, field registration, validation and submission |
| `@vundeka/icons` | Tree-shakeable icon components and names |
| `@vundeka/router` | Routes, navigation, guards and route parameters |
| `@vundeka/http` | HTTP requests, typed responses, timeouts and cancellation |
| `@vundeka/data` | Data-access contracts, cache and query utilities |

These package names are proposals and must be reserved only after namespace and ecosystem checks. Existing internal modules should be migrated behind documented public APIs rather than exposed wholesale.

### 2.3 Integration libraries

Optional provider adapters integrate with independent services, such as Supabase and other REST APIs, authentication providers, storage, payments and AI model providers. Provider-specific behavior must remain explicitly documented; a common interface must not falsely promise that all providers behave identically.

AI support remains optional. No AI provider or API key belongs in the language core or a browser bundle by default.

### 2.4 Community packages

Third-party developers should eventually publish packages through a Vundeka registry. Community packages must have ownership, version history, source metadata, dependency declarations, integrity information and a clear supported-runtime range.

## 3. Proposed package import syntax

The future package system is expected to support package-name imports, named exports and aliases:

```vundeka
import { Button, Card } from "@vundeka/ui"
import { required, email } from "@vundeka/forms"
import { formatCurrency } from "@vundeka/std/number"
import { createClient } from "@vundeka/supabase"
```

This is proposed package syntax. 0.6.4 implements named imports and aliases only for project-local `.vdk`/`.paxi` component modules; package-name imports, function/value exports and external packages are not implemented.

## 4. Package manifest and dependency model

The project manifest has moved from the prototype-era `paxi.json` name to `vundeka.json`, while existing legacy projects retain a compatibility path.

Proposed future manifest shape:

```json
{
  "name": "storefront",
  "version": "1.0.0",
  "engines": { "vundeka": ">=0.6.4 <1.0.0" },
  "dependencies": { "@vundeka/ui": "^0.1.0" },
  "scripts": { "dev": "vundeka dev", "build": "vundeka build", "test": "vundeka test" }
}
```

The eventual lockfile must record exact resolved versions, integrity hashes and dependency graph information. A build must not silently fetch a newer package or depend on an unrecorded global installation.

## 5. Module resolution requirements

The module resolver must:

1. Resolve documented built-in modules without filesystem tricks.
2. Resolve explicit project-local modules.
3. Resolve installed dependencies from the project's dependency directory.
4. Respect each package's declared public exports; private files must not be importable accidentally.
5. Reject path traversal, ambiguous resolution and undeclared dependencies.
6. Detect circular dependencies and report a useful import chain.
7. Produce deterministic results independent of the machine's current working directory.
8. Keep browser and server entry points separate when their capabilities differ.
9. Report source file, line and column for unresolved modules and export errors.

Compilation must not execute arbitrary package lifecycle scripts. Network access for dependency installation must be an explicit package-manager operation, not a side effect of compilation.

## 6. Security and supply-chain requirements

Before a public registry is launched:

- Verify package archive integrity using cryptographic hashes.
- Use immutable published versions; never replace an existing version in place.
- Validate package names and prevent namespace impersonation.
- Keep credentials and private configuration out of package archives and browser bundles.
- Require explicit permissions for any future install-time scripts or privileged capabilities.
- Provide vulnerability reporting and a package deprecation/withdrawal process.
- Make package provenance and maintainer identity visible.
- Test packages in isolated CI environments.

## 7. Delivery sequence

### Library milestone A — module-system foundation (local component scope delivered in 0.6.4)

- Specify import grammar and module identity.
- Add a deterministic resolver for project-local modules.
- Add module export tables and import diagnostics.
- Add circular-dependency detection and project-root boundary checks.
- Add compiler fixtures, CLI integration and a working example.
- Keep third-party network installation out of scope.

### Library milestone B — standard library starter

- Publish the first tested string, number, array, object, JSON and Result utilities.
- Define error semantics and runtime compatibility.
- Add API reference documentation and examples.

### Library milestone C — official UI library

- Extract the built-in UI primitives behind a stable public API.
- Define accessibility, keyboard, focus and responsive behavior.
- Add themes, tokens and component-level tests.
- Preserve a small core runtime; advanced components remain optional.

### Library milestone D — forms library

- Add field registration, validation schemas, async validation, submission state and accessible error summaries.
- Integrate with state and UI through public contracts rather than compiler-specific shortcuts.

### Library milestone E — package manager and registry

- Add package install/remove/update/list/why commands.
- Add semver resolution and deterministic lockfiles.
- Add signed or verifiable package metadata, publishing and registry controls.

## 8. Release acceptance standard

A library milestone is not complete until all of these are available:

- A written public API contract and compatibility policy.
- Unit tests for normal, boundary and failure cases.
- Compiler and runtime integration tests.
- A real example application that imports and uses the library.
- API documentation, migration notes and limitations.
- CI that restores the release from source and runs its tests.
- No claim of browser or provider compatibility without the relevant tests.

## 9. Implementation status after 0.6.4

The 0.6.4 source supports named component imports, aliases and exports from local `.vdk`/`.paxi` files. Its Node project resolver handles nested dependencies and rejects unresolved files, missing exports, cycles, duplicate/conflicting identifiers and paths escaping the project root. The CLI and development compilation endpoint use this resolver; the portable single-source compiler remains separate.

The project has not yet implemented general function/value exports, package-name resolution, a standard-library package family, dependency lockfiles, package installation or a public package registry. Existing UI components remain in the internal UI runtime.

Consequently, 0.6.4 should be described as a frontend alpha with a local component-module foundation—not as a finished general-purpose package ecosystem.

## 10. Out of scope for the first library milestone

The first module-system milestone will not attempt to deliver a public registry, marketplace, automatic package installation, native/mobile packages, arbitrary plugin execution or a full static type system. Those depend on stable module identity, exports and dependency contracts first.


## 0.6.5 implementation update

The first standard-library runtime package is now included in the 0.6.5 source chain at `packages/std`. Its initial namespaces are `string`, `number`, `array`, `object`, `json`, `result` and `date`. The package is dependency-free, has a documented API, and is covered by a dedicated Node test suite.

This is deliberately not described as source-level package integration. The 0.6.4 compiler still resolves local Vundeka component modules only. The standard library is available to JavaScript runtime consumers and Vundeka tooling first; function/value exports and package-name imports remain a required next compiler milestone. The remaining standard-library domains (`collection` and `async`) are not part of this starter release.


## 0.6.6 implementation update

The compiler supports exported local components, functions and constants, together with named imports from the curated @vundeka/std root and its seven shipped submodules. It checks known export names, known function argument counts, duplicate declarations and constant declaration order. The Standard Library remains dependency-free and is linked from runtime files shipped with Vundeka.

This is not yet a general package manager. Third-party package names, installed dependencies, lockfiles, registry access, arbitrary JavaScript imports and publish/install operations remain out of scope. The language's function declaration is currently a constrained one-return-expression form; full statements and static typing are future compiler work.
