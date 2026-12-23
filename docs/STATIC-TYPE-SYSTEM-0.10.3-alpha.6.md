# Vundeka 0.10.3-alpha.6 — Collection, Union and Optional Types

## Scope

This milestone extends the alpha.5 structural type system with typed arrays, unions, nullable values, grouped union types and optional record properties. The features are compile-time checks and do not change generated JavaScript.

## Syntax

### Typed arrays

```vundeka
state labels: string[] = ["alpha", "beta"]
state scores: number[] = [10, 20, 30]
```

Array element types are inferred recursively. An incompatible element is reported as `VDKC0008`. Empty array literals are accepted for a declared element type because there are no elements that violate it.

### Union types and nullable values

```vundeka
state identifier: string | number = "customer-42"
state selectedName: string | null = null
```

A value is assignable to a union when its inferred type matches at least one union member. An inferred union is assignable to another type only when every member is compatible with that target.

### Grouped union element types

```vundeka
state mixedValues: (string | number)[] = ["alpha", 42, "beta"]
```

Parentheses group a union before applying the array suffix. Repeated array suffixes are parsed as nested collection types.

### Optional record properties

```vundeka
state profile: {
  name: string,
  nickname?: string,
  tags: string[]
} = {
  name: "Amina",
  tags: ["builder"]
}
```

An optional property may be omitted. If it is present, its value must satisfy the declared property type. Required properties must still be supplied.

## Where types are checked

The same type rules apply to:
- Application state initializers.
- Custom-component positional props and nested prop forwarding.
- Local function arguments.
- Annotated local function return expressions.
- Nested object records and array element types.

Structural width-subtyping remains supported: additional object properties are allowed, but all required properties must be present and compatible.

## Limits and compatibility

- Object annotation nesting remains bounded at 32 levels.
- A union is limited to 32 members.
- Array and union descriptors are compile-time metadata and are erased from generated JavaScript.
- Empty arrays use an internal bottom element descriptor for assignability; `never` is not a user-declarable primitive type.
- Diagnostics for incompatible values use stable code `VDKC0008`.
- Existing untyped source, primitive annotations, structural object annotations, and legacy `.paxi` compatibility remain supported.

## Not included

This milestone does not implement array indexing, tuples, generic type parameters, discriminated control-flow narrowing, runtime validation of external API responses, or cross-module structural type declarations. Use a runtime schema validator at external data boundaries until Vundeka adds a dedicated runtime validation feature.


## Collection item inference in `each`

The compiler infers the item type for `each item in items` from a statically known array state or an explicitly typed array component parameter. The inferred item type is available to property access, key selectors and custom-component prop validation inside the loop.

For arrays of object literals, only properties present on every possible item with compatible types are exposed as safely shared properties. A property that is missing or has conflicting types is not treated as universally available. Heterogeneous collections whose item type cannot be established safely remain unknown and cannot be passed to a typed component as though they were a known record.

This is compile-time inference only. It does not infer types from arbitrary network responses or dynamic expressions.
