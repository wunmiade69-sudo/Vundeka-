# Bounded loop control flow — 0.10.3-alpha.14

## Syntax

```vdk
function count(limit: number): number {
  let value: number = 0;
  while value < limit {
    value = value + 1;
    if value == 2 {
      continue;
    }
    if value >= 5 {
      break;
    }
  }
  return value
}
```

## Runtime contract

- A `while` condition must have a statically known boolean type.
- `break` and `continue` are valid only inside `for` or `while` loops, including nested conditional blocks.
- All loops in one function invocation share one 100,000-iteration budget.
- Each `while` body entry and each `for` iteration consumes one budget unit.
- Exceeding the budget throws `RangeError('Vundeka loop iteration limit exceeded')`.
- A `continue` still consumes the current iteration; a `break` exits only the innermost loop.

## Deliberate limits

This milestone does not add labeled breaks, loop-else clauses, generators, async iteration, lambdas, closures or exhaustive return-path analysis. The iteration budget is a language-level guard, not a process sandbox.
