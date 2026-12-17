# Vundeka 0.10.1-alpha.13 — Production Build and Runtime Packaging

## Scope

This milestone changes \`vundeka build\` from a source-to-JavaScript-file command into a project build that emits a static-host-ready, local ES module distribution. It resolves the default runtime imports, copies the runtime modules and assets required by the generated application, preserves project HTML and copies files from \`public/\`.

The output is a deterministic ESM directory. It is **not** a single-file bundle, minified distribution, tree-shaken bundle or SSR build. The tool adds no third-party bundler dependency.

## Command

From a Vundeka project root:

\`\`\`sh
vundeka build
vundeka build src/main.vdk --out dist
vundeka build --vundeka-env-file .env.production
\`\`\`

When no entry is passed, the CLI uses \`vundeka.json\`'s \`entry\`. The default output directory is \`dist/\`. The \`--out\` value is a directory, not a JavaScript filename.

## Output layout

A frontend-targeted project is emitted in this shape:

\`\`\`text
dist/
  index.html
  package.json
  .vundeka-build.json
  src/
    main.js
    vundeka.config.js       # only when publicEnv is configured
  packages/
    frontend/src/           # frontend runtime JavaScript and ui.css
    state/                  # when generated code imports state
    http/                   # when generated code imports HTTP
    std/                    # when generated code imports standard-library modules
    config/                 # when generated code imports the config adapter
  public/                   # copied from the project's public/ directory
\`\`\`

The emitted entry uses relative module paths, so the static site can be hosted from a subdirectory. The frontend stylesheet is linked from the generated HTML when the bundled frontend runtime is selected. Existing project \`index.html\` content is retained; the generated module entry is normalized to \`./src/main.js\`. Files in \`public/\` are copied without transformation and can be referenced from the HTML by relative paths.

## Runtime resolution and compatibility

The compiler now accepts \`compiler.curatedRuntimeBase\` as the base path for curated runtime adapters. The production build sets this to \`../packages\`, matching the emitted application entry under \`dist/src/\`.

The compatibility matrix at \`packages/compiler/runtime-compatibility.json\` is authoritative for this release:

| Track | Compiler | Runtime |
|---|---|---|
| Vundeka compiler | 0.10.1-alpha.13 | — |
| Frontend | 0.10.1-alpha.13 | @vundeka/frontend 0.10.1-alpha.6 |
| Legacy | 0.10.1-alpha.13 | @vundeka/ui source-managed |

The root package and compiler package versions must agree with the matrix. The frontend package name/version and its public entry and stylesheet must also match the matrix. A mismatch fails the build with a specific message rather than generating output against an unverified runtime.

Only runtime modules referenced by compiler-generated imports are copied. The build fails when a generated import points to a runtime package that is not present in the checkout.

A project may set \`runtime.import\` to a custom module specifier. This is treated as an external runtime supplied by the application/deployment environment; Vundeka does not copy or verify that custom runtime and does not automatically link its stylesheet.

## Safety and repeatability

- The output path must remain inside the project root and cannot be the project root, \`.git\` or \`node_modules\`.
- A non-empty output directory is replaced only when it contains a valid Vundeka build ownership marker. Arbitrary user files are not silently deleted.
- Files are prepared in a staging directory before the build replaces the previous managed output.
- Public browser configuration continues to use the manifest \`publicEnv\` allow-list. Secret-looking variable names are rejected; server secrets must not be placed in browser configuration.
- The build marker records compiler/runtime versions, the selected target, the entry file and the generated file list. No timestamp or machine-specific path is included, keeping generated metadata reproducible.
- Runtime file copying is deterministic and excludes test directories and package development metadata.

## Deliberate limitations

This is the first production packaging milestone, not the final production toolchain. It does not yet provide code splitting, minification, dead-code elimination, source-map generation, arbitrary npm dependencies, a full CSS pipeline, a production asset fingerprinting strategy, SSR, hydration, development-server HMR, or deployment-provider integration. Custom runtime aliases remain external dependencies. Those capabilities are separate roadmap work and must be introduced with compatibility tests and reproducible outputs.

The compiler still supports source modules and the curated standard-library/runtime imports implemented in the current release. A module may compile successfully yet fail packaging if its referenced runtime package is absent; the build now reports that gap explicitly instead of emitting a broken directory.
