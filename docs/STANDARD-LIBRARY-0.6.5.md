# Vundeka Standard Library — 0.6.5 alpha

Status: initial JavaScript runtime library package. This release is not yet available through Vundeka-language package imports.

## Design constraints

- No runtime dependency and no provider-specific coupling.
- No implicit network, filesystem, environment-variable, credential or DOM access.
- Pure helpers do not mutate caller-owned arrays or objects.
- Invalid input is rejected explicitly; APIs do not silently coerce arbitrary values.
- JSON parsing and serialization return Result values rather than throwing for expected data errors.
- Stable namespace exports are used instead of dozens of loose names.

## Usage

```js
import * as std from "@vundeka/std";

std.string.slugify("Build with Vundeka");
std.number.formatCurrency(1200, "NGN", { locale: "en-NG" });
std.array.chunk([1, 2, 3, 4], 2);
std.json.parseJson('{"ready":true}');
```

## Public API

**string:** `isBlank`, `capitalize`, `truncate`, `slugify`, `kebabCase`, `camelCase`, `padStart`, `padEnd`.

**number:** `toFiniteNumber`, `clamp`, `inRange`, `round`, `formatDecimal`, `formatCurrency`, `formatPercent`.

**array:** `first`, `last`, `unique`, `compact`, `chunk`, `range`, `sum`, `sumBy`, `average`, `groupBy`, `partition`, `flatten`.

**object:** `hasOwn`, `pick`, `omit`, `mapValues`, `entries`.

**json:** `parseJson`, `stringifyJson`. Both return Result values for failure cases.

**result:** `ok`, `err`, `isOk`, `isErr`, `unwrap`, `unwrapOr`, `map`, `mapError`, `andThen`, `all`.

**date:** `isValidDate`, `toISOString`, `formatDateTime`, `compareDates`.

## Behavioral contracts

- Strings are Unicode-aware. Slug generation preserves meaningful letters and combining marks, including Yoruba dot-below and tone marks.
- `truncate` counts Unicode code points; the maximum length includes the suffix.
- `range(start, end, step)` excludes the end and is limited to 100,000 values.
- `average([])` returns `null`; `sum([])` returns `0`.
- `groupBy` returns a Map. `partition` returns `{ matched, unmatched }`.
- Object projection helpers return null-prototype objects to avoid prototype-pollution keys.
- Date formatting uses Intl; pass `timeZone` explicitly for timezone-stable output.
- JSON errors are surfaced as `{ ok: false, error }` rather than being silently discarded.

## Compatibility boundary

The package targets Node.js 20+ and modern evergreen browsers. It has no third-party runtime dependency. 0.6.4 local source modules currently export Vundeka components only. This release does not add value/function exports or package-name resolution to the Vundeka compiler. Therefore `@vundeka/std` is a JavaScript runtime package in 0.6.5; direct imports from `.vdk` are reserved for the next module-integration milestone.

No registry, installer, lockfile, remote dependency resolution or native-mobile bridge is included.
