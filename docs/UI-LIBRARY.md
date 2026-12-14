# Vundeka UI Library — 0.6.7-alpha.1

The official UI library provides a dependency-free component API for browser applications. It is designed to work with Vundeka's DOM renderer and can also be imported directly from JavaScript.

## Public API

Import named components and the DOM renderer from `packages/ui/index.js`:

```js
import { render, Button, Card, Stack, TextField } from "../../packages/ui/index.js";

const app = Stack({ gap: "1rem", children: [
  Card({ children: [
    TextField({ id: "email", label: "Email address", type: "email", required: true }),
    Button({ children: "Continue", type: "submit", variant: "primary" })
  ] })
] });

render(app, document.querySelector("#app"));
```

The frozen `VundekaUI` namespace exposes the named components. Individual exports support direct imports. The legacy `UI` object remains compatible and receives the same PascalCase methods; existing `UI.card(...)`, `UI.button(...)` and other alpha calls are unchanged.

## Component inventory

- **Button:** `variant`, `size`, `type`, `disabled`, `loading`.
- **Badge:** `tone`.
- **Card:** semantic surface with configurable `as`.
- **Stack / Inline:** vertical and horizontal layouts with gap, alignment and wrapping.
- **Grid:** responsive grid; columns must be an integer from 1 to 12.
- **Container:** `narrow`, `wide` or `full` width.
- **Heading / Text:** semantic typography.
- **TextField / SelectField:** labels, descriptions, required state and validation errors.
- **Alert:** information, success, warning and danger feedback.
- **Skeleton:** loading placeholder hidden from assistive technology.
- **Avatar:** initials and accessible label.
- **Divider:** thematic separator.
- **EmptyState:** no-content state.
- **Stat:** summary metric.
- **Table:** semantic data table with column headers.

## Accessibility contract

- Buttons default to `type="button"`; loading disables the control and sets `aria-busy`.
- Text and select fields associate visible labels with controls using `for` and `id`.
- Descriptions and validation messages are associated through `aria-describedby`.
- Invalid fields set `aria-invalid`; validation messages use `role="alert"`.
- Alerts use `role="status"` by default or `role="alert"` for danger tone.
- Skeletons are hidden from assistive technology; avatars expose readable labels.
- Table headers use `scope="col"`; focus-visible and reduced-motion styles are included.

## Styling

Load `packages/style/index.css` once. New components use `vdk-*` classes and `--vdk-*` tokens. Existing `paxi-*` selectors remain available. Override design tokens in the application stylesheet instead of modifying library CSS.

## Vundeka source compatibility

The language's built-in import remains `import UI from "vundeka/ui"`. The new PascalCase named exports are currently a JavaScript UI-library API. This release does not add arbitrary package imports to the Vundeka compiler.

## Alpha limitations

This is a component foundation, not a complete design system. A full modal/dialog lifecycle, date picker, rich text editor, charting, server-side rendering, native mobile widgets, schema-based forms and real-browser visual regression testing remain future work. These are not claimed as implemented.
