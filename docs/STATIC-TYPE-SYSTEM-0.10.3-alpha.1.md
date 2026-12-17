# Vundeka 0.10.3-alpha.1 — Static Type System Foundation

This milestone starts the Vundeka static type system with explicit primitive annotations and inferred state types. It is deliberately incremental and backward-compatible.

## Explicit state annotations

Application state may declare one of the supported primitive types:

```vundeka
import UI from "vundeka/ui"

app TypedCounter {
  state count: number = 0
  state title: string = "Vundeka"
  state enabled: boolean = true

  page Home {
    text(title)
    text(count)
    text(enabled)
  }
}
```

The compiler verifies that the initial value agrees with the annotation. A mismatch prevents code generation and produces the stable diagnostic `VDKC0008` (type mismatch).

## Inference and compatibility

Unannotated state declarations remain valid. The semantic analyzer records an inferred type for each state declaration:
- `string`, `number`, and `boolean` for primitive values;
- `array` for array initializers;
- `object` for object-record initializers;
- `null` for null initializers.

The generated JavaScript is unchanged by annotations: type information is compiler metadata and is erased during code generation.

## Current boundaries

This is the first type-system foundation, not a complete static type system. In this milestone:
- explicit annotations are limited to `string`, `number`, and `boolean`;
- annotations currently apply to application state declarations;
- array and object state types are inferred but do not yet support structural type annotations;
- function parameter/return types, component prop types, union/nullable types, generic types, control-flow narrowing, and cross-module type declarations are not yet implemented;
- existing semantic checks remain in place and continue to validate state actions and expressions.

## Regression coverage

Compiler tests cover successful primitive annotations, inferred array types, mismatched initializers, unsupported annotation names, and compatibility with existing untyped state declarations.

The next sub-milestone should extend the type model into constants and function signatures before introducing component prop and state-binding checks.
