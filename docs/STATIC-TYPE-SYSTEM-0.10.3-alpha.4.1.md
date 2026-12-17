# Vundeka 0.10.3-alpha.4.1 — Structural Object State Types

This increment adds structural object annotations to application state. It is deliberately limited to state declarations so the language can establish and test record assignability before extending the same type representation to function parameters and component props.

## Syntax

```vundeka
import UI from "vundeka/ui"

app TypedRecords {
  state profile: {
    name: string,
    active: boolean,
    account: {
      plan: string,
      seats: number
    }
  } = {
    name: "Amina",
    active: true,
    account: { plan: "Growth", seats: 5 }
  }

  page Home("/") {
    text(profile.account.plan)
  }
}
```

## Assignability

- Every declared property must exist in the initial object literal.
- Each required property is checked recursively against its declared primitive or nested record type.
- Additional object properties are permitted (structural, width-subtyping behavior).
- Duplicate keys in a type declaration are rejected by the parser.
- Type annotations are compile-time metadata and are erased from generated JavaScript.

## Boundaries

This increment does not add array element types, optional properties, unions, nullable types, generics, inferred object types across function boundaries, or structural checking for function/component parameters. Object state remains represented as the existing runtime JavaScript object. Untyped declarations retain their previous behavior.

Mismatches and unsupported state type annotations use stable diagnostic `VDKC0008`.
