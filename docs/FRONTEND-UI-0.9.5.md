# Vundeka Advanced UI and Form Runtime — 0.9.5-alpha.1

This milestone builds on the keyed virtual DOM renderer in 0.9.4.2. It adds a framework-neutral form controller, accessible form bindings, reusable themes and interaction primitives.

## Form controller

\`createForm(options)\` accepts:
- \`initialValues\`: nested plain objects and arrays containing JSON-like data.
- \`validate(values, context)\`: optional synchronous or asynchronous form-level validator. Return a nested error object or an empty object.
- \`onSubmit(values, context)\`: optional default submission handler.
- \`onError(error, context)\`: isolated runtime diagnostics callback.

The returned controller exposes \`registerField\`, \`field\`, \`getValue\`, \`setValue\`, \`setError\`, \`clearErrors\`, \`validateField\`, \`validate\`, \`submit\`, \`reset\`, \`subscribe\`, \`getState\`, and \`dispose\`.

Field registration accepts \`label\`, \`required\`, \`requiredMessage\`, \`validate(value, values, context)\`, and \`normalize(value, context)\`. The field handle exposes \`value\`, \`error\`, \`touched\`, \`dirty\`, \`validating\`, \`state\`, \`setValue\`, \`setError\`, \`blur\`, \`validate\`, \`subscribe\` and \`dispose\`.

Asynchronous validators receive an AbortSignal. Updating a value or starting a newer validation aborts stale field/form validation work; results from superseded validations are ignored. Submission validates first, marks fields touched, passes a frozen values snapshot and an AbortSignal to the handler, and maps \`error.fieldErrors\` back to fields. Reset and disposal cancel outstanding work.

Field paths use dot notation (for example \`profile.email\`). Prototype-polluting path segments and non-plain object form values are rejected. Snapshots are frozen copies; callers must update values through the form API.

## UI form bindings

The UI module exports \`Form\`, \`FormTextField\`, \`FormTextAreaField\`, \`FormSelectField\`, \`FormCheckboxField\`, \`FormRadioGroup\`, \`FormErrorSummary\`, \`FormSubmitButton\`, and \`FormStatus\`.

A form can be connected to the reactive runtime as a store because it exposes \`getState()\` and \`subscribe(listener)\`. Register it in a state scope and bind its snapshot into the component tree:

\`\`\`js
const form = createForm({ initialValues: { email: "" } });
const email = form.registerField("email", { label: "Email", required: true });
state.register("signup", form);

function Signup({ formState }) {
  return Form({
    document,
    form,
    children: [
      FormTextField({ document, id: "email", label: "Email", field: email }),
      FormErrorSummary({ document, errors: formState.errors }),
      FormSubmitButton({ document, state: formState, children: "Sign up" }),
      FormStatus({ document, state: formState })
    ]
  });
}
\`\`\`

Form inputs use stable IDs and accessible label/error relationships. Field errors are shown after the field is touched unless an explicit error is supplied. The error summary links to configured field IDs.

## Themes

\`createTheme({ name, mode, tokens })\` builds an immutable light or dark theme. The token list is bounded and CSS values are validated; arbitrary CSS text, URLs, expressions and unknown token names are rejected. Built-ins are \`lightTheme\`, \`darkTheme\`, and \`themes\`.

\`ThemeProvider({ theme, children })\` applies a theme to a semantic wrapper. \`applyTheme(element, theme)\` can be used directly and returns a disposer that restores the previous token values, theme name and color scheme.

## Advanced UI

New components:
- \`TextAreaField\`, \`CheckboxField\`, \`RadioGroup\` — labelled controls with validation and keyboard semantics.
- \`ThemeProvider\` — scoped token-based styling.
- \`Tabs\` — ARIA tablist/tab/tabpanel roles, keyboard arrow/Home/End navigation, disabled tabs and active state.
- \`Accordion\` — native disclosure controls with optional single-open behaviour.
- \`Dialog\` — accessible modal markup with close callback and backdrop handling.

## Dialog lifecycle

\`createDialogController(element, options)\` adds Escape handling, Tab focus trapping, initial focus, trigger restoration and listener cleanup. It returns \`open()\`, \`close()\`, \`toggle()\`, \`dispose()\`, \`isOpen\`, and \`isDisposed\`. The controller is intentionally separate from the Dialog element so application code owns its lifecycle.

## Explicit scope

This milestone does not add a remote validation transport, built-in schema DSL, server-side rendering, hydration, concurrent rendering, animation orchestration, date picker, rich text editor, or native mobile widget package. It supplies the contracts and tested client-side primitives for those future extensions.
