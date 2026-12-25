# Vundeka

> **Agent-native direction:** Vundeka is being designed around first-class, permission-bounded agents, typed tools, host-enforced capabilities and shared application contracts. See the [Agent-Native Language Model RFC](docs/AGENT-NATIVE-LANGUAGE-DESIGN.md) for the proposed architecture and staged implementation plan.


> **Product direction:** Vundeka aims to become an agent-native, unified software platform for building applications, intelligent agents, backends and interfaces through one coherent programming model. Its defining goal is secure integration of agents, shared contracts and multi-platform development—not simply another UI framework or a new syntax. See the [Vundeka Product Vision](docs/PRODUCT-VISION.md) for the principles, differentiators, roadmap and current-status boundaries.


Vundeka is an independent programming-language and frontend ecosystem prototype. The active compiler/source milestone is 0.10.3-alpha.19: structural object annotations, typed arrays, union types, nullable values, optional record properties and safe collection-item inference in `each` blocks are checked across application state, custom-component props and local function signatures. Recursive inference and assignability checks produce stable compiler diagnostics, while bounded type parsing protects the compiler from excessive nesting. The CLI emits a minified, single-entry browser ESM bundle, extracted/minified CSS, and content-hashed CSS assets, while bundling the Vundeka runtime and declared npm dependencies. Compiled .vdk applications target the source-first frontend runtime by default, while .paxi compatibility is preserved.


## Compiler source milestone — 0.10.3-alpha.19

Type narrowing now composes through boolean `&&`, `||` and negation. Conjunction true branches accumulate both predicates; disjunction false branches accumulate both negated predicates; alternative paths are joined as unions so a fact is retained only when supported by each path. The same flow-sensitive narrowing is available in typed function blocks and application UI branches. See [Compound Condition Narrowing](docs/COMPOUND-CONDITION-NARROWING-0.10.3-alpha.19.md).

## Compiler source milestone — 0.10.3-alpha.17

Union and nullable values now narrow locally inside user-defined function branches through explicit `value is Type` guards and `value == null` / `value != null` checks. The same null checks narrow application UI branches, and type facts do not leak past the branch join. See [Flow-sensitive Type Narrowing](docs/TYPE-FLOW-NARROWING-0.10.3-alpha.17.md).


## Compiler source milestone — 0.10.3-alpha.18

Control-flow analysis now evaluates side-effect-free constant boolean expressions, including primitive comparisons and logical combinations. It recognizes unreachable constant branches and `while false` bodies, treats `while true` as non-fallthrough unless a reachable `break` exits it, and consumes `break`/ `continue` at the nearest loop boundary. Foreach and unknown-condition loops remain conservative because their bodies may not execute. Function return inference follows the same reachability rules so inactive or post-termination return expressions do not widen inferred result types. See [Static Control-Flow Precision](docs/CONTROL-FLOW-ANALYSIS-0.10.3-alpha.18.md).

## Compiler source milestone — 0.10.3-alpha.16

Typed functions now require a return value on every statically provable control-flow path. Conditional branches are analyzed conservatively, and loops are not assumed to execute. See [Typed Function Returns](docs/FUNCTION-RETURNS-0.10.3-alpha.16.md).

## Compiler source milestone — 0.10.3-alpha.14

Function blocks now support boolean `while` loops and loop-local `break` / `continue`. These share the same 100,000-iteration execution budget as bounded array loops. See [Function Control Flow](docs/FUNCTION-CONTROL-FLOW-0.10.3-alpha.14.md).

## Compiler source milestone — 0.10.3-alpha.13

Function declarations now support `async function` and `await`. Async calls carry an internal `Promise<T>` result type, awaited values are type-checked, and invalid await contexts are rejected. Generated JavaScript preserves native promise rejection propagation. See [Function Async/Await](docs/FUNCTION-ASYNC-0.10.3-alpha.13.md).

## Compiler source milestone — 0.10.3-alpha.12

Function blocks now support bounded array iteration using `for item in values { ... }`. The compiler infers loop-item types, validates array sources and loop scopes, and emits a shared 100,000-iteration budget across nested and sequential loops per function invocation. See [Function Loops](docs/FUNCTION-LOOPS-0.10.3-alpha.12.md).

## Compiler source milestone — 0.10.3-alpha.11

Function blocks now support assignment statements for mutable local `let` bindings. The compiler rejects reassignment to parameters and `const` locals, detects unknown assignment targets, and validates assigned values against inferred or declared local types. Assignment expressions are remapped through imported module symbols and emitted as JavaScript statements. See [Function Assignments](docs/FUNCTION-ASSIGNMENTS-0.10.3-alpha.11.md).

## Compiler source milestone — 0.10.3-alpha.10

Vundeka expressions now include precedence-aware arithmetic, comparison, equality and logical operators, grouped expressions and unary negation/boolean-not. The compiler emits strict equality and checks known operand types for supported operators. These expressions work inside function blocks and existing value expressions. Assignment statements, loops, async/await, lambdas and closures remain future work. See [Function Expressions](docs/FUNCTION-EXPRESSIONS-0.10.3-alpha.10.md).

## Compiler source milestone — 0.10.3-alpha.9

Vundeka user-defined functions now support multi-statement block bodies, local `let` and `const` declarations, expression statements, nested `if/else` blocks and multiple return paths. The compiler validates local scopes, local initializer annotations and declared return types, and emits ordinary JavaScript function blocks. Function expressions remain intentionally limited: arithmetic/comparison operators, loops, assignment statements, async/await, lambdas and closures are still future milestones. See [Function Blocks](docs/FUNCTION-BLOCKS-0.10.3-alpha.9.md).

## Earlier compiler source milestone — 0.10.3-alpha.3

The compiler supports explicit `string`, `number` and `boolean` annotations on application state, function parameters/returns, and custom-component props. It validates known state initializers, local function call arguments, annotated return expressions, and custom-component prop arguments, including typed prop forwarding through nested components. Existing untyped declarations remain compatible and annotations are erased from generated JavaScript. This remains a partial static type system: structural object types, unions, generics, collection item inference, control-flow narrowing and cross-module type declarations are future work. See [Typed Component Props](docs/STATIC-TYPE-SYSTEM-0.10.3-alpha.3.md).

## Compiler source milestone — 0.10.1-alpha.9

The compiler source track adds recoverable parser diagnostics while keeping the legacy `parse()` and `parseModule()` APIs fail-fast. The new `parseWithDiagnostics()` and `parseModuleWithDiagnostics()` APIs report multiple syntax errors, retain later valid top-level declarations, and allow semantic analysis to continue on the recovered AST. Compilation remains unsuccessful and emits no code whenever syntax errors were recovered. See the [Compiler Recovery milestone notes](docs/COMPILER-RECOVERY-0.10.1-alpha.9.md).

## Compiler source milestone — 0.10.1-alpha.10

Fine-grained recovery now continues inside nested component child lists and malformed event handlers instead of discarding their enclosing UI tree. The new tolerant `tokenizeWithDiagnostics()` API recovers from unsupported characters and malformed Unicode escapes while the existing `tokenize()`, `parse()` and `parseModule()` APIs remain fail-fast. Compiler diagnostics can include targeted keyword and delimiter suggestions. See the [Fine-Grained Compiler Recovery notes](docs/FINE-GRAINED-COMPILER-RECOVERY-0.10.1-alpha.10.md).

## Compiler source milestone — 0.10.1-alpha.11

Compiler recovery now supports a shared, configurable diagnostic budget. The tolerant lexer and parser default to 100 diagnostics, accept limits from 1 to 10,000, and emit `VDKC0011` when additional diagnostics are suppressed. Lexical and syntax errors share the same budget, recovered ASTs and semantic analysis remain available, and legacy fail-fast APIs are unchanged. See the [Diagnostic Budget milestone notes](docs/DIAGNOSTIC-BUDGETS-0.10.1-alpha.11.md).

## Compiler source milestone — 0.10.1-alpha.12

The Node project compiler now supports a project-wide diagnostic budget through `compileProject(entry, { maxProjectDiagnostics })`. The default is 500 diagnostics, configurable from 1 to 50,000. The aggregate includes diagnostics from the entry file, all imported local modules and semantic analysis. When reports exceed the limit, the compiler emits one `VDKC0012` summary warning, retains valid recovered declarations, and never emits code for a project with errors. The existing `maxDiagnostics` option remains a per-source-file limit. See the [Project Diagnostic Budget milestone notes](docs/PROJECT-DIAGNOSTIC-BUDGET-0.10.1-alpha.12.md).


## Compiler source milestone — 0.10.1-alpha.13

The production CLI build now writes a static-host-ready ESM directory instead of a lone generated JavaScript file. It resolves and packages referenced Vundeka runtime modules, includes the frontend stylesheet, preserves project HTML, copies `public/` assets, and verifies the compiler/runtime compatibility matrix before publishing output. Builds stage their files before replacing a Vundeka-owned output directory. This is a modular ESM distribution, not a minified single-file bundle. See the [Production Build and Runtime Packaging notes](docs/PRODUCTION-BUILD-0.10.1-alpha.13.md).

## Compiler source milestone — 0.10.1-alpha.14

The production build now uses Rollup to bundle the generated application, the referenced Vundeka runtime and declared npm dependencies into one minified browser ES module. The CSS pipeline extracts and minifies styles, processes CSS imports and URLs, and applies Autoprefixer. Referenced image/font assets are emitted with content hashes. The build retains the static-host-ready `dist/` layout and environment allow-list protections. Production build tooling requires Node.js 22 or newer. Third-party imports must be declared in the project's npm `package.json` and installed; Node built-ins are rejected for browser targets. See [Production Bundling and CSS Pipeline](docs/PRODUCTION-BUNDLE-0.10.1-alpha.14.md).

## Compiler source milestone — 0.10.1-alpha.15

The Node project compiler now enforces bounded source-graph resource budgets before parsing Vundeka modules. Defaults are 1 MiB per source file, 10 MiB of total project source, 256 unique modules including the entry file, and 64 dependency edges from the entry. Projects may lower or raise these limits through a validated `resourceLimits` manifest object, within hard compiler ceilings. Resource failures produce stable diagnostic `VDKC0013` and compilation emits no code. See [Project Resource Limits](docs/PROJECT-RESOURCE-LIMITS-0.10.1-alpha.15.md).

## Compiler source milestone — 0.10.1-alpha.16

Production builds now execute in a bounded worker process with a configurable wall-clock timeout, V8 heap ceiling and captured-output limit. On Linux, `vundeka build --sandbox` requires bubblewrap and fails closed when it is unavailable; the sandbox denies network access, hides common host-private directories, mounts the project read-write and the Vundeka toolchain read-only. Vundeka still does not execute npm lifecycle scripts. See [Build Process Isolation](docs/BUILD-ISOLATION-0.10.1-alpha.16.md).

The new `vundeka dev` server binds to loopback, serves only the generated build directory, watches a bounded set of project files and provides an SSE update channel. CSS changes are swapped without navigation. For frontend-targeted `.vdk` applications, source and JavaScript module changes rebuild and re-import the app entry without a full-page reload; declared app-level `state` values survive, while component-local hook state is recreated. Legacy `.paxi` applications and non-module changes use a full reload. See [Development Server and HMR](docs/DEV-SERVER-HMR-0.10.1-alpha.16.md).


## Frontend runtime milestone — 0.10.2-alpha.4

The source-first frontend runtime now supports server-side rendering with `renderToString()` and client hydration with `createDOMRenderer().hydrate()`. SSR escapes output, suppresses component effects and rejects unsafe markup/URL/CSS inputs. Hydration reuses compatible server DOM, restores client event handling and preserves user-edited form values. It remains an application-level rendering API: HTTP routing, streaming responses, request data loading and automatic application-state serialization remain the responsibility of the host backend. See [SSR, Hydration and Dependency-aware Incremental Compilation](docs/SSR-HYDRATION-INCREMENTAL-0.10.2-alpha.3.md).

## Historical compressed compiler source chain

**Archived baseline: Vundeka 0.8.5-alpha.1**

The repository retains a reproducible historical source chain: the 0.6.1 baseline followed by versioned patches through 0.8.5. This archived chain is not the active compiler/CLI version; the directly editable compiler source track is 0.10.3-alpha.7.

The `frontend/` directory is a separately versioned, source-first frontend runtime track. Its release number is not the compiler/source-chain version shown above. See [`frontend/README.md`](frontend/README.md) for the runtime package APIs, setup and current scope.

### 0.6.4 — local module system

- Named component imports with aliases.
- Exported reusable components in local `.vdk` and legacy `.paxi` source files.
- Nested local module graphs, deterministic module identity and compilation.
- Clear diagnostics for unresolved modules, missing exports, duplicate names and circular dependencies.
- Project-root and symlink boundary checks to prevent local imports escaping the project.
- `vundeka.json` project manifest support while retaining legacy PAXI project compatibility.
- CLI check/build and dev-server compilation support for Vundeka module projects.

Example:

```vundeka
import UI from "vundeka/ui"
import { FeatureCard, StatusBadge as Badge } from "./components/ui"

app VundekaModuleDemo {
  page Home("/") {
    FeatureCard("Local modules", "Import reusable components from another file.")
    Badge("Module graph resolved")
  }
}
```

The imported file can export components:

```vundeka
export component FeatureCard(title, description) {
  card {
    heading(title, level: 2)
    paragraph(description)
  }
}
```

Local source modules are supported in this release. General JavaScript/value exports, remote package imports, dependency installation, lockfiles and a public package registry are **not** implemented yet. These remain separate milestones; they are not implied by local component imports.

### Previous milestones

- **0.6.3:** keyed list reconciliation, stable key validation, DOM node retention and focus retention for keyed inputs.
- **0.6.2:** state-store improvements and related tests.
- **0.6.1:** baseline frontend compiler, runtime, CLI, UI and adapter implementation.

## 0.6.5 — Standard Library starter

- Dependency-free JavaScript package under `packages/std`.
- Stable namespaces for string, number, array, object, JSON, Result and date utilities.
- Unicode-aware string helpers that preserve Yoruba orthography and combining marks.
- Safe object projection, bounded range generation, strict numeric validation and explicit JSON errors.
- Dedicated tests and a published API contract.

Vundeka 0.6.6 adds curated source imports for built-in standard-library namespaces and submodules. Local modules can also export named functions and constants. This is not arbitrary package loading: only documented built-in paths are resolved.



## 0.6.7 — Official UI Library starter

- Added a stable named JavaScript component API in `packages/ui` with package metadata for `@vundeka/ui`.
- Added 18 components: Button, Badge, Card, Stack, Inline, Grid, Container, Heading, Text, TextField, SelectField, Alert, Skeleton, Avatar, Divider, EmptyState, Stat and Table.
- Preserved the legacy `UI` object and its lowercase alpha API.
- Added accessible field labels and error relationships, busy/disabled button semantics, status roles, and semantic table headers.
- Added Vundeka-first `vdk-*` styles, CSS design tokens, keyboard focus indicators, responsive grids and reduced-motion support while retaining `paxi-*` styles.
- Added a runnable component showcase and component/DOM tests.

The compiler's built-in `import UI from "vundeka/ui"` remains supported. The named PascalCase API is currently available to JavaScript consumers; arbitrary package imports are not added to the Vundeka compiler. See [the UI library contract](docs/UI-LIBRARY.md).

### 0.6.8 — Forms Library

- Added a dependency-free Forms controller for nested field values, touched/dirty state, validation and submission lifecycle.
- Added required, email, pattern, min/max length, numeric bounds and custom synchronous/asynchronous validation rules.
- Prevented stale asynchronous validation results from overwriting newer field values; validators receive an AbortSignal.
- Added accessible bindings for Vundeka TextField and SelectField, a linked error summary, first-invalid focus, server-side field errors, reset and subscriptions.
- Added a native Form helper, a runnable browser showcase and 20 dedicated Forms tests.

The Forms source is local JavaScript and its package metadata remains private. Arbitrary npm-style package resolution, package publishing, Forms syntax in the Vundeka compiler and backend/network submission are not part of this release. See [the Forms Library contract](docs/FORMS-LIBRARY.md).

### 0.6.9 — Backend and API Integration

- Upgraded the provider-independent HTTP client with typed JavaScript/TypeScript declarations, runtime request/response validators, query serialization, metadata responses, timeouts and cancellation.
- Added consistent HTTP, network, timeout, cancellation, origin, response and validation error classes.
- Added destination-origin allowlists, HTTPS validation, token-provider origin checks, same-origin credentials by default and redirect rejection to protect credentials.
- Added a named-endpoint API client and reusable Node.js and Python FastAPI reference backends.
- Extended the optional Supabase adapter with AbortSignal support and safer single-row query options.
- Added integration examples, backend security guidance, TypeScript contracts, real Node HTTP tests and FastAPI ASGI tests.

This milestone does not add a new static type system to .vdk source or remote package installation. TypeScript declarations target JavaScript/TypeScript consumers. Supabase remains optional and is tested with an adapter mock, not a live customer project. The reference backends are examples, not production hosting deployments. See [the backend integration guide](docs/BACKEND-INTEGRATION-0.6.9.md).

## 0.7.0 — Authentication and Application Data Layer

- Added provider-neutral `@vundeka/auth` session lifecycle management with session normalization, sign-in/sign-up/sign-out, token refresh deduplication, auth-state subscriptions and normalized errors.
- Default Vundeka session storage is memory-only; an application must explicitly inject a store to persist sessions.
- Added provider-neutral `@vundeka/data` table operations for select, find-one, insert, update, delete and upsert.
- Update/delete operations require filters unless the caller explicitly opts into `allowAll: true`; database authorization must still be enforced by RLS or a trusted backend.
- Added an optional bridge for the official Supabase JS v2 Auth client, a runnable integration example, owner-scoped SQL policies and tests.

The milestone provides JavaScript/TypeScript package APIs, not new `.vdk` authentication syntax or a Vundeka-owned identity service. Supabase integration is mock-tested; no live project was configured. See [the Auth and Data contract](docs/AUTH-DATA-0.7.0.md).

## 0.7.1 — Developer Experience and Language Integration

- Added curated `.vdk` imports for `@vundeka/auth`, `@vundeka/data`, `@vundeka/supabase` and `@vundeka/config`, with compile-time checks for supported factory and client methods.
- Added asynchronous `invoke(resultState, call, optionalErrorState)` component event handlers that await approved Auth/Data operations and update reactive state.
- Added the Config runtime for host-injected adapters and explicitly allow-listed public build-time values.
- Added `publicEnv` manifest validation and `--vundeka-env-file` CLI support with project-root and symlink checks; only named values are emitted into `vundeka.config.js`.
- Added a complete `.vdk` Auth/Data demo, config/security documentation and compiler/CLI regression tests.

This is curated package integration, not an npm resolver or general async language feature. The browser demo uses mock in-memory adapters; production applications must inject real host adapters and enforce authorization on the backend/database. Do not emit secrets into a browser bundle. See [the Developer Experience guide](docs/DEVELOPER-EXPERIENCE-0.7.1.md).

## 0.8.0 — Local Vundeka Source Package Manager

- Added the `@vundeka/manager` package and `vundeka package create`, `add`, `install`, `remove`, `list` and `verify` commands.
- Added a Vundeka source package format with explicit package export maps for `.vdk` and `.paxi` files.
- Added recursive local `file:` dependency installation, deterministic `vundeka.lock.json` records and SHA-256 package integrity checks.
- Added project-local `vundeka_modules/` installs and a content-addressed `.vundeka/cache/`.
- Added compiler resolution for declared package exports, including subpaths and transitive package imports.
- Added protections against undeclared dependencies, modified packages, missing/orphaned lock records, symlinked paths, secret environment files and flat dependency conflicts.
- Added a runnable sample with `@acme/ui-kit` and transitive `@acme/tokens` packages, documentation and security regression tests.

This is a local-source alpha, not npm or a public registry. Remote downloads, Git/tarball dependencies, lifecycle scripts, JavaScript package execution, package publishing, signatures and multi-version dependency solving are not included. See [the package manager guide](docs/PACKAGES-0.8.0.md).
## 0.8.1 — Registry architecture and API contract

- Defined the registry trust boundaries, scoped namespace and package identity, immutable version records, digest-addressed artifact storage, and version deprecation/yanking lifecycle.
- Specified staged publishing: scoped publisher authorization, version reservation, single-use upload URLs, quarantine, archive validation, and atomic publication.
- Added a versioned HTTP API contract, OpenAPI 3.1 document, JSON Schemas, fixtures and automated contract tests.
- Kept the 0.8.0 local package manager and compiler offline. Remote installs, publisher accounts, live uploads, artifact hosting, signatures and production registry infrastructure are **not implemented** by this architecture milestone.

The registry design and API contract are included in the restored 0.8.1 source tree under `docs/REGISTRY-ARCHITECTURE-0.8.1.md`, `docs/REGISTRY-API-0.8.1.md` and `docs/registry/openapi.v1.json`.

## 0.8.2 — Registry Identity and Publisher Service

- Added a provider-neutral identity core for publisher accounts, namespace creation, role membership and ownership transfer.
- Added four namespace roles: owner, maintainer, publisher and reader, with server-enforced least-privilege actions.
- Added scoped, expiring publisher API keys. Raw secrets are displayed once, stored only as peppered HMAC digests and never written to audit events.
- Added revocation, membership-removal key revocation, live scope reduction after role changes and append-only audit events.
- Added PostgreSQL reference DDL with owner uniqueness and audit immutability safeguards, TypeScript contracts and security tests.

The domain core accepts trusted `issuer` and `subject` claims from an upstream identity gateway. It does not implement or verify an identity provider, passwords, MFA, account recovery or sessions. The memory repository is for development/tests only; a production PostgreSQL repository and deployed HTTP service are not included. Remote publishing and installation remain disabled.

See the [Registry Identity guide](docs/REGISTRY-IDENTITY-0.8.2.md).

## 0.8.3 — Registry Authentication and API Service

- Added strict RS256/JWKS identity-token verification with pinned HTTPS issuer, audience and JWKS endpoint, claim validation, bounded JWKS fetching and key rotation.
- Added protected Node.js HTTP endpoints for publisher onboarding, namespace creation, membership and role management, ownership transfer, scoped publisher credentials and audit reads.
- Added an asynchronous PostgreSQL repository adapter with serializable transactions, rollback, bounded retry for serialization/deadlock failures and stable persistence error mapping.
- Added bounded request parsing, path/query validation, security headers, request IDs, explicit request/header/keep-alive timeouts and a reference rate limiter.
- Updated the OpenAPI contract, TypeScript declarations, example server and integration/security tests.

The reference API has no live identity-provider configuration or deployed database. The PostgreSQL adapter is tested with a SQL-pool test double, not a live database. The included rate limiter is process-local and must be replaced with a shared limiter before multi-instance deployment. Package publishing, uploads, artifact hosting, catalogue search and remote installation remain disabled; the compiler stays offline.

See the [Registry Authentication and API guide](docs/REGISTRY-AUTH-API-0.8.3.md).

## 0.8.4 — Secure Package Publishing and Upload Pipeline

- Added immutable namespace/package/version reservations with idempotency keys and one-time, short-lived upload capabilities.
- Added exact byte-count and SHA-256 verification, private quarantine storage, and an expiry/recovery sweeper with durable cleanup markers.
- Added bounded POSIX USTAR validation in a time-limited child process; rejects traversal, links, special/executable files, path collisions, lifecycle scripts, unsafe dependency protocols and invalid package exports. Package code is never executed.
- Added atomic publication into immutable SHA-256-addressed artifact storage, protected upload/status/completion routes, public digest reads only for published versions, PostgreSQL migration/adapter, filesystem storage adapter, OpenAPI, TypeScript declarations, reference server and security tests.

This is a reference publishing pipeline, not a hosted production registry. The validator child process is time-limited but is not a full OS/container sandbox. The filesystem artifact adapter is single-host, the reference rate limiter is process-local, and the PostgreSQL adapter is test-double tested rather than verified against a live database. Remote package installation, catalogue search, dependency resolution, CLI publishing, publisher signatures and malware scanning remain future milestones. The compiler and existing local package manager remain offline/local-only.

See the [Registry Publishing guide](docs/REGISTRY-PUBLISH-0.8.4.md).

## 0.8.5 — Package Discovery and Registry Metadata

- Added public package search by package name, description, keywords and categories, with bounded relevance/recent sorting and opaque cursor pagination.
- Added package detail, version history and exact version metadata endpoints. Search results represent the latest non-yanked matching release; yanked releases are hidden from public discovery and direct lookup.
- Added immutable package metadata fields for description, keywords, categories, license and README content, plus bounded Markdown sanitization that removes raw HTML, comments, active link schemes and remote image embeds.
- Added safe public response projections, ETags and short-lived cache headers, OpenAPI 3.1 schemas, TypeScript declarations, PostgreSQL full-text search/index migration and catalogue regression tests.

The catalogue is part of the reference registry service; it is not a hosted public registry. PostgreSQL search is validated with a deterministic SQL-pool test double, not a live PostgreSQL instance. Remote package installation, SemVer dependency resolution, CLI publishing, signatures/provenance and malware scanning remain future milestones. The compiler and local package manager remain offline/local-only.

See the [Registry Catalogue guide](docs/REGISTRY-CATALOG-0.8.5.md).

## 0.9.0 — Source-first Frontend Runtime

The 0.9.0 frontend track begins a source-first implementation under the repository's frontend directory, separate from the historical compressed compiler release chain and the registry infrastructure work.

The first runtime slice adds browser-history routing, nested and named routes, dynamic/optional/catch-all parameters, query and hash resolution, route metadata, redirects, asynchronous navigation guards, cancellation of superseded navigations, route subscriptions, and a renderer adapter with view cleanup.

Run its focused checks with Node.js 20 or newer:

    cd frontend
    npm run check
    npm test

This is an alpha runtime foundation. It is not yet a complete production frontend framework: advanced UI primitives, state integration, server rendering, hydration, code splitting, hot-module replacement, browser accessibility testing, and visual regression coverage remain separate milestones.

## Restore the latest source

Run from the repository root on Linux, macOS or Termux:

```bash
# Restore 0.6.1 baseline
cat releases/vundeka-frontend-0.6.1-alpha.1.tar.xz.b64.part-* \
  | base64 -d > /tmp/vundeka-frontend-0.6.1-alpha.1.tar.xz
echo "8841ad9834f8287fe3fb986b9a4342cac6e2c5e6006af36fd42d53f303d598b6  /tmp/vundeka-frontend-0.6.1-alpha.1.tar.xz" \
  | sha256sum -c -
mkdir -p /tmp/vundeka-source
tar -xJf /tmp/vundeka-frontend-0.6.1-alpha.1.tar.xz -C /tmp/vundeka-source

# Apply 0.6.2 update
cat releases/vundeka-frontend-0.6.2-alpha.1.patch.gz.b64.part-* \
  | base64 -d > /tmp/vundeka-frontend-0.6.2-alpha.1.patch.gz
echo "bf24f9b009cb5a463c2a61dc284a86ce990c6c81a7c464af5200a30e64624482  /tmp/vundeka-frontend-0.6.2-alpha.1.patch.gz" \
  | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.6.2-alpha.1.patch.gz > /tmp/vundeka-frontend-0.6.2-alpha.1.patch
patch --directory=/tmp/vundeka-source -p1 < /tmp/vundeka-frontend-0.6.2-alpha.1.patch

# Apply 0.6.3 update
cat releases/vundeka-frontend-0.6.3-alpha.1.patch.gz.b64.part-* \
  | base64 -d > /tmp/vundeka-frontend-0.6.3-alpha.1.patch.gz
echo "20bdb69527c519ce26d78a80ac2ca1b475d57d99cf186e639b96e46d8df975ae  /tmp/vundeka-frontend-0.6.3-alpha.1.patch.gz" \
  | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.6.3-alpha.1.patch.gz > /tmp/vundeka-frontend-0.6.3-alpha.1.patch
patch --directory=/tmp/vundeka-source -p1 < /tmp/vundeka-frontend-0.6.3-alpha.1.patch

# Apply 0.6.4 local module system
cat releases/vundeka-frontend-0.6.4-alpha.1.patch.gz.b64.part-* \
  | base64 -d > /tmp/vundeka-frontend-0.6.4-alpha.1.patch.gz
echo "43edeaa53a7797f4d50c79ec8c6f95dceb0b18288e5c66fda36c2bec2f7adf31  /tmp/vundeka-frontend-0.6.4-alpha.1.patch.gz" \
  | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.6.4-alpha.1.patch.gz > /tmp/vundeka-frontend-0.6.4-alpha.1.patch
patch --directory=/tmp/vundeka-source -p1 < /tmp/vundeka-frontend-0.6.4-alpha.1.patch


# Apply 0.6.5 standard library starter
cat releases/vundeka-frontend-0.6.5-alpha.1.patch.gz.b64.part-* \
  | base64 -d > /tmp/vundeka-frontend-0.6.5-alpha.1.patch.gz
echo "53ab7fc276b89279ad9543cff4af03b7cc46b3c2e01d4416c56f34d617822926  /tmp/vundeka-frontend-0.6.5-alpha.1.patch.gz" \
  | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.6.5-alpha.1.patch.gz > /tmp/vundeka-frontend-0.6.5-alpha.1.patch
patch --directory=/tmp/vundeka-source -p1 < /tmp/vundeka-frontend-0.6.5-alpha.1.patch


# Apply 0.6.6 function/value modules and Standard Library imports
cat releases/vundeka-frontend-0.6.6-alpha.1.patch.gz.b64.part-* \
  | base64 -d > /tmp/vundeka-frontend-0.6.6-alpha.1.patch.gz
echo "e1cc529d5f29fece3fee4de0b5b152d6692ea4f3c29fb1bda2a6310444931f09  /tmp/vundeka-frontend-0.6.6-alpha.1.patch.gz" \
  | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.6.6-alpha.1.patch.gz > /tmp/vundeka-frontend-0.6.6-alpha.1.patch
patch --directory=/tmp/vundeka-source -p1 < /tmp/vundeka-frontend-0.6.6-alpha.1.patch


# Apply 0.6.7 official UI library
cat releases/vundeka-frontend-0.6.7-alpha.1.patch.gz.b64.part-* \
  | base64 -d > /tmp/vundeka-frontend-0.6.7-alpha.1.patch.gz
echo "98517205f5219e30047d320fd269009f6b61963fe842072fc4000c05e1e171fc  /tmp/vundeka-frontend-0.6.7-alpha.1.patch.gz" \
  | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.6.7-alpha.1.patch.gz > /tmp/vundeka-frontend-0.6.7-alpha.1.patch
patch --directory=/tmp/vundeka-source -p1 < /tmp/vundeka-frontend-0.6.7-alpha.1.patch


# Apply 0.6.8 Forms Library
cat releases/vundeka-frontend-0.6.8-alpha.1.patch.gz.b64.part-* \
  | base64 -d > /tmp/vundeka-frontend-0.6.8-alpha.1.patch.gz
echo "$(cut -d' ' -f1 releases/vundeka-frontend-0.6.8-alpha.1.patch.gz.SHA256)  /tmp/vundeka-frontend-0.6.8-alpha.1.patch.gz" \
  | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.6.8-alpha.1.patch.gz > /tmp/vundeka-frontend-0.6.8-alpha.1.patch
patch --directory=/tmp/vundeka-source -p1 < /tmp/vundeka-frontend-0.6.8-alpha.1.patch


# Apply 0.6.9 backend/API integration
cat releases/vundeka-frontend-0.6.9-alpha.1.patch.gz.b64.part-* \
  | base64 -d > /tmp/vundeka-frontend-0.6.9-alpha.1.patch.gz
echo "$(cut -d' ' -f1 releases/vundeka-frontend-0.6.9-alpha.1.patch.gz.SHA256)  /tmp/vundeka-frontend-0.6.9-alpha.1.patch.gz" \
  | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.6.9-alpha.1.patch.gz > /tmp/vundeka-frontend-0.6.9-alpha.1.patch
patch --directory=/tmp/vundeka-source -p1 < /tmp/vundeka-frontend-0.6.9-alpha.1.patch

# Apply 0.7.0 authentication and application data layer
cat releases/vundeka-frontend-0.7.0-alpha.1.patch.gz.b64.part-* \
  | base64 -d > /tmp/vundeka-frontend-0.7.0-alpha.1.patch.gz
echo "$(cut -d' ' -f1 releases/vundeka-frontend-0.7.0-alpha.1.patch.gz.SHA256)  /tmp/vundeka-frontend-0.7.0-alpha.1.patch.gz" \
  | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.7.0-alpha.1.patch.gz > /tmp/vundeka-frontend-0.7.0-alpha.1.patch
patch --directory=/tmp/vundeka-source -p1 < /tmp/vundeka-frontend-0.7.0-alpha.1.patch

# Apply 0.7.1 developer experience and language integration
cat releases/vundeka-frontend-0.7.1-alpha.1.patch.gz.b64.part-* | base64 -d > /tmp/vundeka-frontend-0.7.1-alpha.1.patch.gz
echo "$(cut -d' ' -f1 releases/vundeka-frontend-0.7.1-alpha.1.patch.gz.SHA256)  /tmp/vundeka-frontend-0.7.1-alpha.1.patch.gz" | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.7.1-alpha.1.patch.gz > /tmp/vundeka-frontend-0.7.1-alpha.1.patch
patch --directory=/tmp/vundeka-source -p1 < /tmp/vundeka-frontend-0.7.1-alpha.1.patch

# Apply 0.8.0 local Vundeka source package manager
cat releases/vundeka-frontend-0.8.0-alpha.1.patch.gz.b64.part-* | base64 -d > /tmp/vundeka-frontend-0.8.0-alpha.1.patch.gz
echo "$(cut -d' ' -f1 releases/vundeka-frontend-0.8.0-alpha.1.patch.gz.SHA256)  /tmp/vundeka-frontend-0.8.0-alpha.1.patch.gz" | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.8.0-alpha.1.patch.gz > /tmp/vundeka-frontend-0.8.0-alpha.1.patch
patch --directory=/tmp/vundeka-source -p1 < /tmp/vundeka-frontend-0.8.0-alpha.1.patch

# Apply 0.8.1 registry architecture and API contracts
cat releases/vundeka-frontend-0.8.1-alpha.1.patch.gz.b64.part-* | base64 -d > /tmp/vundeka-frontend-0.8.1-alpha.1.patch.gz
echo "$(cut -d' ' -f1 releases/vundeka-frontend-0.8.1-alpha.1.patch.gz.SHA256)  /tmp/vundeka-frontend-0.8.1-alpha.1.patch.gz" | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.8.1-alpha.1.patch.gz > /tmp/vundeka-frontend-0.8.1-alpha.1.patch
patch --directory=/tmp/vundeka-source/vundeka-prototype -p1 < /tmp/vundeka-frontend-0.8.1-alpha.1.patch

# Apply 0.8.2 registry identity and publisher service
cat releases/vundeka-frontend-0.8.2-alpha.1.patch.gz.b64.part-* | base64 -d > /tmp/vundeka-frontend-0.8.2-alpha.1.patch.gz
echo "$(cut -d' ' -f1 releases/vundeka-frontend-0.8.2-alpha.1.patch.gz.SHA256)  /tmp/vundeka-frontend-0.8.2-alpha.1.patch.gz" | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.8.2-alpha.1.patch.gz > /tmp/vundeka-frontend-0.8.2-alpha.1.patch
patch --directory=/tmp/vundeka-source/vundeka-prototype -p1 < /tmp/vundeka-frontend-0.8.2-alpha.1.patch

# Apply 0.8.3 registry authentication and API service
cat releases/vundeka-frontend-0.8.3-alpha.1.patch.gz.b64.part-* | base64 -d > /tmp/vundeka-frontend-0.8.3-alpha.1.patch.gz
echo "$(cut -d' ' -f1 releases/vundeka-frontend-0.8.3-alpha.1.patch.gz.SHA256)  /tmp/vundeka-frontend-0.8.3-alpha.1.patch.gz" | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.8.3-alpha.1.patch.gz > /tmp/vundeka-frontend-0.8.3-alpha.1.patch
patch --directory=/tmp/vundeka-source/vundeka-prototype -p1 < /tmp/vundeka-frontend-0.8.3-alpha.1.patch

# Apply 0.8.4 secure package publishing and upload pipeline
cat releases/vundeka-frontend-0.8.4-alpha.1.patch.gz.b64.part-* | base64 -d > /tmp/vundeka-frontend-0.8.4-alpha.1.patch.gz
echo "$(cut -d' ' -f1 releases/vundeka-frontend-0.8.4-alpha.1.patch.gz.SHA256)  /tmp/vundeka-frontend-0.8.4-alpha.1.patch.gz" | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.8.4-alpha.1.patch.gz > /tmp/vundeka-frontend-0.8.4-alpha.1.patch
patch --directory=/tmp/vundeka-source/vundeka-prototype -p1 < /tmp/vundeka-frontend-0.8.4-alpha.1.patch

# Apply 0.8.5 package discovery and registry metadata
cat releases/vundeka-frontend-0.8.5-alpha.1.patch.gz.b64.part-* | base64 -d > /tmp/vundeka-frontend-0.8.5-alpha.1.patch.gz
echo "$(cut -d' ' -f1 releases/vundeka-frontend-0.8.5-alpha.1.patch.gz.SHA256)  /tmp/vundeka-frontend-0.8.5-alpha.1.patch.gz" | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.8.5-alpha.1.patch.gz > /tmp/vundeka-frontend-0.8.5-alpha.1.patch
patch --directory=/tmp/vundeka-source/vundeka-prototype -p1 < /tmp/vundeka-frontend-0.8.5-alpha.1.patch
cd /tmp/vundeka-source/vundeka-prototype
```

## Requirements

- Node.js 20+
- Python 3.10+ only for the FastAPI example

## Verify

```bash
npm test
node --test packages/std/test/std.test.mjs
npm run vundeka:check:website
npm run vundeka:build:website
npm run vundeka:check:modules
npm run vundeka:build:modules
npm run vundeka:check:std
npm run vundeka:build:std
node --check /tmp/vundeka-std-demo.js
npm run vundeka:check:ui
npm run vundeka:check:forms
npm run vundeka:build:forms
npm run vundeka:check:network
npm run vundeka:check:api
npm run vundeka:check:types
npm run vundeka:check:config
npm run vundeka:check:language
npm run vundeka:build:auth-data
npm run vundeka:test:packages
npm run vundeka:test:registry-identity
npm run vundeka:check:registry-api
npm run vundeka:test:registry
npm run vundeka:check:registry-publish
npm run vundeka:test:registry-publish
npm run vundeka:check:registry-catalog
npm run vundeka:test:registry-catalog
node --test tests/registry-contract.test.js
npm run vundeka:check:auth
node --test tests/auth.test.js tests/data.test.js
npm run vundeka:test:python
node --test tests/http.test.js
node --test tests/backend-integration.test.js
node --test tests/forms-library.test.js
node --check packages/forms/index.js
node --check packages/ui/index.js
node --check examples/ui-library/main.js
npm run paxi:check
```

## Project status

This is an alpha prototype, not a stable production release. The 0.8.5 source chain includes the compiler, local module system, Standard Library, official UI and Forms Libraries, typed HTTP/API client, provider-neutral authentication and application data packages, curated `.vdk` integration for Auth/Data/Supabase/Config, public build-time configuration, the local Vundeka source package manager with deterministic integrity lockfiles, the registry identity and publisher domain core, RS256/JWKS identity verification, a protected HTTP API and asynchronous PostgreSQL adapter, secure package publishing and immutable digest-addressed artifacts, public package search and metadata/version discovery, the optional Supabase bridge, and Node/Python backend examples. CI restores the complete versioned source chain and verifies automated tests, types, backend integration, examples, generated JavaScript and legacy PAXI compatibility. Real-browser visual regression testing and live external Supabase project verification remain outstanding.

See [the package manager guide](docs/PACKAGES-0.8.0.md), [the Developer Experience guide](docs/DEVELOPER-EXPERIENCE-0.7.1.md), [the Auth and Data contract](docs/AUTH-DATA-0.7.0.md), [the backend integration guide](docs/BACKEND-INTEGRATION-0.6.9.md), [the UI library guide](docs/UI-LIBRARY.md), [the Forms Library guide](docs/FORMS-LIBRARY.md), [the module guide](docs/MODULES.md), [the standard-library guide](docs/STANDARD-LIBRARY-0.6.5.md) and [the library architecture](docs/LIBRARY-ARCHITECTURE.md) for current scope and limitations.


### 0.6.6 — function/value modules and Standard Library imports

- Local .vdk/.paxi modules can export components, named functions and constants.
- Vundeka source can import curated functions from @vundeka/std and its documented submodules.
- The compiler validates known namespace members, function arity, duplicate declarations and constant declaration order.
- The development server serves the Standard Library runtime modules used by generated imports.
- Function bodies remain intentionally limited to one return expression. Arbitrary JavaScript packages, package installation, lockfiles and remote registries are not included.

See the 0.6.6 module guide and Standard Library reference.


## 0.10.1-alpha.7 — Editable compiler source

The compiler, Node project compiler and CLI now have canonical editable source under packages/compiler/ and packages/cli/. Required compiler dependencies and runnable language examples are also tracked directly. The historical compressed release chain remains available under releases/ for reproducibility; see [the source restoration report](docs/COMPILER-SOURCE-RESTORATION-0.10.1-alpha.7.md).


## 0.10.1-alpha.8 — Compiler diagnostics integration

- Lexer and parser failures now carry the stable `VDKC` diagnostic identifier alongside their legacy `PAXI` code.
- Semantic analysis and module resolution emit the same structured diagnostic contract with source filenames, offsets, ranges and line/column locations when source is available.
- Stable mappings cover unexpected tokens, expected tokens, invalid expressions, unknown identifiers, duplicate declarations, unresolved modules, missing exports, type mismatches, invalid components and invalid control flow.
- The CLI prints the stable code, source excerpt, caret and legacy code.
- Existing `.code` values remain the legacy identifiers during migration; `.diagnosticCode` and `.diagnostic.code` expose the stable identifiers.
- End-to-end regression tests cover lexer, parser, semantic, module resolver and CLI diagnostics.

See [the compiler diagnostics integration contract](docs/COMPILER-DIAGNOSTICS-INTEGRATION-0.10.1-alpha.8.md).


## 0.10.2-alpha.4 — SSR, hydration and dependency-aware incremental compilation

The frontend runtime provides synchronous and async server rendering, bounded HTML-safe hydration-data transfer, and recoverable DOM hydration with nested mismatch diagnostics. The project compiler now combines persistent parser caching with dependency-aware per-module generated-declaration caching. Module artifacts are keyed by linked declarations, compiler options, compiler ABI and recursive dependency fingerprints; changes invalidate the affected module and its dependants while unrelated module artifacts remain reusable. Clean-build equivalence and dependency invalidation are covered by regression tests. HMR remains application-entry replacement rather than component-level hot replacement. See [SSR, Hydration and Dependency-aware Incremental Compilation](docs/SSR-HYDRATION-INCREMENTAL-0.10.2-alpha.3.md).

## 0.10.2-alpha.2 — Dependency-aware WebSocket HMR

- The project compiler exposes a direct source dependency graph for the app entry and resolved local `.vdk` / `.paxi` modules.
- Production build metadata and build results carry this graph so the development server can determine which modules and importers are affected by a change.
- HMR now uses a bounded WebSocket transport at `/__vundeka/ws`, with loopback Host/Origin validation, masked-frame validation, size limits, client caps and reconnecting browser client.
- JavaScript HMR messages include changed modules and their transitive importers; CSS changes remain in-place updates and non-module project changes trigger a full reload.

This HMR release still refreshes the bundled app entry to apply code changes; it does not claim per-module execution or arbitrary framework-level state preservation. See [the WebSocket HMR guide](docs/WEBSOCKET-HMR-0.10.2-alpha.2.md).


## Compiler source milestone — 0.10.3-alpha.4.1

The static type system now supports structural object annotations on application state, including nested records. Required declared properties are checked recursively against object-literal initial values; additional properties are permitted using structural assignability. Supported property types are `string`, `number`, `boolean`, and nested object records. Existing primitive annotations and untyped state declarations remain compatible. Array element types, unions, nullable types, optional properties and cross-module structural declarations remain future work. See [Structural Object State Types](docs/STATIC-TYPE-SYSTEM-0.10.3-alpha.4.1.md).


## Active compiler source milestone — 0.10.3-alpha.5

Structural object types now apply consistently to application state, custom-component props, and function parameters and return values. The compiler checks nested required properties recursively, accepts additional properties under structural width-subtyping, validates typed values passed through nested custom components and local function calls, and verifies annotated function return expressions. Type annotations remain compile-time metadata and are erased from generated JavaScript. The parser rejects type annotations nested beyond 32 object levels with a source diagnostic instead of continuing recursive descent. Arrays, unions, nullable and optional properties, generics, and cross-module structural type declarations remain outside this milestone. See [Structural Signatures and Bounded Type Parsing](docs/STATIC-TYPE-SYSTEM-0.10.3-alpha.5.md).


## Active compiler source milestone — 0.10.3-alpha.6

The static type system now supports array annotations (`string[]`), union annotations (`string | number`), nullable unions (`string | null`), grouped union element types (`(string | number)[]`), and optional structural record properties (`nickname?: string`). These forms work across application state, custom-component props, and local function parameters and return values.

Array literal inference recursively checks element types. Empty arrays are assignable to a typed collection because they contain no conflicting element values. Union assignability checks every member of an inferred union against the declared union. Optional properties may be absent; if supplied, their values must match the declared type. Required properties remain required, and structural width-subtyping continues to permit additional properties.

Type annotations remain compile-time metadata and are erased from generated JavaScript. This milestone does not add indexed array access, generic collections, tuple types, discriminated control-flow narrowing, runtime schema validation, or cross-module type declarations. See [Collection, Union and Optional Types](docs/STATIC-TYPE-SYSTEM-0.10.3-alpha.6.md).


Collection loops infer item types from declared array states and typed array component props. For inferred object collections, only compatible properties shared by all items are considered safe. See [Collection, Union and Optional Types](docs/STATIC-TYPE-SYSTEM-0.10.3-alpha.6.md).


## Active compiler source milestone — 0.10.3-alpha.7

The type checker supports explicit type guards using `if value is Type { ... } else { ... }`. Within the guarded branch, union and nullable values are narrowed to compatible members; the alternate branch excludes those members. Narrowing is branch-local and does not change the declared type.

The compiler emits runtime predicates for supported primitive, nullable, union, array and structural-object types. A guarded value is evaluated once. Structural predicates inspect own data-property descriptors and reject accessor properties; reflective exceptions fail the guard. These checks do not establish trust or replace validation of untrusted external data. See [Union Type Narrowing](docs/TYPE-NARROWING-0.10.3-alpha.7.md).


## Active compiler source milestone — 0.10.3-alpha.8: agent and tool declaration contracts

The compiler now parses first-class `tool` and `agent` declarations and statically validates typed inputs/outputs, tool references, scoped capabilities, logical model-profile names, memory scopes and bounded execution limits. Write-effect tools must explicitly require approval. These declarations are metadata contracts only: they do not invoke models, execute tools, grant capabilities or provide an agent runtime. See [Agent-Native Language Model](docs/AGENT-NATIVE-LANGUAGE-DESIGN.md).


## Agent runtime foundation — capability policy alpha 1

The new `@vundeka/agent` package provides a pure authorization decision function for proposed tool calls. It requires exact-scope host grants and principal grants, checks tenant and resource boundaries, denies wildcard grants, and returns an approval-required decision for write tools. It does not authenticate users, fetch grants, execute tools, invoke models or consume approvals. See [Agent Capability Policy](docs/AGENT-CAPABILITY-POLICY-ALPHA-1.md).


The `@vundeka/agent` package also provides a closure-backed host tool-binding registry. It resolves only explicitly registered logical binding IDs to trusted server-side handler functions; resolution does not execute handlers or grant capabilities. See [Host Tool Bindings](docs/AGENT-HOST-TOOL-BINDINGS-ALPHA-1.md).


## Agent runtime milestone — bounded turn execution alpha 1

The `@vundeka/agent` package now includes a provider-neutral `runAgentTurn()` execution loop with typed input/tool/output normalization, per-call capability authorization, trusted host binding resolution, step/time/output limits, cancellation and redacted trace events. It supports turn-scoped memory only. Write tools stop at approval-required; persistent memory, provider implementations and a process sandbox remain unimplemented. See [Bounded Agent Runtime](docs/AGENT-BOUNDED-RUNTIME-ALPHA-1.md).


## Developer tooling — alpha 16

The CLI exposes `node packages/cli/index.mjs language-server` for LSP diagnostics, completion, navigation and hover. The server now uses project-aware compiler diagnostics and unsaved open-file overlays. Production bundles emit external JavaScript source maps, but these maps still do not compose generated code back to every original `.vdk` source span; see [Editor Tooling](docs/EDITOR-TOOLING-0.10.3-alpha.16.md) and [Project-Aware Language Server](docs/PROJECT-AWARE-LANGUAGE-SERVER-0.1.0-alpha.2.md).



## Platform hardening continuation — registry and agent authority

The registry infrastructure now includes a provenance-enforced service layer: exact package-scoped publisher authorization, idempotent reservations, archive path validation, independently computed artifact digests, mandatory Ed25519 provenance verification, immutable content-addressed storage, retry-safe completion and verified downloads. See [Registry Service Security](infrastructure/registry/SECURITY.md). The service is adapter-driven and is not yet a deployed HTTP registry.

The agent package now includes a trusted host boundary that verifies short-lived Ed25519 principal tokens, loads grants from authoritative stores, persists write approvals, prevents self/cross-tenant approval, and permits one-time execution only when the exact action fingerprint matches and current grants still authorize it. The production approval store must provide transactional single-use consumption; see [Agent Bounded Runtime](docs/AGENT-BOUNDED-RUNTIME-ALPHA-1.md).

The static checker now rejects ill-typed logical/comparison operands and object literals with unknown property types instead of inferring unsafe partial types.


## Native targets and editor tooling

A shared Vundeka application now lives in `platforms/shared` and is compiled as the input for both native shells. `platforms/mobile` provides Capacitor Android/iOS packaging and explicitly injected camera/local-notification adapters; `platforms/desktop` provides a Tauri Windows/macOS/Linux shell with a minimal app-info command and default-deny native permissions. The compiler CI builds the shared Vundeka app. Native SDK builds, signed release artifacts and physical-device/emulator verification remain required before publishing mobile or desktop binaries.

The Language Server now compiles the declared project entry against unsaved buffers for open files, publishes diagnostics to the owning document, and supports definition/reference/hover across currently open relative named imports. Completion includes exported declarations from open project files and imported aliases. Alpha3 adds conservative rename for unambiguous top-level functions/components and named-import aliases, plus hovers for declared function/component/tool/agent signatures, typed parameters and explicitly typed app state. Rename rejects shadowed or colliding names and uses compiler lexer tokens so strings/comments are not edited. The LSP still lacks general expression-type inference, rename across unopened files, formatting, code actions, debugger support and full `.vdk` source-map composition. See [Safe Rename and Type Hovers](docs/LSP-SAFE-RENAME-TYPE-HOVERS-0.1.0-alpha.3.md) for the exact supported symbol classes and safety boundaries.


The registry hardening work now also includes a Fetch-compatible `/v1` API handler, trusted edge rate limiting, safe SQL migration loading, a transactional PostgreSQL metadata repository, immutable version-row triggers, expiring reservations, S3-compatible encrypted content-addressed storage and a digest-pinned isolated OCI archive validator. The API is still an alpha assembly layer: production identity-provider wiring, real PostgreSQL/Redis/S3 concurrency and failover tests, KMS/HSM key lifecycle and deployment operations are not yet complete.
