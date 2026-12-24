# Vundeka 0.10.3-alpha.17 — Flow-sensitive type narrowing

## Supported conditions

Function blocks now accept explicit type guards:

```vundeka
function describe(value: string | number): string {
  if value is string {
    return acceptText(value)
  } else {
    return acceptNumber(value)
  }
}
```

Nullable unions can be narrowed with equality checks against `null`. The comparison may be written in either operand order:

```vundeka
function display(value: string | null): string {
  if value != null {
    return acceptText(value)
  } else {
    return "empty"
  }
}
```

Application UI branches also narrow nullable state and typed component parameters:

```vundeka
state selected: string | null = null

page Home {
  if selected != null {
    TextValue(selected)
  } else {
    EmptyValue(selected)
  }
}
```

## Analysis rules

- A type-guard consequent keeps union members assignable to the guard type; its alternate excludes those members.
- For `value == null`, the consequent narrows to `null` and the alternate excludes `null`.
- For `value != null`, the consequent excludes `null` and the alternate narrows to `null`.
- `null == value` and `null != value` have the same branch semantics.
- Narrowing is branch-local. The original declared type is retained after the conditional because both paths may reach the join.
- Function return inference uses the same branch-local types as semantic validation.
- The compiler does not assume a branch executes, and existing return-path analysis remains conservative.

## Boundaries

This milestone does not add truthiness narrowing, literal-value narrowing, discriminated-union property guards, property-path guards, arbitrary-expression guards, or general control-flow joins. Type guards remain compile-time checks; they are not a substitute for schema validation of untrusted data.
