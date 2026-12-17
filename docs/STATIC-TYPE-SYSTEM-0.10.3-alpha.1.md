# Vundeka 0.10.3-alpha.2 — Static Type System: Function Signatures

This milestone extends Vundeka's backward-compatible static type foundation from annotated state into typed function signatures. It supports explicit primitive parameter and return annotations alongside inferred function return types.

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

## Typed function signatures

Function parameters and return values may now declare primitive types:

\`\`\`vundeka
function greet(name: string): string { return name }
function double(value: number): number { return value }
\`\`\`

The compiler checks known argument types at local function call sites and validates an annotated return type against the return expression. Type annotations are erased during code generation; emitted JavaScript keeps ordinary parameter names and return expressions. Untyped parameters and return types remain accepted. When a type cannot be inferred from the supported expression subset, the compiler avoids inventing a type and leaves that expression unchecked.

## Current boundaries

This is the first type-system foundation, not a complete static type system. In this milestone:
- explicit annotations are limited to `string`, `number`, and `boolean`;
- annotations currently apply to application state declarations;
- array and object state types are inferred but do not yet support structural type annotations;
- component prop types, union/nullable types, generic types, control-flow narrowing, and cross-module type declarations are not yet implemented;
- existing semantic checks remain in place and continue to validate state actions and expressions.

## Regression coverage

Compiler tests cover successful primitive state annotations, inferred array types, mismatched initializers, typed function parameters and returns, call-site argument mismatches, unsupported annotation names, and compatibility with existing untyped declarations.

The next sub-milestone should introduce typed component parameters and property bindings, then extend type inference to constants and cross-module signatures.
