# Vundeka 0.10.3-alpha.6 — Typed Arrays and Collection Item Inference

## Scope

This milestone adds bounded array type annotations and statically inferred collection item types. It builds on the primitive and structural object types introduced in earlier compiler milestones.

## Supported syntax

Array types use a postfix `[]` marker. Markers can be repeated for nested arrays:

```vundeka
state ids: number[] = [1, 2, 3]
state matrix: number[][] = [[1, 2], [3, 4]]
state products: { id: number, name: string }[] = [
  { id: 1, name: "Starter" },
  { id: 2, name: "Growth" }
]
```

The same type syntax is supported for custom-component parameters and local function parameters and return types:

```vundeka
import UI from "vundeka/ui"

component ProductList(products: { id: number, name: string }[]) {
  each product in products key product.id {
    text(product.name)
  }
}

function keepIds(values: number[]): number[] {
  return values
}

app ProductCatalogue {
  state products: { id: number, name: string }[] = [{ id: 1, name: "Starter" }]
  page Home { ProductList(products) }
}
```

## Assignability rules

- Every statically known element must be assignable to the declared element type.
- Nested array element types are checked recursively.
- Object element types use the existing structural width-subtyping rule: declared properties must exist and match, while additional properties are allowed.
- An empty array literal is assignable to a declared array type because it contains no contradictory element.
- Mixed element types are not treated as an implicit union. A declaration such as `number[]` rejects a string element.
- Array annotations remain compile-time metadata and do not add runtime validation to generated JavaScript.

## Collection item inference

An `each item in items` block infers the item type from a known array state. For object arrays, the compiler makes properties available only when they exist with compatible types across all statically known elements. This avoids treating a property present on only one element, or with conflicting element types, as universally safe. A declared array type supplies its declared element type even when its initial array is empty.

The `each` source must be either a declared array state or a component parameter with an explicit array type. The compiler does not yet infer collection item types from arbitrary API responses or dynamic expressions.

## Resource boundary

Array nesting uses the same 32-level type-annotation nesting budget as structural object types. Exceeding the budget produces a parser diagnostic instead of unbounded recursive descent.

## Out of scope

This milestone does not add union types, nullable types, optional object properties, tuples, generics, control-flow narrowing, cross-module type declarations, or runtime validation of external data. Those capabilities should be introduced independently with dedicated compatibility and regression coverage.
