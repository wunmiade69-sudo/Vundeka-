# Vundeka 0.10.3-alpha.2 — Static Type System: Function Signatures

This milestone extends Vundeka's backward-compatible static type foundation from annotated state into typed function signatures. It supports explicit primitive parameter and return annotations alongside inferred function return types.

## Typed function signatures

Function parameters and return values may declare primitive types:

```vundeka
function greet(name: string): string { return name }
function double(value: number): number { return value }
```

The compiler validates supported parameter and return annotations, checks known argument types at local function call sites, and validates an annotated return type against the return expression. Type annotations are erased during code generation; emitted JavaScript keeps ordinary parameter names and return expressions.

Untyped parameters and return types remain accepted. When a type cannot be inferred from the supported expression subset, the compiler avoids inventing a type and leaves that expression unchecked. Type mismatch diagnostics use stable code `VDKC0008`.

## State annotations retained

Application state continues to support explicit `string`, `number`, and `boolean` annotations and inferred primitive, array, object, and null types. Initializer mismatches prevent code generation.

## Current boundaries

This is still a partial static type system. Explicit annotations are limited to primitive types and currently apply to application state and function signatures. Component prop types, structural object types, union/nullable types, generic types, control-flow narrowing, and cross-module type declarations are not yet implemented. The compiler only checks types it can determine from its current expression subset; it does not claim full TypeScript-level analysis.

## Regression coverage

Tests cover typed function parameters and returns, known argument mismatches, return-type mismatches, unsupported signature types, inferred return types, and compatibility with untyped functions.
