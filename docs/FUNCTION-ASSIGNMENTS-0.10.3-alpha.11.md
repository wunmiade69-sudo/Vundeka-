# Function assignments — 0.10.3-alpha.11

Status: implementation is in the compiler source branch; CI verification is the release gate.

## Syntax

```vdk
function calculate(value: number): number {
  let total: number = 0;
  total = total + value;
  if value > 0 {
    total = total * 2;
  }
  return total
}
```

## Assignment rules

- Only function-local variables declared with `let` may be reassigned.
- Function parameters and `const` locals are immutable.
- Assignment targets must refer to a declared local.
- The assigned expression must be assignable to the local's inferred or declared type when that type is known.
- Branches inherit outer mutable locals, but declarations made inside a branch remain branch-local.
- Assignment statements require a trailing semicolon.

Invalid assignments receive stable compiler diagnostics: `PAXI2028` for an unknown local, `PAXI2091` for an immutable target, and `VDKC0008` for a known type mismatch.

## Not included

Bounded array `for item in values { ... }` loops are added in alpha.12. `while`, `break` / `continue`, async/await, lambdas, closures and exhaustive control-flow analysis remain future work.
