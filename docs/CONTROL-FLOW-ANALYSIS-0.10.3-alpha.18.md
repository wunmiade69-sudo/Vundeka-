# Vundeka 0.10.3-alpha.18 — Static Control-Flow Precision

Alpha 18 improves the compiler's structured control-flow and return-type inference for side-effect-free constant conditions.

## Constant boolean evaluation

The semantic analyzer evaluates a bounded set of primitive constant expressions without executing arbitrary program code:
- Boolean literals and unary boolean negation.
- Primitive equality/inequality.
- Numeric and string relational comparisons.
- Boolean `&&` and `||`, including their short-circuit cases.
- Finite numeric arithmetic used inside constant conditions.

Identifiers, member reads, function calls, and other expressions with runtime effects or unknown values are not evaluated. Unknown conditions retain conservative control-flow behavior.

## Branch analysis

For a statically true or false `if` condition, only the reachable branch contributes to return-path analysis and inferred return types. Statements in the inactive branch produce the existing `PAXI2094` unreachable warning.

For conditions that cannot be decided statically, both branches remain possible. A missing alternate branch is treated as a path that can fall through.

## Loop analysis

- A `while false` body is unreachable and does not contribute return types.
- A `while true` loop cannot fall through unless a reachable `break` exits that loop.
- `return` and `continue` do not create an exit from a literal-true loop.
- `break` and `continue` belong to the nearest enclosing loop. Exits from nested `while` and `for each` loops are consumed by that loop and do not accidentally terminate an outer loop.
- Unknown-condition `while` loops and `for each` loops remain conservative: they may execute zero times, so they do not prove that the containing function cannot fall through.

The same reachability decisions are used by function return inference. Return expressions in inactive branches and after a guaranteed return or non-exiting infinite loop do not widen the inferred return type.

## Safety and limits

Constant evaluation is a compiler-only analysis over the parsed expression tree. It does not call functions, read runtime state, inspect arbitrary objects, or execute user code. The recursion limit is fixed and expressions that exceed the supported depth are treated as unknown.

The analyzer remains a structured control-flow pass, not a complete control-flow graph or proof system. It does not yet model arbitrary value ranges, loop induction, mutation-driven condition changes, exceptions, effectful function calls or general path-sensitive joins. In particular, only literal/constant expressions are folded; a variable known by a human to be invariant is not assumed constant.

Runtime checks and host authorization remain authoritative for untrusted data and side effects. Static narrowing or constant evaluation is not a security boundary.

## Regression coverage

Compiler tests cover:
- Constant true/false conditions and primitive comparison conditions.
- Inactive branch and loop-body unreachable warnings.
- Literal-true loops that return, continue forever, or may exit through a reachable break.
- Nested loop break ownership.
- Conservative treatment of unknown while conditions and possibly empty foreach collections.
- Function return inference that excludes unreachable return expressions.
