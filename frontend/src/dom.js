import { bindDOMEvent, syncDOMEvents } from "./dom-events.js";
import { Fragment, isVNode } from "./vdom.js";

function assertObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(label + " must be an object");
  }
}

function nodeKey(node) {
  if (!node) return null;
  if (node.__vdkKey !== undefined && node.__vdkKey !== null) return String(node.__vdkKey);
  const value = node.getAttribute?.("data-vdk-key");
  return value === null || value === undefined ? null : String(value);
}

function compatible(current, desired) {
  return Boolean(current && desired &&
    current.nodeType === desired.nodeType &&
    (current.nodeType !== 1 ||
      (current.nodeName === desired.nodeName && current.namespaceURI === desired.namespaceURI)));
}

function childNodes(node) {
  return Array.from(node.childNodes ?? node.children ?? []);
}

function validateUniqueKeys(nodes, label) {
  const keys = new Set();
  for (const node of nodes) {
    const key = nodeKey(node);
    if (key === null) continue;
    if (keys.has(key)) throw new Error("Duplicate sibling key '" + key + "' in " + label);
    keys.add(key);
  }
}

function validateTreeKeys(rootNode) {
  function visit(node) {
    const children = childNodes(node);
    validateUniqueKeys(children, "virtual DOM tree");
    for (const child of children) visit(child);
  }
  visit(rootNode);
}

function syncAttributes(current, desired) {
  if (!current.attributes || !desired.attributes) return;
  const wanted = new Map(Array.from(desired.attributes, attribute => [attribute.name, attribute.value]));
  for (const attribute of Array.from(current.attributes)) {
    if (!wanted.has(attribute.name)) current.removeAttribute(attribute.name);
  }
  for (const [name, value] of wanted) {
    if (current.getAttribute(name) !== value) current.setAttribute(name, value);
  }
}

const synchronizedProperties = [
  "value", "checked", "selected", "disabled", "required", "readOnly",
  "multiple", "type", "name", "placeholder", "min", "max", "step",
  "autocomplete", "tabIndex"
];

function syncProperties(current, desired) {
  for (const property of synchronizedProperties) {
    if (!(property in desired) || !(property in current)) continue;
    const value = desired[property];
    if (current[property] !== value) {
      try { current[property] = value; } catch {}
    }
  }
}

function placeAt(parent, node, index) {
  const current = childNodes(parent)[index] ?? null;
  if (current === node) return;
  if (typeof parent.insertBefore === "function") parent.insertBefore(node, current);
  else if (typeof parent.appendChild === "function") parent.appendChild(node);
  else throw new TypeError("DOM parent must support insertBefore() or appendChild()");
}

function replaceNode(parent, current, desired) {
  if (typeof parent.replaceChild === "function") {
    parent.replaceChild(desired, current);
    return desired;
  }
  if (typeof parent.insertBefore === "function" && typeof parent.removeChild === "function") {
    parent.insertBefore(desired, current);
    parent.removeChild(current);
    return desired;
  }
  throw new TypeError("DOM parent must support child replacement");
}

function patchNode(parent, current, desired) {
  if (!compatible(current, desired)) return replaceNode(parent, current, desired);

  if (current.nodeType === 3 || current.nodeType === 8) {
    if (current.nodeValue !== desired.nodeValue) current.nodeValue = desired.nodeValue;
    return current;
  }
  if (current.nodeType !== 1) return current;

  syncAttributes(current, desired);
  syncDOMEvents(current, desired);
  const key = nodeKey(desired);
  if (key === null) delete current.__vdkKey;
  else current.__vdkKey = key;

  patchChildren(current, childNodes(desired));
  syncProperties(current, desired);
  return current;
}

/** Reconcile siblings by stable key; unkeyed children match in order by node type. */
function patchChildren(parent, desiredChildren) {
  const previousChildren = childNodes(parent);
  validateUniqueKeys(previousChildren, "existing DOM children");
  validateUniqueKeys(desiredChildren, "new DOM children");

  const keyed = new Map();
  const unkeyed = [];
  for (const child of previousChildren) {
    const key = nodeKey(child);
    if (key === null) unkeyed.push(child);
    else keyed.set(key, child);
  }

  const used = new Set();
  const nextChildren = [];
  let unkeyedCursor = 0;

  for (const desired of desiredChildren) {
    const key = nodeKey(desired);
    let candidate = null;

    if (key !== null) {
      candidate = keyed.get(key) ?? null;
      if (candidate && (!compatible(candidate, desired) || used.has(candidate))) candidate = null;
    } else {
      while (unkeyedCursor < unkeyed.length) {
        const possible = unkeyed[unkeyedCursor++];
        if (!used.has(possible) && compatible(possible, desired)) {
          candidate = possible;
          break;
        }
      }
    }

    let next;
    if (candidate) {
      used.add(candidate);
      next = patchNode(parent, candidate, desired);
    } else {
      next = desired;
    }
    nextChildren.push(next);
  }

  for (let index = 0; index < nextChildren.length; index += 1) {
    placeAt(parent, nextChildren[index], index);
  }

  for (const previous of previousChildren) {
    if (!used.has(previous) && previous.parentNode === parent && !nextChildren.includes(previous)) {
      parent.removeChild(previous);
    }
  }
}

function propertyToAttribute(name) {
  if (name === "className") return "class";
  if (name === "htmlFor") return "for";
  return name;
}

function setStyle(element, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Virtual style must be an object of CSS property values");
  }
  if (!element.style || typeof element.style.setProperty !== "function") {
    throw new TypeError("This DOM element does not support inline styles");
  }
  for (const [property, rawValue] of Object.entries(value)) {
    if (!/^(?:--[a-z0-9-]+|[a-z][a-zA-Z0-9]*)$/.test(property)) {
      throw new TypeError("Invalid CSS property: " + property);
    }
    if (rawValue === null || rawValue === undefined || rawValue === false) continue;
    const cssName = property.startsWith("--")
      ? property
      : property.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase());
    const cssValue = typeof rawValue === "number" ? String(rawValue) : rawValue;
    if (typeof cssValue !== "string" || cssValue.length > 512) {
      throw new TypeError("CSS values must be strings or numbers no longer than 512 characters");
    }
    element.style.setProperty(cssName, cssValue);
  }
}

const booleanProperties = new Set([
  "disabled", "checked", "selected", "required", "multiple",
  "readOnly", "hidden", "open", "autoFocus"
]);

function applyVirtualProps(element, props) {
  for (const [name, value] of Object.entries(props)) {
    if (name === "key" || name === "children" || name === "ref") continue;
    if (name === "style") {
      if (value !== undefined && value !== null) setStyle(element, value);
      continue;
    }
    if (/^on[A-Z]/.test(name)) {
      const eventType = name.slice(2).replace(/^[A-Z]/, letter => letter.toLowerCase());
      if (value !== null && value !== undefined) bindDOMEvent(element, eventType, value);
      continue;
    }
    if (/^on/i.test(name)) throw new TypeError("Event handlers must use camelCase names such as onClick");
    const attribute = propertyToAttribute(name);
    if (booleanProperties.has(name)) {
      element[name] = value === true;
      if (value === true) element.setAttribute(attribute.toLowerCase(), "");
      else element.removeAttribute(attribute.toLowerCase());
      continue;
    }
    if (name === "value" || name === "tabIndex") {
      if (value !== undefined && value !== null) element[name] = value;
      continue;
    }
    if (value === undefined || value === null || value === false) {
      element.removeAttribute(attribute);
      continue;
    }
    if (!/^[a-zA-Z_:][a-zA-Z0-9:._-]*$/.test(attribute)) {
      throw new TypeError("Invalid virtual DOM property: " + name);
    }
    element.setAttribute(attribute, value === true ? "" : String(value));
  }
}

function renderVNode(vnode, documentRef) {
  if (!isVNode(vnode)) throw new TypeError("DOM renderer expected a Vundeka virtual node");

  if (vnode.type === Symbol.for("vundeka.text")) return documentRef.createTextNode(vnode.value);

  if (vnode.type === Fragment) {
    const fragment = documentRef.createElement("vdk-fragment");
    fragment.style.setProperty("display", "contents");
    if (vnode.key !== null) fragment.__vdkKey = vnode.key;
    for (const child of vnode.children) fragment.appendChild(renderVNode(child, documentRef));
    return fragment;
  }

  if (typeof vnode.type === "function") {
    const renderedChildren = vnode.children.map(child => renderVNode(child, documentRef));
    const componentProps = {
      ...vnode.props,
      children: renderedChildren.length === 0 ? undefined :
        renderedChildren.length === 1 ? renderedChildren[0] : renderedChildren
    };
    const result = vnode.type(componentProps);
    let element;
    if (isVNode(result)) element = renderVNode(result, documentRef);
    else if (result && result.nodeType === 1) element = result;
    else throw new TypeError("A Vundeka component must return a virtual node or DOM Element");
    if (vnode.key !== null) element.__vdkKey = vnode.key;
    return element;
  }

  if (!/^[a-z][a-z0-9-]*$/i.test(vnode.type)) {
    throw new TypeError("Invalid virtual element tag: " + vnode.type);
  }
  const element = documentRef.createElement(vnode.type);
  if (vnode.key !== null) element.__vdkKey = vnode.key;
  applyVirtualProps(element, vnode.props);
  for (const child of vnode.children) element.appendChild(renderVNode(child, documentRef));
  return element;
}

function captureFocus(documentRef, root) {
  const active = documentRef.activeElement;
  if (!active || !root.contains(active)) return null;
  const state = { node: active };
  try {
    if (typeof active.selectionStart === "number") {
      state.selectionStart = active.selectionStart;
      state.selectionEnd = active.selectionEnd;
      state.selectionDirection = active.selectionDirection;
    }
  } catch {}
  return state;
}

function restoreFocus(root, state) {
  if (!state || !root.contains(state.node)) return;
  if (typeof state.node.setSelectionRange === "function" &&
      Number.isInteger(state.selectionStart) && Number.isInteger(state.selectionEnd)) {
    try {
      state.node.setSelectionRange(state.selectionStart, state.selectionEnd, state.selectionDirection ?? "none");
    } catch {}
  }
}

/**
 * Renderer for Vundeka virtual nodes and legacy DOM-element components.
 * VNodes created with h() are reconciled by type and sibling key. Legacy UI
 * components also receive recursive keyed DOM reconciliation. Matching keyed
 * nodes are moved rather than recreated, retaining DOM identity and native
 * control state. This is a virtual-DOM renderer with a deliberately small API.
 */
export function createDOMRenderer(options = {}) {
  assertObject(options, "DOM renderer options");
  const documentRef = options.document ?? globalThis.document;
  if (!documentRef || typeof documentRef.createElement !== "function" ||
      typeof documentRef.createTextNode !== "function") {
    throw new TypeError("A browser document is required");
  }

  return Object.freeze({
    mount({ component, root, props = {} } = {}) {
      if (typeof component !== "function") {
        throw new TypeError("DOM components must be functions that return a virtual node or Element");
      }
      if (!root || typeof root.replaceChildren !== "function" ||
          typeof root.contains !== "function" || typeof root.removeChild !== "function") {
        throw new TypeError("A DOM mount root with replaceChildren(), contains(), and removeChild() is required");
      }
      assertObject(props, "DOM component props");

      let disposed = false;
      let currentElement = null;

      function render(nextProps) {
        const output = component(nextProps);
        const element = isVNode(output) ? renderVNode(output, documentRef) : output;
        if (!element || (element.nodeType !== 1 && element.nodeType !== 3)) {
          throw new TypeError("A DOM component must return one virtual node or DOM root");
        }
        if (element.ownerDocument && element.ownerDocument !== documentRef) {
          throw new TypeError("A DOM component must return a node from the renderer document");
        }
        return element;
      }

      currentElement = render(props);
      validateTreeKeys(currentElement);
      root.replaceChildren(currentElement);

      return Object.freeze({
        update(nextProps) {
          if (disposed) throw new Error("Cannot update a disposed DOM renderer");
          assertObject(nextProps, "Next DOM component props");
          const nextElement = render(nextProps);
          if (nextElement === currentElement) return;
          validateTreeKeys(nextElement);

          const focus = captureFocus(documentRef, root);
          if (compatible(currentElement, nextElement)) {
            currentElement = patchNode(root, currentElement, nextElement);
          } else {
            currentElement = replaceNode(root, currentElement, nextElement);
          }
          restoreFocus(root, focus);
        },

        dispose() {
          if (disposed) return;
          disposed = true;
          if (currentElement && currentElement.parentNode === root) root.removeChild(currentElement);
          currentElement = null;
        },

        get element() { return currentElement; },
        get isDisposed() { return disposed; }
      });
    }
  });
}
