# Vundeka frontend UI and virtual DOM renderer — 0.9.4-alpha.2

This document describes the source-first JavaScript frontend runtime API in \`frontend/src\`. It is separate from the historical compiler release archive and does not change the compiler's built-in \`vundeka/ui\` import mapping.

## Virtual node API

Import \`h\`, \`Fragment\`, \`text\`, and \`isVNode\` from \`@vundeka/frontend\` or \`@vundeka/frontend/vdom\`.

- \`h("div", props, ...children)\` creates an immutable element virtual node.
- \`h(Component, props, ...children)\` creates a component virtual node. A component receives props plus rendered DOM children and returns a virtual node or DOM Element.
- \`h(Fragment, props, ...children)\` creates a fragment host with \`display: contents\`.
- Strings, numbers and bigints become text nodes. Null and boolean children are omitted.
- Sibling keys are supplied through \`props.key\`, are converted to strings, and must be unique within that sibling list.

Example:

\`\`\`js
import { h, Fragment } from "@vundeka/frontend";

function TodoList({ items, onToggle }) {
  return h("ul", { className: "todo-list" },
    items.map(item => h("li", { key: item.id },
      h("button", { type: "button", onClick: () => onToggle(item.id) }, item.label)
    ))
  );
}

const view = await mountReactiveComponent({
  renderer: createDOMRenderer({ document }),
  component: TodoList,
  root: document.querySelector("#todos"),
  state,
  bindings: {
    items: { store: "todos", select: value => value.items }
  }
});
\`\`\`

## Reconciliation contract

The renderer builds a desired tree and reconciles it against the mounted DOM.

- Compatible elements retain their DOM node identity; text, attributes, selected DOM properties and tracked event handlers are updated in place.
- Keyed siblings are matched by key and moved into their new positions. They are not recreated merely because their order changes.
- Unkeyed siblings match in order by compatible node type.
- A changed tag/node type replaces only that node and its subtree.
- Duplicate keys are validated across the desired tree before mutating the mounted tree. Duplicate sibling keys throw an error.
- Components returning legacy DOM Elements are supported. Their generated DOM descendants are recursively reconciled too; use \`data-vdk-key\` or the UI component \`key\` prop for dynamic siblings.
- Focus, selection, and native control identity are retained where the same compatible node remains mounted.

This is a client-side virtual DOM with keyed child reconciliation. It does not implement server-side rendering, hydration, concurrent rendering, component hooks, suspense, or a compiler transform.

## Event handling

Virtual nodes accept camelCase event props such as \`onClick\`, \`onInput\`, \`onChange\`, and \`onKeyDown\`. Handlers must be functions. Event attributes written in lowercase (for example \`onclick\`) are rejected. UI components register their event handlers through the renderer's event registry, allowing handlers to be replaced without accumulating duplicate listeners.

## UI components

The UI module exports \`Button\`, \`Card\`, \`Stack\`, \`Inline\`, \`Grid\`, \`Container\`, \`Heading\`, \`Text\`, \`Badge\`, \`Alert\`, \`TextField\`, \`SelectField\`, \`Divider\`, \`Avatar\`, \`Skeleton\`, \`EmptyState\`, \`Stat\`, and \`Table\`. Load \`@vundeka/frontend/ui.css\` once.

TextField and SelectField require a stable \`id\` and visible \`label\`. Description and error messages are associated using \`aria-describedby\`; errors set \`aria-invalid\` and use \`role=alert\`. TextField's \`onChange(value, event)\` fires on the native input event. SelectField's matching callback fires on the native change event.

## Security and limitations

Children are restricted to text, numbers, Vundeka virtual nodes, or DOM Elements returned by component functions; strings become text nodes and are never interpreted as HTML. Virtual DOM attributes are assigned through validated names; \`innerHTML\` and inline event attributes are not supported. Inline style props accept a bounded object of property/value pairs.

The renderer runs in the browser and does not provide SSR, hydration, or concurrent rendering. It uses synchronous tree reconciliation. Components must be pure with respect to render output; side effects belong in application lifecycle hooks or explicit event handlers.
