# Vundeka 0.10.3-alpha.7 — Union Type Narrowing

## Syntax

Use an explicit type guard to narrow a union or nullable named value:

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

## Semantics

- The guarded branch retains members assignable to the tested type.
- The alternate branch excludes those members.
- Branch-local narrowing does not mutate the declared state type or affect sibling scopes.
- Existing boolean `if` conditions retain their previous behavior.
- Type guards are compile-time checks; they do not validate external runtime data.

## Boundaries

- The guard target must be a supported declared type.
- The guarded expression must be a named value with a statically known type.
- Property-path guards, truthiness narrowing, equality narrowing, discriminated unions, and narrowing across arbitrary control-flow joins are not included.
