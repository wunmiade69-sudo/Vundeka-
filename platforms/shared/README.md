# Shared native-shell Vundeka app

This is the source project compiled for both Capacitor mobile and Tauri desktop targets. Keep native-specific behavior behind the declared platform capability adapters; do not fork the application UI for each OS.

Build from this directory with `node ../../packages/cli/index.mjs build`. The output stays in this project’s `dist/` directory so the compiler's project-root output boundary remains enforced.
