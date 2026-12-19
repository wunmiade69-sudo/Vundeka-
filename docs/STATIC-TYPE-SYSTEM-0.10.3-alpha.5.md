# Vundeka 0.10.3-alpha.5 — Structural Signatures and Bounded Type Parsing

## Scope

This milestone extends the structural object type representation introduced for application state in 0.10.3-alpha.4.1 to custom-component props and local function signatures. It also bounds recursive type annotation parsing.

## Supported syntax

Structural object types can be used for state:

```vundeka
state profile: { name: string, account: { plan: string, seats: number } } = {
  name: "Amina",
  account: { plan: "Growth", seats: 5 }
}
```

They can also be used for component props:

```vundeka
component AccountCard(profile: { name: string, account: { plan: string } }) {
  text(profile.name)
}
```

And function parameters and return annotations:

```vundeka
function echoProfile(value: { name: string, account: { plan: string } }): { name: string, account: { plan: string } } {
  return value
}
```

## Assignability rules

- Every property declared by the expected type must exist in the supplied object type.
- Declared properties are checked recursively.
- Additional properties are permitted.
- A structural annotation is compatible with an object literal, a typed state value, a typed component parameter, or a typed local-function result when all required properties are assignable.
- Function return expressions are checked against annotated return types.
- Type annotations are compile-time metadata and are erased from generated JavaScript.
- Existing primitive annotations and untyped declarations remain compatible.

The compiler reports structural mismatches using stable diagnostic `VDKC0008`.

## Parser resource boundary

Object type annotations are limited to 32 nested object levels. Exceeding the limit produces a source-positioned syntax diagnostic rather than allowing unbounded recursive descent. The same parser path is used by state annotations, component props, function parameters, and function return annotations.

## Out of scope

This milestone does not add array element types, unions, nullable types, optional properties, generics, control-flow narrowing, or cross-module structural type declarations. It does not introduce runtime validation of values returned by external APIs; these annotations are compile-time checks on statically known expressions.
