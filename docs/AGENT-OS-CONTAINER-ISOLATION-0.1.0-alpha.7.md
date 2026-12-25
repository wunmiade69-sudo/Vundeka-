# Agent OS Container Isolation — Alpha 7

This milestone adds `createContainerToolHandler()`. It executes a tool module baked into a trusted OCI image using Docker with explicit isolation controls.

## Security controls applied to every execution

- Image must be addressed by a registry `@sha256:` digest or a full local image ID. The runner uses `--pull=never`; mutable tags are rejected.
- `--network=none`: no external network interface or egress from the tool container. Docker's private PID, IPC and UTS namespaces are used; a private cgroup namespace is explicitly requested.
- `--read-only`: immutable container root filesystem. The only writable path is a bounded tmpfs at `/tmp`, mounted with `nosuid,nodev,noexec`.
- Runs as UID/GID `65532:65532`; drops all Linux capabilities and sets `no-new-privileges`.
- Enforces Docker cgroup limits for memory, swap (disabled by setting equal to memory), CPU quota, and process count.
- Applies file-descriptor/core-dump limits; runs without devices, bind mounts, Docker socket, published ports, or inherited host environment variables.
- Input/output are bounded JSON over stdin/stdout. Tool module path is restricted to the image's `/opt/vundeka/tools` tree.
- Host timeout and abort trigger `docker kill`; container is run with `--rm`.

Docker's default seccomp profile remains enabled. The container daemon must support and enforce cgroup limits; unsupported policies cause execution to fail rather than silently falling back.

## Build a trusted image

Build from the repository root. Resolve the base image to a digest first and pass that immutable reference:

```bash
docker pull node:22-alpine
NODE_BASE_IMAGE="$(docker image inspect node:22-alpine --format '{{index .RepoDigests 0}}')"
docker build --pull=false \
  --build-arg "NODE_BASE_IMAGE=$NODE_BASE_IMAGE" \
  -f packages/agent/container/Dockerfile \
  -t registry.example.com/my-agent-tools:build .
```

Put only the required tool modules and runtime dependencies in `packages/agent/container/tools/` before building. The image contents and their dependencies are part of the trusted supply chain. Push the image, resolve its immutable registry digest, and configure the handler with that digest. Do not accept an image reference or module path from model output.

## Use from the trusted host

```js
import { createToolBindingRegistry } from '@vundeka/agent';
import { createContainerToolHandler } from '@vundeka/agent/container-runner';

const bindings = createToolBindingRegistry([{
  binding: 'agent.compute',
  handler: createContainerToolHandler({
    image: 'registry.example.com/my-agent-tools@sha256:<64-hex-digest>',
    modulePath: '/opt/vundeka/tools/compute.mjs',
    exportName: 'run',
    timeoutMs: 10000,
    memoryMb: 128,
    maxHeapMb: 48,
    cpuCount: 0.5,
    pidsLimit: 16
  })
}]);
```

This runner intentionally provides **no network and no host mounts**. Keep API/database access, secrets and irreversible side effects in trusted host services. A future brokered-capability channel can expose individually authorized operations without giving the container ambient network or credentials.

## Threat-model boundary

This is materially stronger than an in-process callback or a same-user child process: Linux namespaces, cgroups, capability dropping, read-only filesystem and seccomp are applied by the container runtime. It is still not a virtual machine. The Docker daemon and host kernel remain trusted computing base; container kernel vulnerabilities, daemon compromise, unsafe host configuration, and malicious image supply chains remain risks. For high-assurance execution of arbitrary hostile code, deploy this on a dedicated isolated worker host and evaluate a stronger VM/microVM runtime (for example, Kata Containers or Firecracker) with independent security review.

## Tests

`npm test` includes policy tests that skip the runtime-dependent cases unless an image ID is supplied. CI resolves a Node base image to an immutable digest, builds the test image, and runs `node --test tests/agent-container.test.js` against the real Docker daemon. The tests verify UID, capability mask, no-new-privileges, read-only root, disabled network, PID cgroup limit, timeout and cancellation.
