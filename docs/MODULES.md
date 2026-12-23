# Vundeka modules and imports — 0.6.6 alpha

Vundeka 0.6.4 introduced local source modules for reusable components. Vundeka 0.6.6 extends that system with exported functions, constants and a curated compiler mapping for the Standard Library. This remains a controlled module system, not a general JavaScript loader or public package manager.

## Standard-library imports

    import UI from "vundeka/ui"
    import { formatCurrency, clamp } from "@vundeka/std/number"
    import { slugify } from "@vundeka/std/string"

    app Storefront {
      state price = 125000
      page Home("/") {
        heading(formatCurrency(clamp(price, 0, 1000000), "NGN"), level: 1)
        text(slugify("Ẹ kú iṣẹ́ — build with Vundeka"))
      }
    }

The package root exposes the string, number, array, object, json, result and date namespaces. A root import can be written as:

    import { number, string } from "@vundeka/std"

The supported specifiers are exactly @vundeka/std and its documented /string, /number, /array, /object, /json, /result and /date subpaths. The root exposes namespaces; a submodule exposes its documented named functions. Unknown subpaths, namespace members and invalid known function arities are compile-time errors.

## Local source-module exports

    import { formatCurrency } from "@vundeka/std/number"

    export const DEFAULT_CURRENCY = "NGN"

    export function formatPrice(value, currency) {
      return formatCurrency(value, currency)
    }

    export component PriceCard(title, price) {
      card {
        heading(title, level: 2)
        text(formatPrice(price, DEFAULT_CURRENCY))
      }
    }

Applications can import these declarations:

    import { DEFAULT_CURRENCY, formatPrice, PriceCard as Card } from "./lib/money.vdk"

    app Store {
      state amount = 125000
      page Home {
        Card("Starter", amount)
        text(formatPrice(amount, DEFAULT_CURRENCY))
      }
    }

Declarations without export remain private to their module. Components, functions and constants use named imports; aliases use as.

## Function and constant grammar

- A function has named parameters, an optional return annotation and a block body.
- Function blocks support multiple statements, `let` and `const` locals, expression statements, `return`, and nested `if/else` blocks.
- Local declarations require a semicolon. Return statements may omit a trailing semicolon before the next statement or closing block.
- Local variable annotations are checked against inferred initializer types. Function return annotations are checked against inferred return expressions.
- Branches have independent local scopes; declarations inside a branch do not escape that branch. Duplicate declarations in the same function scope are rejected.
- A constant uses const NAME = expression and can be exported with export const.
- Current expressions include supported literals, arrays, object records, identifiers, safe property access and function calls.
- Arithmetic, comparison, equality and logical operators are supported with precedence-aware parsing and static operand validation. Parenthesized expressions and unary `!` / `-` are supported.
- Assignment statements can reassign only function-local `let` bindings. Parameters and `const` locals are immutable; assignment values are checked against the local's inferred or declared type.
- Bounded `for item in values { ... }` loops iterate over statically known array values. Nested and sequential loops share a 100,000-iteration budget per function invocation.
- `async function` declarations compile to JavaScript async functions. Calls have an internal `Promise<T>` type, and `await` unwraps that type inside async functions.
- `await` outside an async function and awaiting a known non-promise expression are compile-time errors. Promise rejections propagate naturally through the returned promise; Vundeka does not silently catch them.
- Async functions can be exported from local source modules and awaited by importing modules.
- `while booleanExpression { ... }` loops are supported. `break` and `continue` are valid only inside a loop.
- `for` and `while` loops share one 100,000-iteration budget per function invocation; exceeding it throws a `RangeError`.
- Functions with an explicit return type must return a compatible value on every statically provable control-flow path. A `while` or `for` loop is not assumed to execute.
- Lambdas and closures are not yet implemented in function bodies.
- Constant initializers may reference constants declared earlier in the combined module graph. Forward/self references produce PAXI2090.
- Known local and standard-library function arities are checked; this is not a full static type system.
- Standard-library callbacks can receive a named Vundeka function reference; inline lambda/arrow syntax is not implemented.

## Resolution and linking

- Local specifiers begin with ./ or ../ and target .vdk or legacy .paxi files. Resolution is relative to the importing file and remains within the configured project root, including after symlink resolution.
- Only the exact built-in @vundeka/std root and documented subpaths are accepted as package-name imports.
- Default imports, wildcard imports, re-exports and dynamic imports are not supported.
- The resolver rejects missing files/exports, duplicate declarations, invalid aliases, unsupported packages, cycles and project-root escapes.
- Local source modules are flattened into deterministic JavaScript declarations. Standard-library imports remain ESM imports from shipped runtime modules.
- Filesystem resolution is in the Node-specific compileProject(entryFile, { rootDir }); the portable single-source compiler remains separately available.

## Manifest and CLI

    {
      "name": "storefront",
      "version": "0.1.0",
      "language": "vundeka",
      "entry": "src/main.vdk"
    }

    vundeka check
    vundeka build --out dist/main.js

No dependency installation or network fetching occurs during compilation. Legacy .paxi projects and paxi/ui / paxi/http aliases remain supported during migration.

## Diagnostics

- PAXI2080–PAXI2085: duplicate or invalid component/function/constant declarations.
- PAXI2086: attempted call of a non-function.
- PAXI2087: member-call target is not an imported Standard Library namespace.
- PAXI2088: requested namespace member is missing or not a function.
- PAXI2089: function call has the wrong argument count.
- PAXI2090: constant references itself or a later constant.
- PAXI3015–PAXI3016: unsupported Standard Library package or export kind.
- The 0.6.4 module diagnostics PAXI3001–PAXI3013 remain in effect.

## Explicitly out of scope

No arbitrary third-party packages, JS/TS imports, installed dependency directory, package manager, semver resolver, lockfile, registry, package publishing, remote fetching, build-time install scripts, native-mobile standard-library runtime or production bundler is included.
