# Vundeka Auth and Data integration example (0.7.1)

This example shows `.vdk` importing the curated Auth, Data and Config packages. Its `bootstrap.js` installs deliberately fake, in-memory adapters so the compiler and browser runtime can be exercised without a backend account.

**The demo adapters are not authentication or database security.** They use a fixed demonstration identity, a local array and a placeholder token. Never ship them in a real application.

## Build and run

From this directory:

```bash
cp .env.example .env.local
node ../../packages/cli/index.mjs check
node ../../packages/cli/index.mjs build --vundeka-env-file .env.local
```

Then run the Vundeka dev server from the repository root and open `/examples/auth-data/`.

## Replace the demo adapters

A trusted host bootstrap must install provider implementations before it imports the compiled `main.js`:

```js
globalThis.VUNDEKA_CONFIG = {
  ...(globalThis.VUNDEKA_CONFIG || {}),
  authProvider, // implements the AuthProvider contract
  dataAdapter  // implements the DataAdapter contract
};
await import('./main.js');
```

For Supabase, create the official `@supabase/supabase-js` client in your host application's supported JavaScript build, then pass `createSupabaseAuthProvider(client)` and `createSupabaseAdapter(client)` from `packages/supabase/index.js`. Use only a publishable key in the browser and enforce ownership/tenant rules with Row Level Security. Never expose a Supabase secret or `service_role` key.

The Vundeka source uses:

- `@vundeka/auth`: `createAuthClient()` and the typed auth client operations.
- `@vundeka/data`: `createDataClient()` and table-scoped operations.
- `@vundeka/config`: `getAuthProvider()`, `getDataAdapter()` and explicitly public build-time values.
- `invoke(resultState, asyncCall, optionalErrorState)` inside a component event handler to await an operation and publish the result into application state.

Only the package exports and known client methods listed in the 0.7.1 compiler catalogue are accepted. Arbitrary npm, URL or remote imports remain unsupported.
