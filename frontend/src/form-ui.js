import { bindDOMEvent } from "./dom-events.js";
import {
  Alert, Button, CheckboxField, RadioGroup, SelectField, TextAreaField, TextField
} from "./ui.js";

function getDocument(value) {
  const doc = value ?? globalThis.document;
  if (!doc || typeof doc.createElement !== "function" || typeof doc.createTextNode !== "function") {
    throw new TypeError("A browser document is required");
  }
  return doc;
}

function appendContent(doc, parent, value) {
  if (value === undefined || value === null || typeof value === "boolean") return;
  if (Array.isArray(value)) {
    for (const child of value) appendContent(doc, parent, child);
    return;
  }
  if (["string", "number", "bigint"].includes(typeof value)) {
    parent.appendChild(doc.createTextNode(String(value)));
    return;
  }
  if (value && value.nodeType === 1) {
    if (value.ownerDocument && value.ownerDocument !== doc) {
      throw new TypeError("Form children must belong to the form document");
    }
    parent.appendChild(value);
    return;
  }
  throw new TypeError("Form children must be text, numbers, DOM Elements, or arrays");
}

function requireField(field, label) {
  if (field !== undefined && (!field || typeof field.setValue !== "function")) {
    throw new TypeError(label + " requires a registered form field controller");
  }
}

function visibleError(field, explicitError, showError) {
  if (explicitError !== undefined) return explicitError;
  if (showError === false) return undefined;
  return field?.touched ? field.error : null;
}

export function Form(props = {}) {
  const doc = getDocument(props.document);
  const element = doc.createElement("form");
  element.className = ["vdk-form", props.className].filter(Boolean).join(" ");
  if (props.id !== undefined) element.id = String(props.id);
  element.noValidate = props.noValidate !== false;

  const controller = props.form;
  if (controller !== undefined && (!controller || typeof controller.submit !== "function")) {
    throw new TypeError("Form form must be a Vundeka form controller");
  }
  if (props.onSubmit !== undefined && typeof props.onSubmit !== "function") {
    throw new TypeError("Form onSubmit must be a function");
  }

  bindDOMEvent(element, "submit", event => {
    event.preventDefault();
    if (controller) {
      void controller.submit(props.onSubmit);
    } else if (props.onSubmit) {
      void props.onSubmit(new FormData(element), event);
    }
  });
  appendContent(doc, element, props.children);
  return element;
}

export function FormTextField(props = {}) {
  const field = props.field;
  requireField(field, "FormTextField");
  const { field: _field, onChange, onBlur, ...rest } = props;
  return TextField({
    ...rest,
    value: props.value !== undefined ? props.value : field?.value,
    error: visibleError(field, props.error, props.showError),
    onChange(value, event) {
      field?.setValue(value);
      onChange?.(value, event);
    },
    onBlur(event) {
      if (field) void field.blur();
      onBlur?.(event);
    }
  });
}

export function FormTextAreaField(props = {}) {
  const field = props.field;
  requireField(field, "FormTextAreaField");
  const { field: _field, onChange, onBlur, ...rest } = props;
  return TextAreaField({
    ...rest,
    value: props.value !== undefined ? props.value : field?.value,
    error: visibleError(field, props.error, props.showError),
    onChange(value, event) {
      field?.setValue(value);
      onChange?.(value, event);
    },
    onBlur(event) {
      if (field) void field.blur();
      onBlur?.(event);
    }
  });
}

export function FormSelectField(props = {}) {
  const field = props.field;
  requireField(field, "FormSelectField");
  const { field: _field, onChange, onBlur, ...rest } = props;
  return SelectField({
    ...rest,
    value: props.value !== undefined ? props.value : field?.value,
    error: visibleError(field, props.error, props.showError),
    onChange(value, event) {
      field?.setValue(value);
      onChange?.(value, event);
    },
    onBlur(event) {
      if (field) void field.blur();
      onBlur?.(event);
    }
  });
}

export function FormCheckboxField(props = {}) {
  const field = props.field;
  requireField(field, "FormCheckboxField");
  const { field: _field, onChange, onBlur, ...rest } = props;
  return CheckboxField({
    ...rest,
    checked: props.checked !== undefined ? props.checked : field?.value === true,
    error: visibleError(field, props.error, props.showError),
    onChange(value, event) {
      field?.setValue(value);
      onChange?.(value, event);
    },
    onBlur(event) {
      if (field) void field.blur();
      onBlur?.(event);
    }
  });
}

export function FormRadioGroup(props = {}) {
  const field = props.field;
  requireField(field, "FormRadioGroup");
  const { field: _field, onChange, ...rest } = props;
  return RadioGroup({
    ...rest,
    value: props.value !== undefined ? props.value : field?.value,
    onChange(value, event) {
      field?.setValue(value);
      onChange?.(value, event);
    },
    onBlur(event) {
      if (field) void field.blur();
      props.onBlur?.(event);
    }
  });
}

export function FormErrorSummary(props = {}) {
  const doc = getDocument(props.document);
  const errors = props.errors ?? {};
  if (!errors || typeof errors !== "object" || Array.isArray(errors)) {
    throw new TypeError("FormErrorSummary errors must be an object");
  }
  const entries = Object.entries(errors).filter(([, message]) =>
    typeof message === "string" && message.length > 0
  );

  const element = doc.createElement("section");
  element.className = "vdk-form-error-summary";
  element.setAttribute("role", "alert");
  element.setAttribute("aria-live", "assertive");
  if (props.id) element.id = String(props.id);
  if (!entries.length) {
    element.hidden = true;
    element.setAttribute("aria-hidden", "true");
    return element;
  }

  const heading = doc.createElement("h2");
  heading.textContent = String(props.title ?? "Please correct the following errors");
  element.appendChild(heading);
  const list = doc.createElement("ul");

  for (const [name, message] of entries) {
    const item = doc.createElement("li");
    const link = doc.createElement("a");
    const fieldId = props.fieldIds?.[name] ?? name;
    link.href = "#" + encodeURIComponent(fieldId);
    link.textContent = name + ": " + message;
    bindDOMEvent(link, "click", event => {
      const target = doc.getElementById?.(fieldId);
      if (target && typeof target.focus === "function") {
        event.preventDefault();
        target.focus();
      }
    });
    item.appendChild(link);
    list.appendChild(item);
  }
  element.appendChild(list);
  return element;
}

export function FormSubmitButton(props = {}) {
  const state = props.state ?? {};
  const submitting = state.isSubmitting === true;
  const rest = { ...props };
  delete rest.state;
  return Button({
    ...rest,
    type: "submit",
    loading: props.loading ?? submitting,
    disabled: props.disabled === true || submitting,
    loadingText: props.loadingText ?? "Submitting…"
  });
}

export function FormStatus(props = {}) {
  const doc = getDocument(props.document);
  const state = props.state ?? {};
  if (state.formError) {
    return Alert({ ...props, document: doc, tone: "danger", children: state.formError });
  }
  if (state.status === "success") {
    return Alert({
      ...props,
      document: doc,
      tone: "success",
      children: props.successMessage ?? "Your changes have been saved."
    });
  }
  const placeholder = doc.createElement("span");
  placeholder.hidden = true;
  placeholder.setAttribute("aria-hidden", "true");
  return placeholder;
}
