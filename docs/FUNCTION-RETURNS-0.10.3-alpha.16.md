# Typed function return paths — 0.10.3-alpha.16

## Contract

A function with an explicit return type must return a compatible value on every statically provable control-flow path.

```vdk
function choose(flag: boolean): number {
  if flag {
    return 1
  } else {
    return 2
  }
}
```

The following is rejected because the false branch can reach the end of the function:

```vdk
function choose(flag: boolean): number {
  if flag {
    return 1
  }
}
```

## Analysis rules

- A `return` statement guarantees a return for the path that reaches it.
- An `if` guarantees a return only when it has an alternate branch and both branches guarantee a return.
- Sequential statements guarantee a return once a statement itself guarantees return.
- `for` and `while` loops are not assumed to execute, even when a condition appears constant.
- Loop exits, `break`, and `continue` are not treated as returns.
- Incomplete paths produce diagnostic `PAXI2093`. Unreachable statements after a guaranteed return produce warning `PAXI2094`.

This is conservative control-flow analysis, not a full proof system. Unannotated functions retain inferred return behavior; exhaustive narrowing and unreachable-code diagnostics remain separate work.

## Alpha 16 type-checking extensions

Typed functions now require every parameter to carry a supported declared type. Their `if` and `while` conditions must be statically known booleans, and return expressions must have statically verifiable types. The checker reuses the language's operator inference and rejects values whose types cannot be verified at the return boundary.
