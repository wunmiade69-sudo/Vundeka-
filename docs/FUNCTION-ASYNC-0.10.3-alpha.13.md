# Async functions and await — 0.10.3-alpha.13

## Syntax

```vdk
async function loadProfile(userId: string): { id: string, name: string } {
  return { id: userId, name: "Ada" }
}

async function displayName(userId: string): string {
  const profile = await loadProfile(userId);
  return profile.name
}
```

## Type and execution contract

- A synchronous function call has its inferred or declared return type.
- An async function call has an internal `Promise<T>` type, where `T` is the function's inferred or declared return type.
- `await` is valid only inside an async function and unwraps a known `Promise<T>` to `T`.
- Awaiting a known non-promise value is a compile-time error.
- Generated code uses native JavaScript async functions and await expressions.
- Rejected promises propagate to the caller. This milestone does not silently catch errors or add an implicit retry policy.

## Scope and limitations

This milestone does not add async iterators, cancellation tokens, task scheduling, lambdas, closures, a provider-specific API client or automatic concurrency control. Cancellation must be designed around a real host-level `AbortSignal` contract in a later milestone; JavaScript promises alone cannot forcibly terminate non-cooperative work.
