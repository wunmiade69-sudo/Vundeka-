# Vundeka 0.10.3-alpha.3 — Typed Component Props

This milestone extends primitive static typing to reusable custom UI components. Component parameters may declare `string`, `number`, or `boolean` types.

## Syntax

```vundeka
import UI from "vundeka/ui"

component Label(value: string) {
  text(value)
}

component Panel(title: string) {
  Label(title)
}

app TypedProps {
  state heading: string = "Vundeka"
  page Home {
    Panel(heading)
  }
}
```

The compiler validates supported component prop annotations and checks known argument types at custom-component invocation sites. It propagates a component's typed local parameters through nested component calls, so a typed prop passed from one component to another remains checked.

Type annotations are compile-time metadata and are erased from generated JavaScript. Existing untyped custom components remain valid. Positional component arguments and the existing arity rules are unchanged.

## Diagnostics and boundaries

Known prop mismatches and unsupported annotations use stable diagnostic `VDKC0008`. If the compiler cannot infer an expression's type from the supported expression subset, it does not guess and leaves that particular argument unchecked.

This is not yet a complete type system. Structural object types, union and nullable types, generics, component named-prop syntax, event-handler type checking, collection item inference, control-flow narrowing, and cross-module type declarations remain future work.

## Regression coverage

Tests cover valid primitive component props, state-to-component binding, nested prop forwarding, mismatched invocation values, unsupported annotations, and backward compatibility for untyped components.
