# Vundeka 0.10.1-alpha.14 — Production Bundling and CSS Pipeline

## Build contract

`vundeka build` compiles the Vundeka module graph, packages local runtime modules into a temporary build graph, and runs Rollup to produce a **single minified browser ES module**. Runtime modules and npm imports are bundled into that entry. Dynamic imports are inlined; this release does not split the application into multiple JavaScript chunks.

The default output is:

```text
dist/
  index.html
  package.json
  app.js                 # one minified ESM entry
  app.css                # extracted/minified CSS when styles are present
  assets/
    <name>-<hash>.<ext>  # imported CSS assets where applicable
  public/                # project public files, copied unchanged
  .vundeka-build.json
```

The output directory can be hosted as a static site, including from a subdirectory. The original project HTML is preserved and its application script is normalized to `./app.js`. The stylesheet link is added when Rollup emits CSS.

## npm dependencies

JavaScript packages may be imported from Vundeka source when the package is declared in the project's root `package.json` under `dependencies`, `devDependencies` or `optionalDependencies`, and installed in the project.

```json
{
  "name": "my-vundeka-app",
  "private": true,
  "type": "module",
  "dependencies": {
    "date-fns": "4.1.0"
  }
}
```

```vundeka
import UI from "vundeka/ui"
import { format } from "date-fns"

app Example {
  page Home {
    text(format(new Date(), "yyyy-MM-dd"))
  }
}
```

Named and default imports are supported. Default imports are generated as JavaScript default imports; named imports retain their imported names and aliases. The compiler treats third-party callable bindings as opaque functions with a broad argument-count allowance. It does not yet have npm package type declarations, full static type inference for JavaScript packages, or a component-renderer interop contract. Uppercase imported aliases, commonly used for Vundeka components, are rejected for npm modules in this release. Use npm packages for lower-case utility/function APIs.

The project remains responsible for installing npm dependencies before build. Vundeka does not run npm lifecycle scripts or silently install dependencies during compilation. Unresolved dependencies, undeclared packages and Node built-ins produce clear diagnostics. Packages that require Node-only APIs or browser-incompatible native bindings cannot be used in a browser bundle.

Vundeka's existing local `file:` source-package manager remains separate; it is not replaced by the npm resolver.

## CSS and asset pipeline

The production pipeline includes:

- CSS imported by JavaScript packages and the Vundeka frontend runtime.
- Chained CSS `@import` processing and CSS URL resolution.
- CSS extraction to `app.css`.
- CSS minification and Autoprefixer processing.
- Asset emission with content-hashed filenames for CSS-referenced assets.
- Rollup JavaScript tree-shaking and Terser minification.

The CSS processor can work with PostCSS syntax and optional preprocessors supported by its plugin ecosystem. Sass, Less or Stylus source requires the corresponding preprocessor package to be installed in the application. This release does not promise a general-purpose CSS Modules API in Vundeka syntax or a complete project-wide styling language.

The project `public/` folder is copied unchanged. It is not passed through the CSS processor or fingerprinted. Existing manually authored HTML asset references remain the project author's responsibility.

## Runtime and compiler compatibility

The alpha14 compatibility matrix pins the compiler and source-first frontend runtime versions. Build-time runtime files are resolved locally, bundled, and then removed from the final deployment output. The compiler/runtime compatibility check remains mandatory.

The root build tooling requires **Node.js 22 or newer**, because the selected CSS processor release has that engine requirement. The runtime itself remains a separately versioned browser package.

## Security and determinism

- Only explicitly declared npm package dependencies are considered for browser bundling.
- Node built-ins are rejected for browser targets.
- The existing `publicEnv` allow-list and secret-looking key checks remain in force. Public values are embedded into the bundle, so they must never contain server secrets.
- Build output is staged before publishing and cannot overwrite an unowned directory or a directory containing unmanaged files.
- Minifier parallelism is capped at two workers.
- Bundled output and build metadata avoid machine-specific paths and timestamps.

For reproducible releases, commit the project's npm lockfile and use `npm ci` before building. The CLI does not install project dependencies automatically.

## Still separate milestones

This bundle milestone does **not** implement server-side rendering (SSR), hydration of server-rendered markup, or development-server hot module replacement (HMR). It also does not provide source maps, multi-chunk splitting, a first-party npm registry, browser-compatible adapters for Node-only packages, or a complete CSS Modules compiler contract. These must be developed and tested as explicit follow-up milestones.
