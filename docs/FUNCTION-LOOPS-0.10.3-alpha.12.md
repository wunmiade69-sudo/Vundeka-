# Function loops — 0.10.3-alpha.12

Status: implementation is in the compiler source branch; CI verification is the release gate.

## Syntax

```vdk
function sum(values: number[]): number {
  let total: number = 0;
  for value in values {
    total = total + value;
  }
  return total
}
```

## Contracts

- `for item in expression { ... }` iterates over a statically known array type.
- The loop variable is immutable and has the array's inferred element type.
- The loop variable exists only inside the loop body.
- Outer mutable `let` locals can be updated from inside the loop.
- A loop source must have a known array type; arbitrary iterables are not accepted.
- Each function invocation has one shared 100,000-iteration budget across all its loops, including nested and sequential loops. Exceeding the budget throws a `RangeError`.
- The collection expression is evaluated once when entering the loop.

## Deliberate limits

This milestone does not add `while`, `break`, `continue`, generators, async iteration, lambdas, closures or exhaustive return-path analysis. The iteration budget bounds loop body executions but is not a process sandbox.
