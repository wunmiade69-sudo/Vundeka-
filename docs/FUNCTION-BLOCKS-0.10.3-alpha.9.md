# Function blocks — 0.10.3-alpha.9

Status: implemented in the compiler source branch; CI verification is pending.

## Supported syntax

```vdk
function choose(value: number, enabled: boolean): number {
  let selected: number = value;
  if enabled {
    return selected
  } else {
    const fallback: number = 0;
    return fallback
  }
}
```

Function blocks support multiple statements, local mutable (`let`) and immutable (`const`) bindings, expression statements, return statements and nested `if/else` blocks. Local declarations require semicolons. Return statements can omit the semicolon before the next statement or block close.

The compiler checks duplicate local declarations, unknown local references, local initializer annotations, and return expressions against declared return types. Branch bodies are analyzed and emitted with independent lexical scopes. Existing single-return functions remain compatible.

## Deliberate limits

This milestone does not yet add arithmetic or comparison operators, assignment statements, loops, async/await, lambda expressions, closures, or complete control-flow return-path analysis. These are separate compiler milestones and must not be inferred from the presence of block statements.

## Verification

The compiler regression suite includes valid block generation, local scope diagnostics and local type mismatch cases. CI results on the pull request are the release gate.
