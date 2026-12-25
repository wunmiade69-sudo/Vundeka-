# Vundeka 0.10.3-alpha.19 — Compound Condition Narrowing

Alpha 19 extends flow-sensitive type narrowing from single predicates to composed boolean conditions.

## Supported conditions

- `&&`: the consequent branch uses facts from the left predicate and then the right predicate under those facts.
- `||`: the alternate branch uses the false facts from the left predicate and then the false facts from the right predicate under those facts.
- `!`: swaps the consequent and alternate narrowing results of the negated condition.
- Existing `value is Type` and `value == null` / `value != null` predicates continue to work as individual conditions.

Examples:

```vundeka
function describe(value: string | null, fallback: string | null): string {
  if value != null && fallback != null {
    // Both values are known to be strings here.
    return value
  } else {
    return "empty"
  }
}

function select(value: string | null, fallback: string | null): string {
  if value == null || fallback == null {
    return "use fallback"
  } else {
    // The false branch means both null checks were false.
    return value
  }
}

function normalize(value: string | null): string {
  if !(value == null) {
    return value
  } else {
    return "empty"
  }
}
```

## Branch joins

When a compound condition has multiple ways to enter the same branch, the compiler joins the facts from those paths using union types.

For `A && B`, the false branch can be reached because A is false or because A is true and B is false. A narrowing fact is retained only if it is valid across those alternatives.

For `A || B`, the true branch can be reached because A is true or because A is false and B is true. The same conservative join rule applies.

This avoids unsound cases such as assuming that `value` is non-null in the true branch of `value == null || backup == null`: either operand may be the one that made the expression true.

## Scope

- Narrowing remains branch-local; facts do not leak beyond the conditional join.
- The implementation supports boolean conjunction, disjunction and negation around the existing narrowable predicates.
- Compound type-guard syntax such as `value is string` embedded directly inside a larger expression is not introduced by this milestone; the parser's existing type-guard form remains a standalone condition.
- Unknown facts remain unknown. If a path cannot be represented safely or a union exceeds the supported bound, the compiler falls back to the broader type.
- These checks are compile-time assistance, not runtime validation of untrusted values.

## Regression coverage

The compiler tests exercise conjunction true-path narrowing, disjunction false-path narrowing, negation, application UI branches, and negative cases where joining alternative paths must preserve nullable types.
