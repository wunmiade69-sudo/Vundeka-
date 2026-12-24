# Vundeka platform adapter contract — alpha 1

The platform package introduces one host-injected capability bridge for web, Android, iOS, Windows, macOS and Linux.

## Security contract

A target name does not grant device or operating-system access. Each application must declare exact scoped capabilities, and a trusted host must inject the matching adapter implementation. Calls to undeclared capabilities or capabilities without a host adapter fail closed.

The bridge copies and bounds JSON-compatible request and response data. It rejects accessors, sparse arrays, cycles, non-finite numbers, unsupported prototypes and prototype-pollution property names. Adapters receive the target, capability and optional AbortSignal. Host implementations must honor cancellation where the underlying native API supports it.

## Current scope

This package is a portable adapter contract. It is not an Android APK builder, iOS application packager, Tauri/Electron desktop packager, native UI renderer or permission-prompt implementation. Those targets still require maintained host projects, signing/release pipelines, lifecycle adapters and device/emulator integration tests.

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
