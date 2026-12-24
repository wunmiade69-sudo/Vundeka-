# Vundeka native mobile shell

The mobile target packages the Vundeka production web bundle in native Android and iOS shells using Capacitor. This is a native application container with OS-managed plugins; it is not a separate native-widget renderer.

## Build

From the repository root, build the Vundeka app first:

```sh
npm ci
npm run build
cd platforms/mobile
npm install
npm run build:web
npx cap add android   # once per checkout
npx cap add ios       # once per checkout, macOS/Xcode only
npm run sync
npx cap open android
npx cap open ios
```

Android builds require the Android SDK/Gradle toolchain. iOS builds require macOS, Xcode and Apple signing configuration. Do not commit signing certificates, keystores, provisioning profiles or API secrets.

## Capability bridge

`src/platform-adapters.js` exposes only explicitly supplied Capacitor plugins: camera capture and local notifications. Callers must pass the returned adapter map to `createPlatformHost()` with matching exact capabilities. Camera and notification permissions are requested by the OS plugin at the point of use. No broad filesystem or arbitrary native command bridge is exposed.

The adapter validates payloads and returned URI schemes. Native release builds still require physical-device permission, lifecycle, offline, deep-link and signing tests on both operating systems.
