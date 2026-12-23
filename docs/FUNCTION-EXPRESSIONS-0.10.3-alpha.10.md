# Function expressions — 0.10.3-alpha.10

Status: implementation is in the compiler source branch; CI verification is the release gate.

## Supported operators

| Category | Operators |
|---|---|
| Arithmetic | `+`, `-`, `*`, `/`, `%` |
| Comparison | `<`, `<=`, `>`, `>=` |
| Equality | `==`, `!=` (generated as strict `===` / `!==`) |
| Logical | `&&`, `||` |
| Unary | `!`, unary `-` |
| Grouping | Parentheses |

Operator precedence follows the conventional order: logical OR, logical AND, equality, relational comparison, addition/subtraction, multiplication/division/remainder, then unary operators.

## Static checks

- Arithmetic operators other than `+` require numeric operands.
- `+` accepts two numbers or two strings.
- Relational operators accept two numbers or two strings of the same type.
- Logical operators require boolean operands.
- Unary `!` requires boolean; unary `-` requires number.
- Equality requires compatible known operand types.
- Equality emits strict JavaScript comparison to avoid implicit coercion.

Unknown operand types are not guessed; they remain subject to runtime behavior. The type checker reports incompatible known operands using `VDKC0008`.

## Example

```vdk
function calculate(a: number, b: number): number {
  let total: number = a + b * 2;
  if total >= 10 && a > 0 {
    return total - b
  } else {
    return -total
  }
}
```

## Not included

Assignment statements, loops, async/await, lambdas, closures, exhaustive return-path analysis and operator overloading remain separate work.
