/** Vundeka UI: dependency-free DOM component runtime (alpha). */
const BLOCKED_ELEMENTS = new Set(['script', 'iframe', 'object', 'embed', 'base', 'meta', 'link', 'style']);
const HREF_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:', 'sms:']);
const IMAGE_SCHEMES = new Set(['http:', 'https:', 'blob:']);
const renderedRoots = new WeakMap();
const elementListeners = new WeakMap();
const elementRefs = new WeakMap();

export function assertSafeElementType(type) {
  if (typeof type !== 'string' || !/^[A-Za-z][A-Za-z0-9-]*$/.test(type)) {
    throw new TypeError('Vundeka UI element type must be a valid HTML tag name');
  }
  if (BLOCKED_ELEMENTS.has(type.toLowerCase())) {
    throw new TypeError(`The <${type}> element is blocked by the Vundeka UI runtime`);
  }
  return type.toLowerCase();
}

function inspectUrl(value, label, allowedSchemes, allowDataImage = false) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${label} must be a non-empty string`);
  const normalized = value.trim();
  const compact = normalized.replace(/[\u0000-\u0020\u007f]/g, '');
  if (allowDataImage && /^data:image\/(?:png|jpeg|gif|webp|avif);base64,/i.test(compact)) return normalized;
  const scheme = compact.match(/^([a-z][a-z0-9+.-]*:)/i)?.[1]?.toLowerCase();
  if (scheme) {
    let protocol;
    try { protocol = new URL(compact).protocol; } catch { throw new TypeError(`${label} is not a valid URL`); }
    if (!allowedSchemes.has(protocol)) throw new TypeError(`${label} uses a blocked URL scheme`);
  }
  return normalized;
}

export function assertSafeHref(value) { return inspectUrl(value, 'Link href', HREF_SCHEMES); }
export function assertSafeImageSrc(value) { return inspectUrl(value, 'Image source', IMAGE_SCHEMES, true); }

const flatten = (items) => items.flat(Infinity).filter(x => x !== null && x !== undefined && x !== false && x !== true);
const isDomNode = value => value && typeof value === 'object' && Number.isInteger(value.nodeType);
const isVNode = value => Boolean(value && typeof value === 'object' && value.__paxiNode === true);

export function h(type, props = {}, ...children) {
  if (typeof type === 'function') return type({ ...(props || {}), children: flatten(children) });
  const safeType = assertSafeElementType(type);
  return { __paxiNode: true, type: safeType, props: props || {}, children: flatten(children) };
}
const cls = (base, extra) => [base, extra].filter(Boolean).join(' ');

function normalizeKey(value) {
  if (typeof value === 'string' && value.trim()) return `s:${value}`;
  if (typeof value === 'number' && Number.isFinite(value)) return `n:${value}`;
  throw new TypeError('A keyed each() item must have a non-empty string or finite number key');
}

export const UI = {
  h,
  fragment: (...children) => flatten(children),
  each: (items, renderItem, keySelector) => {
    if (!Array.isArray(items)) return [];
    if (typeof renderItem !== 'function') throw new TypeError('each() requires a render callback');
    if (keySelector === undefined) return items.map((item, index) => renderItem(item, index));
    if (typeof keySelector !== 'function') throw new TypeError('each() key selector must be a function');
    const seen = new Set();
    return items.map((item, index) => {
      const key = keySelector(item, index);
      const normalized = normalizeKey(key);
      if (seen.has(normalized)) throw new TypeError(`Duplicate key in each(): ${String(key)}`);
      seen.add(normalized);
      const rendered = flatten([renderItem(item, index)]);
      if (rendered.length !== 1 || !isVNode(rendered[0])) {
        throw new TypeError('A keyed each() callback must render exactly one root UI component per item');
      }
      return { ...rendered[0], props: { ...rendered[0].props, key } };
    });
  },
  when: (condition, renderTrue, renderFalse = () => null) => (condition ? renderTrue : renderFalse)(),
  text: (value, props = {}) => h('span', props, value == null ? '' : String(value)),
  paragraph: (value, props = {}) => h('p', props, value == null ? '' : String(value)),
  heading: (value, level = 2, props = {}) => h(`h${Math.min(6, Math.max(1, Number(level) || 2))}`, props, value),
  button: (label, onClick, props = {}) => h('button', { type: 'button', ...props, onClick, className: cls('paxi-button', [props.className, props.variant ? `paxi-button--${props.variant}` : ''].filter(Boolean).join(' ')) }, label),
  iconButton: (label, onClick, props = {}) => h('button', { type: 'button', ...props, 'aria-label': props['aria-label'] || label, onClick, className: cls('paxi-icon-button', props.className) }, label),
  card: (...children) => h('section', { className: 'paxi-card' }, ...children),
  section: (...children) => h('section', { className: 'paxi-section' }, ...children),
  header: (...children) => h('header', { className: 'paxi-header' }, ...children),
  footer: (...children) => h('footer', { className: 'paxi-footer' }, ...children),
  main: (...children) => h('main', { className: 'paxi-main' }, ...children),
  nav: (...children) => h('nav', { className: 'paxi-nav' }, ...children),
  form: (props = {}, ...children) => h('form', { className: 'paxi-form', ...props }, ...children),
  badge: (label, tone = 'neutral') => h('span', { className: `paxi-badge paxi-badge--${tone}` }, label),
  stat: (label, value, detail = '', tone = 'default') => h('article', { className: `paxi-card paxi-stat paxi-stat--${tone}` }, h('span', { className: 'paxi-muted' }, label), h('strong', {}, value), h('small', { className: 'paxi-muted' }, detail)),
  row: (...children) => h('div', { className: 'paxi-row' }, ...children),
  column: (...children) => h('div', { className: 'paxi-column' }, ...children),
  grid: (children, props = {}) => h('div', { className: 'paxi-grid', style: { '--paxi-columns': props.columns || 2, ...(props.style || {}) } }, ...children),
  container: (...children) => h('div', { className: 'paxi-container' }, ...children),
  input: (props = {}) => h('input', { className: 'paxi-input', ...props }),
  textarea: (props = {}) => h('textarea', { className: 'paxi-input', rows: 8, ...props }),
  select: (options = [], props = {}) => h('select', { className: 'paxi-input', ...props }, ...options.map(o => h('option', { value: typeof o === 'string' ? o : o.value }, typeof o === 'string' ? o : o.label))),
  label: (caption, control, props = {}) => h('label', { className: 'paxi-field', ...props }, h('span', { className: 'paxi-field-label' }, caption), control),
  avatar: (initials, props = {}) => h('span', { className: 'paxi-avatar', ...props }, initials),
  divider: () => h('hr', { className: 'paxi-divider' }),
  image: (src, alt = '', props = {}) => {
    const source = props.src ?? src;
    if (source != null) assertSafeImageSrc(String(source));
    const imageProps = { ...props };
    delete imageProps.src;
    return h('img', { src: source, alt: props.alt ?? alt, loading: props.loading ?? 'lazy', ...imageProps });
  },
  link: (label, href = '#', props = {}, onClick) => {
    const target = typeof href === 'string' && href.startsWith('/') && !href.startsWith('//') ? `#${href}` : href;
    assertSafeHref(target);
    const linkProps = { ...props };
    delete linkProps.href;
    const rel = props.target === '_blank'
      ? [...new Set(`${props.rel || ''} noopener noreferrer`.trim().split(/\s+/))].join(' ')
      : props.rel;
    return h('a', { href: target, className: 'paxi-link', ...linkProps, ...(rel ? { rel } : {}), onClick }, label);
  },
  spacer: (size = 16) => h('div', { className: 'paxi-spacer', style: { minHeight: `${Math.max(0, Number(size) || 0)}px` } }),
  empty: (title, detail = '') => h('div', { className: 'paxi-empty' }, h('strong', {}, title), h('span', {}, detail)),
  table: (columns, rows, props = {}) => h('div', { className: 'paxi-table-wrap' }, h('table', { className: 'paxi-table', ...props }, h('thead', {}, h('tr', {}, ...columns.map(c => h('th', { scope: 'col' }, c.label)))), h('tbody', {}, ...rows.map(row => h('tr', {}, ...columns.map(c => h('td', {}, c.render ? c.render(row[c.key], row) : String(row[c.key] ?? ''))))))))
};

function eventMap(props = {}) {
  const events = new Map();
  for (const [key, value] of Object.entries(props)) {
    if (key === 'on' && value && typeof value === 'object') {
      for (const [name, fn] of Object.entries(value)) if (typeof fn === 'function') events.set(name.toLowerCase(), fn);
    } else if (/^on[A-Z]/.test(key) && typeof value === 'function') {
      events.set(key.slice(2).toLowerCase(), value);
    }
  }
  return events;
}

function setEventListeners(el, previousProps = {}, nextProps = {}) {
  const previous = eventMap(previousProps);
  const next = eventMap(nextProps);
  let attached = elementListeners.get(el);
  if (!attached) { attached = new Map(); elementListeners.set(el, attached); }
  for (const [event, fn] of previous) {
    if (next.get(event) !== fn) {
      const existing = attached.get(event) || fn;
      el.removeEventListener?.(event, existing);
      attached.delete(event);
    }
  }
  for (const [event, fn] of next) {
    if (previous.get(event) !== fn) {
      el.addEventListener?.(event, fn);
      attached.set(event, fn);
    }
  }
}

function applyRef(el, previous, next) {
  if (previous === next) return;
  if (typeof previous === 'function') previous(null);
  else if (previous && typeof previous === 'object' && 'current' in previous) previous.current = null;
  if (typeof next === 'function') next(el);
  else if (next && typeof next === 'object' && 'current' in next) next.current = el;
  if (next) elementRefs.set(el, next);
}

function setProp(el, key, value) {
  if (key === 'key' || key === 'children' || key === 'ref' || key === 'on' || /^on[A-Z]/.test(key)) return;
  if (value == null) { removeProp(el, key); return; }
  if (key === 'className') { el.className = value; return; }
  if (key === 'htmlFor') { el.setAttribute('for', String(value)); return; }
  if (key === 'noValidate') { el.noValidate = Boolean(value); if (value) el.setAttribute('novalidate', ''); else el.removeAttribute('novalidate'); return; }
  if (key === 'href') { el.setAttribute('href', assertSafeHref(String(value))); return; }
  if (key === 'src') { el.setAttribute('src', assertSafeImageSrc(String(value))); return; }
  if (key === 'style' && typeof value === 'object') { for (const [name, item] of Object.entries(value)) el.style[name] = item; return; }
  if (key === 'dataset' && typeof value === 'object') { for (const [name, item] of Object.entries(value)) el.dataset[name] = String(item); return; }
  if (key === 'value' && 'value' in el) { if (el.value !== String(value)) el.value = value; return; }
  if (key === 'checked' && 'checked' in el) { el.checked = Boolean(value); return; }
  if (['disabled', 'hidden', 'required', 'multiple', 'selected'].includes(key)) {
    el[key] = Boolean(value);
    if (value) el.setAttribute(key, ''); else el.removeAttribute(key);
    return;
  }
  if (key.startsWith('aria-') || key.startsWith('data-') || ['role','href','target','rel','type','name','placeholder','title','id','for','colspan','scope','tabindex','alt','width','height','autocomplete','min','max'].includes(key.toLowerCase())) {
    el.setAttribute(key, String(value));
  }
}

function removeProp(el, key) {
  if (key === 'className') { el.className = ''; return; }
  if (key === 'htmlFor') { el.removeAttribute?.('for'); return; }
  if (key === 'noValidate') { el.noValidate = false; el.removeAttribute?.('novalidate'); return; }
  if (key === 'style') { if (el.style?.cssText !== undefined) el.style.cssText = ''; else for (const name of Object.keys(el.style || {})) delete el.style[name]; return; }
  if (key === 'dataset') { for (const name of Object.keys(el.dataset || {})) delete el.dataset[name]; return; }
  if (['value', 'checked', 'disabled', 'hidden', 'required', 'multiple', 'selected'].includes(key) && key in el) el[key] = key === 'value' ? '' : false;
  el.removeAttribute?.(key);
}

function patchProps(el, previous = {}, next = {}) {
  setEventListeners(el, previous, next);
  for (const [key, value] of Object.entries(previous)) {
    if (key === 'ref' || key === 'on' || /^on[A-Z]/.test(key) || key === 'key') continue;
    if (!Object.hasOwn(next, key)) removeProp(el, key);
    else if (key === 'style' && value && next[key] && typeof value === 'object' && typeof next[key] === 'object') {
      for (const oldName of Object.keys(value)) if (!Object.hasOwn(next[key], oldName)) el.style[oldName] = '';
    }
  }
  for (const [key, value] of Object.entries(next)) {
    if (key === 'ref') continue;
    if (key === 'on' || /^on[A-Z]/.test(key)) continue;
    if (previous[key] !== value || key === 'style' || key === 'dataset') setProp(el, key, value);
  }
  applyRef(el, previous.ref, next.ref);
}

function normalizeChildren(tree, output = []) {
  if (Array.isArray(tree)) {
    for (const child of tree) normalizeChildren(child, output);
  } else if (tree !== null && tree !== undefined && tree !== false && tree !== true) output.push(tree);
  return output;
}

function keyOf(node) {
  if (!isVNode(node) || node.props?.key == null) return null;
  return normalizeKey(node.props.key);
}

function createDom(node, doc) {
  if (isDomNode(node)) return node;
  if (typeof node === 'string' || typeof node === 'number') return doc.createTextNode(String(node));
  if (!isVNode(node)) return doc.createTextNode(String(node ?? ''));
  const el = doc.createElement(assertSafeElementType(node.type));
  for (const [key, value] of Object.entries(node.props || {})) {
    if (key === 'ref') applyRef(el, undefined, value); else if (key === 'on' || /^on[A-Z]/.test(key)) setEventListeners(el, {}, { [key]: value }); else setProp(el, key, value);
  }
  reconcileChildren(el, [], normalizeChildren(node.children), doc);
  return el;
}

function patchNode(parent, oldNode, nextNode, domNode, doc) {
  if (isDomNode(nextNode)) {
    if (nextNode === domNode) return domNode;
    parent.replaceChild(nextNode, domNode);
    return nextNode;
  }
  const oldText = typeof oldNode === 'string' || typeof oldNode === 'number';
  const nextText = typeof nextNode === 'string' || typeof nextNode === 'number';
  if (oldText && nextText) {
    const value = String(nextNode);
    if (domNode.nodeValue !== value) domNode.nodeValue = value;
    return domNode;
  }
  if (isVNode(oldNode) && isVNode(nextNode) && oldNode.type === nextNode.type && domNode.nodeType === 1) {
    patchProps(domNode, oldNode.props || {}, nextNode.props || {});
    reconcileChildren(domNode, normalizeChildren(oldNode.children), normalizeChildren(nextNode.children), doc);
    return domNode;
  }
  const replacement = createDom(nextNode, doc);
  parent.replaceChild(replacement, domNode);
  return replacement;
}

function reconcileChildren(parent, oldChildren, nextChildren, doc) {
  const oldDom = Array.from(parent.childNodes || []);
  const keyed = new Map();
  const unkeyed = [];
  oldChildren.forEach((child, index) => {
    const key = keyOf(child);
    if (key !== null) {
      if (keyed.has(key)) throw new TypeError(`Duplicate existing key during reconciliation: ${key}`);
      keyed.set(key, { child, dom: oldDom[index], used: false });
    } else unkeyed.push({ child, dom: oldDom[index], used: false });
  });

  const seen = new Set();
  let unkeyedIndex = 0;
  const nextDom = [];
  const retained = new Set();
  for (const child of nextChildren) {
    const key = keyOf(child);
    let match;
    if (key !== null) {
      if (seen.has(key)) throw new TypeError(`Duplicate key during reconciliation: ${key}`);
      seen.add(key);
      match = keyed.get(key);
    } else {
      while (unkeyedIndex < unkeyed.length && unkeyed[unkeyedIndex].used) unkeyedIndex++;
      match = unkeyed[unkeyedIndex++];
    }
    let dom;
    if (match && !match.used && match.dom) {
      match.used = true;
      dom = patchNode(parent, match.child, child, match.dom, doc);
      retained.add(match.dom);
      retained.add(dom);
    } else {
      dom = createDom(child, doc);
      retained.add(dom);
    }
    nextDom.push(dom);
  }

  // Remove old nodes that were not matched before moving retained nodes.
  for (const child of oldDom) if (!retained.has(child) && child.parentNode === parent) parent.removeChild(child);
  let cursor = null;
  for (let index = nextDom.length - 1; index >= 0; index--) {
    const node = nextDom[index];
    if (node.parentNode !== parent || node.nextSibling !== cursor) parent.insertBefore(node, cursor);
    cursor = node;
  }
}

export function createElement(node, doc = globalThis.document) {
  if (!doc) throw new Error('Vundeka UI requires a DOM document');
  if (Array.isArray(node)) {
    const fragment = doc.createDocumentFragment();
    node.forEach(child => fragment.append(createElement(child, doc)));
    return fragment;
  }
  return createDom(node, doc);
}

export function render(tree, root) {
  if (!root) throw new Error('Vundeka UI render target was not found');
  const doc = root.ownerDocument || globalThis.document;
  if (!doc) throw new Error('Vundeka UI requires a DOM document');
  const previous = renderedRoots.get(root);
  const active = doc.activeElement;
  const binding = active?.getAttribute?.('data-vdk-state');
  const selectionStart = typeof active?.selectionStart === 'number' ? active.selectionStart : null;
  const selectionEnd = typeof active?.selectionEnd === 'number' ? active.selectionEnd : null;
  const oldChildren = previous ? normalizeChildren(previous.tree) : [];
  if (!previous) root.replaceChildren?.();
  reconcileChildren(root, oldChildren, normalizeChildren(tree), doc);
  renderedRoots.set(root, { tree });
  if (binding && !root.contains?.(active)) {
    const next = [...(root.querySelectorAll?.('[data-vdk-state]') || [])].find(node => node.getAttribute('data-vdk-state') === binding);
    if (next) {
      next.focus?.();
      if (selectionStart !== null && typeof next.setSelectionRange === 'function') {
        try { next.setSelectionRange(selectionStart, selectionEnd); } catch { /* some input types do not support selection */ }
      }
    }
  }
  return root;
}

// Stable, named Vundeka UI API. The original UI object remains available for alpha compatibility.
let generatedFieldId = 0;
const componentChildren = props => Array.isArray(props?.children) ? props.children : props?.children == null ? [] : [props.children];
const componentProps = (props, excluded = []) => {
  const output = { ...(props || {}) };
  for (const key of ['children', ...excluded]) delete output[key];
  return output;
};
const safeClass = (base, extra) => [base, extra].filter(Boolean).join(' ');

export function Button(props = {}) {
  const { children, variant = 'primary', size = 'md', type = 'button', loading = false, disabled = false, className, ...rest } = props;
  if (!['primary', 'secondary', 'ghost', 'danger'].includes(variant)) throw new TypeError(`Unsupported Button variant: ${variant}`);
  if (!['sm', 'md', 'lg'].includes(size)) throw new TypeError(`Unsupported Button size: ${size}`);
  if (!['button', 'submit', 'reset'].includes(type)) throw new TypeError(`Unsupported Button type: ${type}`);
  return h('button', {
    ...rest, type, disabled: Boolean(disabled || loading), 'aria-busy': loading ? 'true' : undefined,
    className: safeClass(`vdk-button vdk-button--${variant} vdk-button--${size}`, className)
  }, ...(componentChildren(props).length ? componentChildren(props) : ['Button']));
}

export function Badge(props = {}) {
  const { children, tone = 'neutral', className, ...rest } = props;
  if (!['neutral', 'success', 'warning', 'danger', 'info'].includes(tone)) throw new TypeError(`Unsupported Badge tone: ${tone}`);
  return h('span', { ...rest, className: safeClass(`vdk-badge vdk-badge--${tone}`, className) }, ...componentChildren(props));
}

export function Card(props = {}) {
  const { as = 'section', className, ...rest } = props;
  return h(as, { ...componentProps(rest), className: safeClass('vdk-card', className) }, ...componentChildren(props));
}

export function Stack(props = {}) {
  const { gap = '1rem', align, justify, className, ...rest } = props;
  return h('div', { ...componentProps(rest), className: safeClass('vdk-stack', className), style: { gap, alignItems: align, justifyContent: justify, ...(props.style || {}) } }, ...componentChildren(props));
}

export function Inline(props = {}) {
  const { gap = '0.75rem', align = 'center', justify, wrap = true, className, ...rest } = props;
  return h('div', { ...componentProps(rest), className: safeClass('vdk-inline', className), style: { gap, alignItems: align, justifyContent: justify, flexWrap: wrap ? 'wrap' : 'nowrap', ...(props.style || {}) } }, ...componentChildren(props));
}

export function Grid(props = {}) {
  const { columns = 2, gap = '1rem', minColumnWidth = '15rem', className, ...rest } = props;
  const count = Number(columns);
  if (!Number.isInteger(count) || count < 1 || count > 12) throw new RangeError('Grid columns must be an integer from 1 to 12');
  return h('div', { ...componentProps(rest), className: safeClass('vdk-grid', className), style: { '--vdk-grid-columns': count, '--vdk-grid-gap': gap, '--vdk-grid-min-column': minColumnWidth, ...(props.style || {}) } }, ...componentChildren(props));
}

export function Container(props = {}) {
  const { width = 'wide', className, ...rest } = props;
  if (!['narrow', 'wide', 'full'].includes(width)) throw new TypeError(`Unsupported Container width: ${width}`);
  return h('div', { ...componentProps(rest), className: safeClass(`vdk-container vdk-container--${width}`, className) }, ...componentChildren(props));
}

export function Heading(props = {}) {
  const { level = 2, children, className, ...rest } = props;
  if (!Number.isInteger(level) || level < 1 || level > 6) throw new RangeError('Heading level must be an integer from 1 to 6');
  return h(`h${level}`, { ...rest, className: safeClass('vdk-heading', className) }, ...componentChildren(props));
}

export function Text(props = {}) {
  const { as = 'p', muted = false, className, ...rest } = props;
  return h(as, { ...componentProps(rest), className: safeClass(muted ? 'vdk-text vdk-text--muted' : 'vdk-text', className) }, ...componentChildren(props));
}

export function TextField(props = {}) {
  const { id, label, description, error, required = false, className, ...inputProps } = props;
  const fieldId = id || `vdk-field-${++generatedFieldId}`;
  const descriptionId = description ? `${fieldId}-description` : undefined;
  const errorId = error ? `${fieldId}-error` : undefined;
  const describedBy = [inputProps['aria-describedby'], descriptionId, errorId].filter(Boolean).join(' ') || undefined;
  const control = h('input', { ...inputProps, id: fieldId, required, 'aria-invalid': error ? 'true' : inputProps['aria-invalid'], 'aria-describedby': describedBy, className: safeClass('vdk-control', inputProps.className) });
  return h('div', { className: safeClass('vdk-field', className) },
    label ? h('label', { className: 'vdk-field__label', htmlFor: fieldId }, label, required ? h('span', { 'aria-hidden': 'true', className: 'vdk-required' }, ' *') : null) : null,
    control,
    description ? h('p', { id: descriptionId, className: 'vdk-field__hint' }, description) : null,
    error ? h('p', { id: errorId, className: 'vdk-field__error', role: 'alert' }, error) : null
  );
}

export function SelectField(props = {}) {
  const { id, label, options = [], description, error, required = false, className, ...selectProps } = props;
  const fieldId = id || `vdk-select-${++generatedFieldId}`;
  const descriptionId = description ? `${fieldId}-description` : undefined;
  const errorId = error ? `${fieldId}-error` : undefined;
  const describedBy = [selectProps['aria-describedby'], descriptionId, errorId].filter(Boolean).join(' ') || undefined;
  return h('div', { className: safeClass('vdk-field', className) },
    label ? h('label', { className: 'vdk-field__label', htmlFor: fieldId }, label, required ? h('span', { 'aria-hidden': 'true', className: 'vdk-required' }, ' *') : null) : null,
    h('select', { ...selectProps, id: fieldId, required, 'aria-invalid': error ? 'true' : selectProps['aria-invalid'], 'aria-describedby': describedBy, className: safeClass('vdk-control', selectProps.className) },
      ...options.map(option => typeof option === 'string'
        ? h('option', { value: option }, option)
        : h('option', { value: option.value, disabled: Boolean(option.disabled) }, option.label ?? option.value)
      )
    ),
    description ? h('p', { id: descriptionId, className: 'vdk-field__hint' }, description) : null,
    error ? h('p', { id: errorId, className: 'vdk-field__error', role: 'alert' }, error) : null
  );
}

export function Alert(props = {}) {
  const { tone = 'info', role, className, ...rest } = props;
  if (!['info', 'success', 'warning', 'danger'].includes(tone)) throw new TypeError(`Unsupported Alert tone: ${tone}`);
  return h('div', { ...componentProps(rest), role: role || (tone === 'danger' ? 'alert' : 'status'), className: safeClass(`vdk-alert vdk-alert--${tone}`, className) }, ...componentChildren(props));
}

export function Skeleton(props = {}) {
  const { width = '100%', height = '1rem', radius = '0.5rem', className, ...rest } = props;
  return h('span', { ...componentProps(rest), 'aria-hidden': 'true', className: safeClass('vdk-skeleton', className), style: { width, height, borderRadius: radius, ...(props.style || {}) } });
}

export function Avatar(props = {}) {
  const { name, initials, size = '2.5rem', className, ...rest } = props;
  const text = initials || String(name || '?').trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  return h('span', { ...componentProps(rest), role: 'img', 'aria-label': props['aria-label'] || name || 'User avatar', className: safeClass('vdk-avatar', className), style: { width: size, height: size, ...(props.style || {}) } }, text);
}

export function Divider(props = {}) {
  return h('hr', { ...props, className: safeClass('vdk-divider', props.className), 'aria-orientation': props.orientation || 'horizontal' });
}

export function EmptyState(props = {}) {
  const { title, description, className, children, ...rest } = props;
  return h('section', { ...rest, className: safeClass('vdk-empty-state', className) },
    h('strong', {}, title || 'Nothing here yet'),
    description ? h('p', {}, description) : null,
    ...(children == null ? [] : componentChildren({ children }))
  );
}

export function Stat(props = {}) {
  const { label, value, detail, tone = 'default', className, ...rest } = props;
  return h('article', { ...rest, className: safeClass(`vdk-stat vdk-stat--${tone}`, className) },
    h('span', { className: 'vdk-stat__label' }, label ?? ''),
    h('strong', { className: 'vdk-stat__value' }, value ?? '—'),
    detail ? h('small', { className: 'vdk-stat__detail' }, detail) : null
  );
}

export function Table(props = {}) {
  const { columns = [], rows = [], caption, className, ...rest } = props;
  return h('div', { className: 'vdk-table-wrap' }, h('table', { ...rest, className: safeClass('vdk-table', className) },
    caption ? h('caption', {}, caption) : null,
    h('thead', {}, h('tr', {}, ...columns.map(column => h('th', { scope: 'col' }, column.label ?? column.key)))),
    h('tbody', {}, ...rows.map(row => h('tr', {}, ...columns.map(column => h('td', {}, column.render ? column.render(row[column.key], row) : String(row[column.key] ?? ''))))))
  ));
}

export const VundekaUI = Object.freeze({ Button, Badge, Card, Stack, Inline, Grid, Container, Heading, Text, TextField, SelectField, Alert, Skeleton, Avatar, Divider, EmptyState, Stat, Table });
Object.assign(UI, { Button, Badge, Card, Stack, Inline, Grid, Container, Heading, Text, TextField, SelectField, Alert, Skeleton, Avatar, Divider, EmptyState, Stat, Table });
