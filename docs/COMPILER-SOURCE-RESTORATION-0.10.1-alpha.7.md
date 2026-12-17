# Vundeka Compiler Source Restoration — 0.10.1-alpha.7

## Outcome

The compiler and command-line tool are now stored as directly editable source in the repository. The canonical source locations are:

- packages/compiler/src/lexer.js — tokenizer and lexical errors.
- packages/compiler/src/parser.js — Vundeka/PAXI syntax parser and module parser.
- packages/compiler/src/semantic.js — component, state, import and action validation.
- packages/compiler/src/codegen.js — JavaScript runtime code generation.
- packages/compiler/index.js — portable compiler API.
- packages/compiler/node.js — Node.js project compiler, module graph and package resolution.
- packages/cli/index.mjs — vundeka / legacy paxi command-line interface.

The CLI dependencies needed for project compilation are restored under packages/core, packages/manager, packages/config and packages/std. Runnable language examples and their compiler/package tests are tracked directly.

## Reproducibility and compatibility

The original compressed 0.6.1–0.8.5 source chain and the 0.10.0 integration patch remain under releases/ as immutable historical build inputs. They are retained for provenance and independent restoration checks; they are no longer the only place the compiler source exists.

This is a source-layout restoration, not a language syntax change. Existing .vdk and .paxi compilation behavior, module resolution rules, package manager contracts and runtime selection remain unchanged.

## Verification

From the repository root:

~~~sh
npm test
node packages/cli/index.mjs --help
npm run vundeka:check:modules
npm run vundeka:check:std
cd examples/auth-data && node ../../packages/cli/index.mjs check
~~~

The compiler source CI runs these checks directly against the committed files. The separate frontend CI continues to validate the source-first runtime in frontend/.

## Explicit next step

The restored parser, semantic analyzer, project resolver and CLI still preserve their historical diagnostic payloads for compatibility. The next compiler integration milestone should migrate those call sites to the stable VDKC diagnostic contract introduced in 0.10.1-alpha.6, while keeping the legacy error fields available during the transition.
