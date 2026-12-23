# Vundeka Host Tool Bindings — Alpha 1

The `@vundeka/agent` package now provides a host-owned registry that maps logical tool binding identifiers from `.vdk` declarations to trusted server-side functions.

## Registration

```js
import { createToolBindingRegistry } from '@vundeka/agent';

const bindings = createToolBindingRegistry([
  {
    binding: 'catalog.readProduct',
    handler: async input => catalogService.readProduct(input)
  }
]);
```

The binding identifier must match the tool declaration's `host` field. Registration rejects malformed identifiers, credential-shaped values, non-function handlers and duplicate bindings.

## Resolution

```js
import { resolveToolBinding } from '@vundeka/agent';

const handler = resolveToolBinding(toolDeclaration, bindings);
if (!handler) {
  // Fail closed: do not invoke an unregistered host operation.
}
```

Resolution returns a function reference but never invokes it. Only trusted server-side application code should hold the registry or call resolved handlers. Never serialize handler references, grant records or credentials into model context or browser bundles.

## Security boundaries

- A registered binding is not an authorization grant. Call the capability policy before dispatch.
- The registry does not authenticate users, scope resources, validate tool arguments or enforce approvals.
- The registry does not execute handlers.
- Tool handlers must independently enforce backend/database authorization and validate untrusted input.
- Handler functions are held in a private closure-backed map; the public facade exposes only `has`, `resolve` and `list`.

## Tests

Run:

```bash
node --test tests/agent-bindings.test.js
```
