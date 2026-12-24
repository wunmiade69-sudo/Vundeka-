# Vundeka native desktop shell

The desktop target uses Tauri 2 to package the Vundeka production bundle as native Windows, macOS and Linux applications. The default permission manifest grants only Tauri core defaults. No filesystem, shell, process, clipboard or arbitrary command permissions are enabled by default.

## Build

Install the Rust toolchain and the platform-specific Tauri prerequisites, then run:

```sh
cd platforms/desktop
npm install
npm run dev
npm run build
```

Release builds require platform signing/notarization and native QA. Do not add broad Tauri permissions to the default capability file. Add an exact permission only when a Vundeka platform capability has a reviewed native implementation.

## Host bridge

The initial Rust host exposes only `platform_info`. `src/platform-adapters.js` wraps that command as the exact `app.info.read` capability. This establishes a real native desktop shell without pretending that camera, filesystem or process execution support is already implemented.
