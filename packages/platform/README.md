# Vundeka platform adapter contract — alpha 1

The platform package introduces one host-injected capability bridge for web, Android, iOS, Windows, macOS and Linux.

## Security contract

A target name does not grant device or operating-system access. Each application must declare exact scoped capabilities, and a trusted host must inject the matching adapter implementation. Calls to undeclared capabilities or capabilities without a host adapter fail closed.

The bridge copies and bounds JSON-compatible request and response data. It rejects accessors, sparse arrays, cycles, non-finite numbers, unsupported prototypes and prototype-pollution property names. Adapters receive the target, capability and optional AbortSignal. Host implementations must honor cancellation where the underlying native API supports it.

## Current scope

Native shell scaffolds now exist under `platforms/mobile` (Capacitor Android/iOS) and `platforms/desktop` (Tauri Windows/macOS/Linux). The mobile shell includes injected camera and local-notification adapters; the desktop shell exposes only a minimal app-info command. These are buildable host foundations, not a claim of production release readiness: generated Android/iOS projects, platform SDK builds, signing/notarization, native lifecycle coverage, permission-prompt testing and physical-device/emulator QA remain required.

## Example

\`\`\`js
import { createPlatformHost } from '@vundeka/platform';

const host = createPlatformHost({
  target: 'android',
  capabilities: ['device.camera'],
  adapters: {
    'device.camera': async (request, { signal }) => nativeCamera.capture(request, { signal })
  }
});
\`\`\`

Native shells must implement authentication, user consent, OS permission prompts and secure secret storage outside the language runtime. The agent model must never receive a native bridge or credential directly; application code must mediate every request through declared capabilities.
