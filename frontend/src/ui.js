import { bindDOMEvent } from "./dom-events.js";
const SPACING = /^(?:0|(?:\d+(?:\.\d+)?)(?:px|rem|em|%))$/;
const FIELD_TYPES = new Set(["text", "email", "password", "search", "tel", "url", "number", "date"]);
const TONES = new Set(["neutral", "info", "success", "warning", "danger"]);
const LAYOUT_TAGS = new Set(["div", "section", "main", "aside", "nav", "header", "footer"]);

function getDocument(value) {
  const doc = value ?? globalThis.document;
  if (!doc || typeof doc.createElement !== "function" || typeof doc.createTextNode !== "function") {
    throw new TypeError("A browser document is required");
  }
  return doc;
}

function requireText(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(label + " must be a non-empty string");
}

function callback(value, label) {
  if (value !== undefined && typeof value !== "function") throw new TypeError(label + " must be a function");
}

function node(doc, tag, className) {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  return element;
}

function children(doc, parent, value) {
  if (value === undefined || value === null || typeof value === "boolean") return;
  if (Array.isArray(value)) {
    for (const child of value) children(doc, parent, child);
    return;
  }
  if (["string", "number", "bigint"].includes(typeof value)) {
    parent.appendChild(doc.createTextNode(String(value)));
    return;
  }
  if (value && value.nodeType === 1) {
    if (value.ownerDocument && value.ownerDocument !== doc) throw new TypeError("UI child belongs to another document");
    parent.appendChild(value);
    return;
  }
  throw new TypeError("UI children must be text, numbers, DOM Elements, or arrays");
}

function common(element, props, skip = []) {
  if (props.className !== undefined) {
    if (typeof props.className !== "string") throw new TypeError("className must be a string");
    element.classList.add(...props.className.split(/\s+/).filter(Boolean));
  }
  for (const key of ["id", "title", "role", "lang", "dir"]) {
    if (!skip.includes(key) && props[key] !== undefined) element.setAttribute(key, String(props[key]));
  }
  if (props.key !== undefined && props.key !== null) {
    const key = String(props.key);
    if (!key) throw new TypeError("key must not be empty");
    element.setAttribute("data-vdk-key", key);
  }
  if (props.ariaLabel !== undefined) element.setAttribute("aria-label", String(props.ariaLabel));
  if (props.tabIndex !== undefined) {
    if (!Number.isInteger(props.tabIndex)) throw new TypeError("tabIndex must be an integer");
    element.tabIndex = props.tabIndex;
  }
  if (props.hidden === true) element.hidden = true;
  if (props.data !== undefined) {
    if (!props.data || typeof props.data !== "object" || Array.isArray(props.data)) {
      throw new TypeError("data must be an object of data-* attributes");
    }
    for (const [key, value] of Object.entries(props.data)) {
      if (!/^[a-z][a-z0-9-]*$/.test(key)) throw new TypeError("Invalid data attribute name: " + key);
      if (value !== undefined && value !== null) element.setAttribute("data-" + key, String(value));
    }
  }
}

function spacing(value, label = "gap") {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0 || value > 256) throw new TypeError(label + " must be between 0 and 256");
    return value + "px";
  }
  if (typeof value !== "string" || !SPACING.test(value)) {
    throw new TypeError(label + " must be a non-negative number or CSS px/rem/em/% value");
  }
  return value;
}

function layout(element, props) {
  if (props.gap !== undefined) element.style.setProperty("--vdk-gap", spacing(props.gap));
  if (props.align !== undefined) {
    const align = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch", baseline: "baseline" };
    if (!Object.hasOwn(align, props.align)) throw new TypeError("Invalid layout alignment");
    element.style.alignItems = align[props.align];
  }
  if (props.justify !== undefined) {
    const justify = { start: "flex-start", center: "center", end: "flex-end", between: "space-between", around: "space-around", evenly: "space-evenly" };
    if (!Object.hasOwn(justify, props.justify)) throw new TypeError("Invalid layout justification");
    element.style.justifyContent = justify[props.justify];
  }
  if (props.wrap === true) element.style.flexWrap = "wrap";
}

function layoutTag(value) {
  const tag = value ?? "div";
  if (!LAYOUT_TAGS.has(tag)) throw new TypeError("Unsupported layout element: " + tag);
  return tag;
}

function wrap(doc, tag, className, props, content) {
  const element = node(doc, tag, className);
  common(element, props);
  children(doc, element, content);
  return element;
}

export function Button(props = {}) {
  const doc = getDocument(props.document);
  const variant = props.variant ?? "primary";
  const size = props.size ?? "md";
  const type = props.type ?? "button";
  if (!["primary", "secondary", "tertiary", "danger"].includes(variant)) throw new TypeError("Invalid Button variant");
  if (!["sm", "md", "lg"].includes(size)) throw new TypeError("Invalid Button size");
  if (!["button", "submit", "reset"].includes(type)) throw new TypeError("Invalid Button type");
  callback(props.onClick, "onClick");
  const element = node(doc, "button", "vdk-button vdk-button--" + variant + " vdk-button--" + size);
  common(element, props);
  element.type = type;
  element.disabled = props.disabled === true || props.loading === true;
  if (props.loading === true) {
    element.setAttribute("aria-busy", "true");
    const spinner = node(doc, "span", "vdk-button__spinner");
    spinner.setAttribute("aria-hidden", "true");
    element.appendChild(spinner);
  }
  children(doc, element, props.loadingText ?? props.children);
  if (props.onClick) bindDOMEvent(element, "click", props.onClick);
  return element;
}

export function Card(props = {}) {
  const doc = getDocument(props.document);
  const tag = props.as ?? "section";
  if (!["section", "article", "div"].includes(tag)) throw new TypeError("Card as must be section, article, or div");
  return wrap(doc, tag, "vdk-card", props, props.children);
}

export function Stack(props = {}) {
  const doc = getDocument(props.document);
  const element = node(doc, layoutTag(props.as), "vdk-stack");
  common(element, props);
  layout(element, props);
  children(doc, element, props.children);
  return element;
}

export function Inline(props = {}) {
  const doc = getDocument(props.document);
  const element = node(doc, layoutTag(props.as), "vdk-inline");
  common(element, props);
  layout(element, props);
  children(doc, element, props.children);
  return element;
}

export function Grid(props = {}) {
  const doc = getDocument(props.document);
  const columns = props.columns ?? 2;
  if (!Number.isInteger(columns) || columns < 1 || columns > 12) throw new TypeError("Grid columns must be an integer from 1 to 12");
  const element = node(doc, "div", "vdk-grid");
  common(element, props);
  element.style.setProperty("--vdk-grid-columns", String(columns));
  if (props.gap !== undefined) element.style.setProperty("--vdk-gap", spacing(props.gap));
  children(doc, element, props.children);
  return element;
}

export function Container(props = {}) {
  const doc = getDocument(props.document);
  const width = props.width ?? "wide";
  if (!["narrow", "wide", "full"].includes(width)) throw new TypeError("Container width must be narrow, wide, or full");
  return wrap(doc, layoutTag(props.as), "vdk-container vdk-container--" + width, props, props.children);
}

export function Heading(props = {}) {
  const doc = getDocument(props.document);
  const level = props.level ?? 2;
  if (!Number.isInteger(level) || level < 1 || level > 6) throw new TypeError("Heading level must be from 1 to 6");
  return wrap(doc, "h" + level, "vdk-heading vdk-heading--" + level, props, props.children);
}

export function Text(props = {}) {
  const doc = getDocument(props.document);
  const tag = props.as ?? "p";
  const variant = props.variant ?? "default";
  if (!["p", "span", "div", "small", "label"].includes(tag)) throw new TypeError("Invalid Text element");
  if (!["default", "muted", "lead", "small"].includes(variant)) throw new TypeError("Invalid Text variant");
  return wrap(doc, tag, "vdk-text vdk-text--" + variant, props, props.children);
}

export function Badge(props = {}) {
  const doc = getDocument(props.document);
  const tone = props.tone ?? "neutral";
  if (!TONES.has(tone)) throw new TypeError("Invalid Badge tone");
  return wrap(doc, "span", "vdk-badge vdk-badge--" + tone, props, props.children);
}

export function Alert(props = {}) {
  const doc = getDocument(props.document);
  const tone = props.tone ?? "info";
  if (!TONES.has(tone) || tone === "neutral") throw new TypeError("Alert tone must be info, success, warning, or danger");
  const element = node(doc, "div", "vdk-alert vdk-alert--" + tone);
  common(element, props);
  element.setAttribute("role", props.role ?? (tone === "danger" ? "alert" : "status"));
  element.setAttribute("aria-live", tone === "danger" ? "assertive" : "polite");
  children(doc, element, props.children);
  return element;
}

function fieldText(doc, wrapper, id, description, error) {
  const ids = [];
  if (description !== undefined) {
    const hint = node(doc, "p", "vdk-field__description");
    hint.id = id + "-description";
    hint.textContent = String(description);
    wrapper.appendChild(hint);
    ids.push(hint.id);
  }
  if (error !== undefined && error !== null && error !== "") {
    const message = node(doc, "p", "vdk-field__error");
    message.id = id + "-error";
    message.setAttribute("role", "alert");
    message.textContent = String(error);
    wrapper.appendChild(message);
    ids.push(message.id);
  }
  return ids;
}

export function TextField(props = {}) {
  const doc = getDocument(props.document);
  requireText(props.id, "TextField id");
  requireText(props.label, "TextField label");
  const type = props.type ?? "text";
  if (!FIELD_TYPES.has(type)) throw new TypeError("Unsupported TextField type");
  callback(props.onChange, "onChange");
  const wrapper = node(doc, "div", "vdk-field");
  const label = node(doc, "label", "vdk-field__label");
  label.htmlFor = props.id;
  label.textContent = props.label;
  wrapper.appendChild(label);
  const input = node(doc, "input", "vdk-input");
  input.id = props.id;
  input.type = type;
  for (const key of ["name", "value", "placeholder", "autoComplete", "min", "max", "step"]) {
    if (props[key] !== undefined && props[key] !== null) {
      const target = key === "autoComplete" ? "autocomplete" : key;
      input[target] = String(props[key]);
    }
  }
  input.required = props.required === true;
  input.disabled = props.disabled === true;
  input.readOnly = props.readOnly === true;
  const ids = fieldText(doc, wrapper, props.id, props.description, props.error);
  if (ids.length) input.setAttribute("aria-describedby", ids.join(" "));
  if (props.error !== undefined && props.error !== null && props.error !== "") input.setAttribute("aria-invalid", "true");
  if (props.onChange) bindDOMEvent(input, "input", event => props.onChange(event.currentTarget.value, event));
  wrapper.insertBefore(input, wrapper.children[1] ?? null);
  common(wrapper, props, ["id"]);
  return wrapper;
}

export function SelectField(props = {}) {
  const doc = getDocument(props.document);
  requireText(props.id, "SelectField id");
  requireText(props.label, "SelectField label");
  if (!Array.isArray(props.options)) throw new TypeError("SelectField options must be an array");
  callback(props.onChange, "onChange");
  const wrapper = node(doc, "div", "vdk-field");
  const label = node(doc, "label", "vdk-field__label");
  label.htmlFor = props.id;
  label.textContent = props.label;
  wrapper.appendChild(label);
  const select = node(doc, "select", "vdk-select");
  select.id = props.id;
  if (props.name !== undefined) select.name = String(props.name);
  select.required = props.required === true;
  select.disabled = props.disabled === true;
  if (props.placeholder !== undefined) {
    const option = node(doc, "option", "");
    option.value = "";
    option.textContent = String(props.placeholder);
    option.disabled = props.required === true;
    select.appendChild(option);
  }
  for (const item of props.options) {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
        item.value === undefined || item.label === undefined) {
      throw new TypeError("Each SelectField option requires value and label");
    }
    const option = node(doc, "option", "");
    option.value = String(item.value);
    option.textContent = String(item.label);
    option.disabled = item.disabled === true;
    select.appendChild(option);
  }
  if (props.value !== undefined) select.value = String(props.value);
  const ids = fieldText(doc, wrapper, props.id, props.description, props.error);
  if (ids.length) select.setAttribute("aria-describedby", ids.join(" "));
  if (props.error !== undefined && props.error !== null && props.error !== "") select.setAttribute("aria-invalid", "true");
  if (props.onChange) bindDOMEvent(select, "change", event => props.onChange(event.currentTarget.value, event));
  wrapper.insertBefore(select, wrapper.children[1] ?? null);
  common(wrapper, props, ["id"]);
  return wrapper;
}

export function Divider(props = {}) {
  const doc = getDocument(props.document);
  const orientation = props.orientation ?? "horizontal";
  if (!["horizontal", "vertical"].includes(orientation)) throw new TypeError("Divider orientation must be horizontal or vertical");
  const element = node(doc, orientation === "horizontal" ? "hr" : "div",
    "vdk-divider vdk-divider--" + orientation);
  if (orientation === "vertical") {
    element.setAttribute("role", "separator");
    element.setAttribute("aria-orientation", "vertical");
  }
  common(element, props);
  return element;
}

export function Avatar(props = {}) {
  const doc = getDocument(props.document);
  requireText(props.label, "Avatar label");
  const initials = props.initials ?? props.label.trim().split(/\s+/).slice(0, 2)
    .map(part => part[0]).join("").toUpperCase();
  const element = node(doc, "span", "vdk-avatar");
  common(element, props);
  element.setAttribute("role", "img");
  element.setAttribute("aria-label", props.label);
  element.textContent = String(initials).slice(0, 3);
  return element;
}

export function Skeleton(props = {}) {
  const doc = getDocument(props.document);
  const element = node(doc, "span", "vdk-skeleton");
  common(element, props);
  element.setAttribute("aria-hidden", "true");
  if (props.width !== undefined) element.style.width = spacing(props.width, "width");
  if (props.height !== undefined) element.style.height = spacing(props.height, "height");
  return element;
}

export function EmptyState(props = {}) {
  const doc = getDocument(props.document);
  const element = node(doc, "section", "vdk-empty-state");
  common(element, props);
  if (props.title !== undefined) {
    const heading = node(doc, "h2", "vdk-empty-state__title");
    heading.textContent = String(props.title);
    element.appendChild(heading);
  }
  if (props.description !== undefined) {
    const description = node(doc, "p", "vdk-empty-state__description");
    description.textContent = String(props.description);
    element.appendChild(description);
  }
  children(doc, element, props.children);
  return element;
}

export function Stat(props = {}) {
  const doc = getDocument(props.document);
  requireText(props.label, "Stat label");
  const element = node(doc, "div", "vdk-stat");
  common(element, props);
  const label = node(doc, "span", "vdk-stat__label");
  label.textContent = props.label;
  const value = node(doc, "strong", "vdk-stat__value");
  children(doc, value, props.value ?? "");
  element.append(label, value);
  if (props.change !== undefined) {
    const change = node(doc, "span", "vdk-stat__change");
    change.textContent = String(props.change);
    element.appendChild(change);
  }
  return element;
}

export function Table(props = {}) {
  const doc = getDocument(props.document);
  if (!Array.isArray(props.columns) || !Array.isArray(props.rows)) {
    throw new TypeError("Table requires columns and rows arrays");
  }
  const table = node(doc, "table", "vdk-table");
  common(table, props);
  const head = node(doc, "thead", "");
  const headerRow = node(doc, "tr", "");
  for (const column of props.columns) {
    if (!column || typeof column.key !== "string" || typeof column.label !== "string") {
      throw new TypeError("Each Table column requires a key and label");
    }
    const cell = node(doc, "th", "");
    cell.scope = "col";
    cell.textContent = column.label;
    headerRow.appendChild(cell);
  }
  head.appendChild(headerRow);
  const body = node(doc, "tbody", "");
  for (const row of props.rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new TypeError("Each Table row must be an object");
    const tr = node(doc, "tr", "");
    for (const column of props.columns) {
      const cell = node(doc, "td", "");
      const value = typeof column.render === "function" ? column.render(row[column.key], row) : row[column.key];
      children(doc, cell, value);
      tr.appendChild(cell);
    }
    body.appendChild(tr);
  }
  table.append(head, body);
  return table;
}

export const VundekaUI = Object.freeze({
  Button, Card, Stack, Inline, Grid, Container, Heading, Text, Badge, Alert,
  TextField, SelectField, Divider, Avatar, Skeleton, EmptyState, Stat, Table
});
export default VundekaUI;
