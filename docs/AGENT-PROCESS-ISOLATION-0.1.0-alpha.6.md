# Agent Process Tool Isolation — Alpha 6

The agent package now provides `createProcessToolHandler()`, which executes a trusted host-tool module export in a fresh Node child process. Use the returned function as a handler in `createToolBindingRegistry()`.

## Enforced controls

- A fresh OS process is created for each tool invocation; it does not share the host process heap.
- Only JSON-serialized input and a reduced context (agent name, tool name, principal and resource) cross IPC. The host AbortSignal and handler functions are not transferred.
- The child environment is allowlisted: PATH and NODE_ENV only by default. Additional environment variables must be explicitly supplied by trusted host configuration.
- A V8 old-space ceiling is set with --max-old-space-size. This is a heap limit, not a total RSS or cgroup memory limit.
- Parent-side input/output byte limits and wall-clock timeout are enforced. Timeout and host cancellation terminate the child with SIGKILL.
- Worker errors are redacted; results cross the boundary as JSON only.

## Critical security boundary

**This is process separation, not a hostile-code sandbox.** A child running under the same OS account can still access files and network resources permitted to that account and can inherit ambient OS privileges. The V8 heap cap does not bound native allocations or total resident memory. The module path and exported handler are trusted host configuration, never model-controlled input.

Do not execute untrusted agent-authored code with this adapter alone. Production hostile-code execution still requires an OS/container sandbox with a dedicated unprivileged identity, read-only/minimal filesystem, no ambient secrets, network egress policy, syscall restrictions, cgroup CPU/memory/PID limits and an independently reviewed runtime image. Those controls are not implemented by this package.

## Usage

```js
import { createToolBindingRegistry } from '@vundeka/agent';
import { createProcessToolHandler } from '@vundeka/agent/process-runner';

const registry = createToolBindingRegistry([{
  binding: 'catalog.search',
  handler: createProcessToolHandler({
    module: new URL('./tools/catalog.js', import.meta.url),
    exportName: 'search',
    timeoutMs: 3000,
    maxHeapMb: 64
  })
}]);
```

Run the focused regression suite with: node --test tests/agent-process.test.js
