const VNODE = Symbol.for("vundeka.vnode");
const TEXT = Symbol.for("vundeka.text");
const RAW_NODE = Symbol.for("vundeka.dom-node");
export const Fragment = Symbol.for("vundeka.fragment");

function flatten(values, output = []) {
  for (const value of values) {
    if (Array.isArray(value)) flatten(value, output);
    else if (value !== null && value !== undefined && typeof value !== "boolean") {
      output.push(value);
    }
  }
  return output;
}

function normalizeChild(value) {
  if (value && value.$$typeof === VNODE) return value;
  if (value && (value.nodeType === 1 || value.nodeType === 3)) {
    return Object.freeze({
      $$typeof: VNODE, type: RAW_NODE, props: Object.freeze({}),
      key: null, children: [], node: value
    });
  }
  if (["string", "number", "bigint"].includes(typeof value)) {
    return Object.freeze({ $$typeof: VNODE, type: TEXT, props: Object.freeze({}), key: null, children: [], value: String(value) });
  }
  throw new TypeError("Virtual children must be Vundeka nodes, text, numbers, or arrays of them");
}

/**
 * Creates a lightweight immutable Vundeka virtual node.
 * Use h("tag", props, ...children) or h(Component, props, ...children).
 * Sibling keys must be unique and stable between renders.
 */
export function h(type, props, ...children) {
  if (typeof type !== "string" && typeof type !== "function" && type !== Fragment) {
    throw new TypeError("A virtual node type must be a tag, component function, or Fragment");
  }
  if (props === null || props === undefined) props = {};
  if (typeof props !== "object" || Array.isArray(props)) {
    throw new TypeError("Virtual node props must be an object");
  }

  const childValues = children.length ? children : (props.children === undefined ? [] : [props.children]);
  const normalizedChildren = flatten(childValues).map(normalizeChild);
  const key = props.key === undefined || props.key === null ? null : String(props.key);
  const cleanProps = { ...props };
  delete cleanProps.children;
  delete cleanProps.key;

  return Object.freeze({
    $$typeof: VNODE,
    type,
    props: Object.freeze(cleanProps),
    key,
    children: Object.freeze(normalizedChildren)
  });
}

export function isVNode(value) {
  return Boolean(value && value.$$typeof === VNODE);
}

export function text(value) {
  return normalizeChild(value);
}

export function isRawNode(value) {
  return Boolean(value && value.$$typeof === VNODE && value.type === RAW_NODE);
}
