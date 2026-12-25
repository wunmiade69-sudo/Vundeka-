# Vundeka Host Capability Broker — Agent Alpha 8

Alpha 8 adds a brokered request/reply channel between an offline containerized agent tool and trusted host services. The container remains on `--network=none`; no credentials, host sockets, bind mounts or broker implementation cross into the image.

## Trust boundary

The container receives only:
- The tool input and limited execution metadata as JSON.
- A static allowlist of capability names configured by trusted host code.
- JSON replies to requests it makes for those named capabilities.

It does not receive the host broker object, broker handlers, database clients, API keys, environment secrets, bearer tokens or network access. A tool cannot name a capability that is absent from the container's configured allowlist.

Every broker request calls its entry's `authorize()` callback again. An authorization result is not cached. The host callback must check the current principal, tenant, resource, operation and any required approval against authoritative host state. For write operations, it must require the existing independent approval flow before returning `true`. A callback exception, `false`, or any non-boolean-true result denies the call. The handler is not invoked on denial.

## Define host capabilities

```js
import {
  createHostCapabilityBroker,
  createContainerToolHandler,
  createToolBindingRegistry
} from '@vundeka/agent';

const broker = createHostCapabilityBroker([{
  name: 'catalog.read',
  authorize: async ({ principal, resource, input }) => {
    // Re-read current grants for this exact operation and scope.
    // Return true only when this principal may read this resource.
    return await grantStore.mayReadCatalog({
      subjectId: principal?.subjectId,
      tenantId: principal?.tenantId,
      catalogId: resource?.id,
      itemId: input.itemId
    });
  },
  handler: async (input, { principal, resource, signal }) => {
    return await catalogService.readItem({
      tenantId: principal.tenantId,
      catalogId: resource.id,
      itemId: input.itemId,
      signal
    });
  },
  maxInputBytes: 8192,
  maxOutputBytes: 8192
}]);

const bindings = createToolBindingRegistry([{
  binding: 'agent.catalog.lookup',
  handler: createContainerToolHandler({
    image: 'registry.example.com/catalog-tools@sha256:<64-hex-digest>',
    modulePath: '/opt/vundeka/tools/catalog.mjs',
    exportName: 'lookup',
    allowedCapabilities: ['catalog.read'],
    capabilityBroker: broker,
    maxBrokerCalls: 8,
    maxBrokerInputBytes: 8192
  })
}]);
```

The image-baked tool may request the broker capability by name:

```js
export async function lookup(input, context) {
  const item = await context.callHostCapability('catalog.read', {
    itemId: input.itemId
  });
  return { item };
}
```

The host remains responsible for deriving trustworthy principal/resource context before starting the container. Do not pass model-supplied identity or resource values as authoritative context.

## Limits and failure behaviour

- Exact capability names follow the same narrow lowercase dotted/dashed naming shape as Vundeka capability declarations. Wildcards are rejected.
- A container's allowed capability list is immutable for that run and must be a subset of the host broker's registered names.
- Each run has a bounded total broker-call count; each request and reply is JSON-only and size-limited.
- The broker has a maximum concurrent dispatch count. Saturated brokers fail closed.
- Every dispatch re-runs authorization; authorization exceptions and non-true results deny.
- The worker fails closed if the broker transport closes while a request is pending. Host execution timeout and cancellation still terminate the container.
- Broker authorization and host handler errors are redacted before returning to the container. The tool sees only a generic denial/failure.
- A handler is trusted host code. It must re-check any sensitive business invariants atomically with its own side effects; a separate authorization lookup is not a transaction with the business database.

## Security qualification

This channel does not give the container general network access. Only pre-registered, named operations can cross the boundary, and the host authorizer is called for each operation. The host application, broker callbacks, identity/grant stores, Docker daemon, kernel and image supply chain remain trusted components. This is not a VM or proof against compromise of the host or container runtime.

## Tests

Run the broker's host-side unit suite:

```bash
node --test tests/agent-capability-broker.test.js
```

The container CI suite also tests a real offline container performing a broker round trip, reauthorization between two calls (including revocation), and denial without host-handler invocation. All container-specific integration tests run against the Docker daemon in CI.
