# Vundeka frontend UI and DOM renderer — 0.9.4-alpha.1

This document describes the source-first JavaScript frontend runtime API in \`frontend/src\`. It is separate from the historical compiler release archive and does not change the compiler's built-in \`vundeka/ui\` import mapping.

## DOM renderer

\`createDOMRenderer({ document })\` returns an adapter implementing the \`mountReactiveComponent\` renderer contract.

- A component is a function receiving its props and returning exactly one DOM Element.
- \`mount({ component, root, props })\` renders the first element and returns an update/dispose handle.
- \`update(nextProps)\` renders the next element before changing the root. A thrown component error leaves the previous element mounted.
- \`dispose()\` removes only the element owned by the renderer and is safe to call more than once.
- Focus and text selection are restored when the focused control has a stable, unique ID in the replacement tree.

The renderer replaces the component root on update. It does not diff child nodes, preserve arbitrary local DOM state, reconcile keys, implement fragments, or offer SSR/hydration. Applications needing incremental tree reconciliation can provide a specialised renderer through the same adapter contract.

## UI component API

Import named functions from \`@vundeka/frontend\` or \`@vundeka/frontend/ui\`. All components accept an optional \`document\` for explicit document selection and return a DOM Element.

| Component | Purpose |
|---|---|
| \`Button\` | Native button with variant, size, loading and disabled states |
| \`Card\` | Bounded semantic content surface |
| \`Stack\` / \`Inline\` | Vertical and horizontal flex layouts |
| \`Grid\` | Responsive grid with a 1–12 column bound |
| \`Container\` | Narrow, wide or full-width content wrapper |
| \`Heading\` / \`Text\` | Semantic typography |
| \`Badge\` / \`Alert\` | Status and feedback elements |
| \`TextField\` / \`SelectField\` | Labelled, described and validated controls |
| \`Divider\` | Horizontal or vertical separator |
| \`Avatar\` | Accessible initials avatar |
| \`Skeleton\` | Assistive-technology-hidden loading placeholder |
| \`EmptyState\` | Empty content message |
| \`Stat\` | Labelled metric |
| \`Table\` | Semantic table with scoped column headers |

### Form accessibility

TextField and SelectField require a unique \`id\` and a visible \`label\`. Description and error messages receive stable IDs and are connected with \`aria-describedby\`; errors set \`aria-invalid\` and use \`role=alert\`. TextField's \`onChange(value, event)\` fires on the native input event. SelectField's matching callback fires on the native change event.

Component children are restricted to strings, numbers, DOM Elements, or arrays of those values. Strings are inserted as text nodes, never interpreted as HTML. Layout tags, variants, spacing values, input types, and data attribute names are validated. The UI API intentionally does not expose arbitrary HTML injection or arbitrary style objects.

## Styles

Load \`@vundeka/frontend/ui.css\` once in a CSS-aware bundler, or link the stylesheet from the application. It defines \`vdk-*\` classes and \`--vdk-*\` design tokens without resetting application-wide element styles. Applications can override the tokens in their own stylesheet. Reduced-motion preferences are respected.

## Application lifecycle

\`app.onMount(callback)\` is registered before mounting, including from a plugin's \`install(app)\` method. Hooks run in registration order after the first route view renders. A hook may return a cleanup function, including an async function. Cleanups run in reverse order after the active route view is disposed, both on normal unmount and when a later mount hook fails. Hook registrations persist across application remounts.

## Explicit non-goals

This milestone does not add a virtual DOM, keyed child diffing, hydration, server-side rendering, a router view component, a CSS-in-JS engine, a theme editor, or compiler-level package imports. Those require separate design and compatibility work.
