# Vundeka 0.10.3-alpha.7 — Union Type Narrowing

## Syntax

Use an explicit type guard to narrow a named value with a statically known declared type:

```vundeka
state selected: string | null = null

page Home {
  if selected is string {
    TextCard(selected)
  } else {
    EmptyCard(selected)
  }
}
```

A union can be narrowed to one of its members:

```vundeka
state result: string | number = "ready"

if result is number {
  NumericCard(result)
} else {
  TextCard(result)
}
```

## Static semantics

- The guarded branch retains source-union members assignable to the tested type.
- The alternate branch excludes those members.
- Narrowing is branch-local and does not mutate the declared state or component prop type.
- Existing boolean `if` conditions retain their previous behavior.
- The guarded expression must be a named value with a statically known type.
- The guard target must be a supported declared type.

## Runtime behavior and trust boundaries

The compiler emits runtime predicates for supported primitive, nullable, union, array and structural-object types. The named source expression is evaluated once. Structural checks inspect own data-property descriptors and reject accessor properties rather than invoking getters; reflective exceptions fail the guard.

A successful guard establishes only that the value matched the emitted structural predicate at that moment. It does not authenticate its origin, make it trusted, prevent later mutation, or replace application-level validation for untrusted API, storage or user input. Validate external data at the boundary with a dedicated schema validator before relying on domain invariants.

## Boundaries

- Guards currently support named values; property-path guards and arbitrary expressions are not included.
- Truthiness/equality narrowing, discriminated unions and general control-flow joins are not included.
- This is not a general-purpose runtime schema validation system.
