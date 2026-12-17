import {
  bindDOMEvent, syncDOMEvents, snapshotDOMEvents, restoreDOMEvents,
  disposeDOMEvents, guardDOMEvents
} from "./dom-events.js";
import { Fragment, isRawNode, isVNode } from "./vdom.js";
import { createComponentRuntime, getContextProvider } from "./hooks.js";
import { isAsyncComponent, isErrorBoundary, renderBoundaryFallback } from "./async-components.js";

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

function syncProperties(current, desired, preserveUserInput = false) {
  for (const property of synchronizedProperties) {
    if (!(property in desired) || !(property in current)) continue;
    const value = desired[property];
    if (preserveUserInput && property === "value" &&
        "defaultValue" in current && current.value !== current.defaultValue) continue;
    if (preserveUserInput && property === "checked" &&
        "defaultChecked" in current && current.checked !== current.defaultChecked) continue;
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

function patchNode(parent, current, desired, pendingDisposals, hydrating = false, mismatchReporter = null, path = "$root") {
  if (!compatible(current, desired)) {
    if (hydrating) mismatchReporter?.({
      reason: "node-type-mismatch",
      path,
      expectedNodeName: desired?.nodeName ?? null,
      actualNodeName: current?.nodeName ?? null,
      expectedNodeType: desired?.nodeType ?? null,
      actualNodeType: current?.nodeType ?? null
    });
    pendingDisposals.push(current);
    return replaceNode(parent, current, desired);
  }

  if (current.nodeType === 3 || current.nodeType === 8) {
    if (current.nodeValue !== desired.nodeValue) {
      if (hydrating) mismatchReporter?.({
        reason: "text-mismatch",
        path,
        expectedText: desired.nodeValue ?? "",
        actualText: current.nodeValue ?? ""
      });
      current.nodeValue = desired.nodeValue;
    }
    return current;
  }
  if (current.nodeType !== 1) return current;

  if (hydrating && mismatchReporter) {
    const existingAttributes = new Map(Array.from(current.attributes || [], item => [item.name, item.value]));
    const desiredAttributes = new Map(Array.from(desired.attributes || [], item => [item.name, item.value]));
    const names = new Set([...existingAttributes.keys(), ...desiredAttributes.keys()]);
    for (const name of names) {
      const actualValue = existingAttributes.has(name) ? existingAttributes.get(name) : null;
      const expectedValue = desiredAttributes.has(name) ? desiredAttributes.get(name) : null;
      if (actualValue !== expectedValue) mismatchReporter({
        reason: "attribute-mismatch",
        path,
        attribute: name,
        expectedValue,
        actualValue
      });
    }
  }
  syncAttributes(current, desired);
  syncDOMEvents(current, desired);
  const key = nodeKey(desired);
  if (key === null) delete current.__vdkKey;
  else current.__vdkKey = key;

  patchChildren(current, childNodes(desired), pendingDisposals, hydrating, mismatchReporter, path);
  syncProperties(current, desired, hydrating);
  return current;
}

/** Reconcile siblings by stable key; unkeyed children match in order by node type. */
function patchChildren(parent, desiredChildren, pendingDisposals, hydrating = false, mismatchReporter = null, path = "$root") {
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

  for (let index = 0; index < desiredChildren.length; index += 1) {
    const desired = desiredChildren[index];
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

    const childPath = path + "/" + (key === null ? "i:" + index : "k:" + key);
    if (!candidate && hydrating) {
      mismatchReporter?.({
        reason: "missing-child",
        path: childPath,
        expectedNodeName: desired.nodeName ?? null,
        expectedNodeType: desired.nodeType ?? null,
        key
      });
    }

    let next;
    if (candidate) {
      used.add(candidate);
      next = patchNode(parent, candidate, desired, pendingDisposals, hydrating, mismatchReporter, childPath);
    } else {
      next = desired;
    }
    nextChildren.push(next);
  }

  if (hydrating && mismatchReporter) {
    previousChildren.forEach((previous, index) => {
      if (used.has(previous)) return;
      mismatchReporter({
        reason: "unexpected-child",
        path: path + "/actual:" + index,
        actualNodeName: previous.nodeName ?? null,
        actualNodeType: previous.nodeType ?? null,
        key: nodeKey(previous)
      });
    });
  }

  for (let index = 0; index < nextChildren.length; index += 1) {
    placeAt(parent, nextChildren[index], index);
  }

  for (const previous of previousChildren) {
    if (!used.has(previous) && previous.parentNode === parent && !nextChildren.includes(previous)) {
      pendingDisposals.push(previous);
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

function childIdentity(path, child, index) {
  const segment = child.key === null
    ? "i:" + index
    : "k:" + encodeURIComponent(child.key);
  return path + "/" + segment;
}

function renderVNode(vnode, documentRef, runtime, contexts, path, renderState) {
  if (!isVNode(vnode)) throw new TypeError("DOM renderer expected a Vundeka virtual node");

  if (isRawNode(vnode)) {
    if (vnode.node.ownerDocument && vnode.node.ownerDocument !== documentRef) {
      throw new TypeError("A virtual DOM child must belong to the renderer document");
    }
    // Keep caller-owned DOM nodes in place while constructing the detached
    // render tree. They are moved into the candidate tree only at commit time.
    const placeholder = documentRef.createElement("vdk-raw-placeholder");
    renderState.rawNodePlaceholders.set(placeholder, vnode.node);
    renderState.rawNodes.add(vnode.node);
    return placeholder;
  }
  if (vnode.type === Symbol.for("vundeka.text")) return documentRef.createTextNode(vnode.value);

  if (isErrorBoundary(vnode.type)) {
    const boundaryId = path;
    renderState.seenBoundaries.add(boundaryId);
    const resetKey = vnode.props.resetKey;
    let cached = renderState.boundaryErrors.get(boundaryId);
    if (cached && !Object.is(cached.resetKey, resetKey)) {
      renderState.boundaryErrors.delete(boundaryId);
      cached = null;
    }

    const reset = () => {
      if (!renderState.resetBoundary(boundaryId)) return;
      try { vnode.props.onReset?.(); } catch (error) {
        renderState.reportRenderError(error, "boundary-reset");
      }
    };

    const renderFallback = error => {
      const fallback = renderBoundaryFallback(vnode.props.fallback, {
        error,
        reset,
        resetKey
      }, documentRef);
      return renderVNode(
        fallback, documentRef, runtime, contexts, path + "/fallback", renderState
      );
    };

    if (cached) return renderFallback(cached.error);

    const checkpoint = runtime.checkpoint();
    const previousBoundaryErrors = new Map(renderState.boundaryErrors);
    const previousSeenBoundaries = new Set(renderState.seenBoundaries);
    try {
      const fragment = documentRef.createElement("vdk-fragment");
      fragment.style?.setProperty?.("display", "contents");
      if (vnode.key !== null) fragment.__vdkKey = vnode.key;
      for (let index = 0; index < vnode.children.length; index += 1) {
        const child = vnode.children[index];
        fragment.appendChild(renderVNode(
          child, documentRef, runtime, contexts, childIdentity(path, child, index), renderState
        ));
      }
      renderState.boundaryErrors.delete(boundaryId);
      return fragment;
    } catch (error) {
      runtime.rollback(checkpoint);
      renderState.boundaryErrors = previousBoundaryErrors;
      renderState.seenBoundaries = previousSeenBoundaries;
      renderState.seenBoundaries.add(boundaryId);
      renderState.boundaryErrors.set(boundaryId, { error, resetKey });
      renderState.reportRenderError(error, "boundary-render");
      return renderFallback(error);
    }
  }

  if (vnode.type === Fragment) {
    const fragment = documentRef.createElement("vdk-fragment");
    fragment.style?.setProperty?.("display", "contents");
    if (vnode.key !== null) fragment.__vdkKey = vnode.key;
    for (let index = 0; index < vnode.children.length; index += 1) {
      const child = vnode.children[index];
      fragment.appendChild(renderVNode(
        child, documentRef, runtime, contexts, childIdentity(path, child, index), renderState
      ));
    }
    return fragment;
  }

  if (isAsyncComponent(vnode.type)) {
    const componentProps = {
      ...vnode.props,
      children: vnode.children.length === 0 ? undefined :
        vnode.children.length === 1 ? vnode.children[0] : vnode.children
    };
    const result = runtime.renderComponent(vnode.type, componentProps, path, contexts);
    const element = isVNode(result)
      ? renderVNode(result, documentRef, runtime, contexts, path + "/output", renderState)
      : result;
    if (!element || (element.nodeType !== 1 && element.nodeType !== 3)) {
      throw new TypeError("An async Vundeka component must render a virtual node or DOM node");
    }
    if (vnode.key !== null) element.__vdkKey = vnode.key;
    return element;
  }

  if (typeof vnode.type === "function") {
    const providedContext = getContextProvider(vnode.type);
    if (providedContext) {
      const nestedContexts = new Map(contexts);
      nestedContexts.set(providedContext.id, vnode.props.value);
      const fragment = documentRef.createElement("vdk-fragment");
      fragment.style?.setProperty?.("display", "contents");
      if (vnode.key !== null) fragment.__vdkKey = vnode.key;
      for (let index = 0; index < vnode.children.length; index += 1) {
        const child = vnode.children[index];
        fragment.appendChild(renderVNode(
          child, documentRef, runtime, nestedContexts, childIdentity(path, child, index), renderState
        ));
      }
      return fragment;
    }

    const renderedChildren = vnode.children.map((child, index) =>
      renderVNode(child, documentRef, runtime, contexts, childIdentity(path, child, index), renderState)
    );
    const componentProps = {
      ...vnode.props,
      children: renderedChildren.length === 0 ? undefined :
        renderedChildren.length === 1 ? renderedChildren[0] : renderedChildren
    };
    const result = runtime.renderComponent(vnode.type, componentProps, path, contexts);
    let element;
    if (isVNode(result)) {
      element = renderVNode(result, documentRef, runtime, contexts, path + "/output", renderState);
    } else if (result && (result.nodeType === 1 || result.nodeType === 3)) {
      element = result;
    } else {
      throw new TypeError("A Vundeka component must return a virtual node or DOM Element");
    }
    if (vnode.key !== null) element.__vdkKey = vnode.key;
    return element;
  }

  if (!/^[a-z][a-z0-9-]*$/i.test(vnode.type)) {
    throw new TypeError("Invalid virtual element tag: " + vnode.type);
  }
  const element = documentRef.createElement(vnode.type);
  if (vnode.key !== null) element.__vdkKey = vnode.key;
  applyVirtualProps(element, vnode.props);
  for (let index = 0; index < vnode.children.length; index += 1) {
    const child = vnode.children[index];
    element.appendChild(renderVNode(
      child, documentRef, runtime, contexts, childIdentity(path, child, index), renderState
    ));
  }
  return element;
}

function captureDOMTransaction(root, additionalNodes = []) {
  const records = new Map();
  const roots = new Set([root]);

  for (const node of additionalNodes) {
    if (!node) continue;
    roots.add(node.parentNode ?? node);
  }

  function capture(node) {
    if (!node || records.has(node)) return;
    const children = childNodes(node);
    const attributes = node.attributes
      ? Array.from(node.attributes, attribute => [attribute.name, attribute.value])
      : null;
    const properties = {};
    for (const property of synchronizedProperties) {
      if (property in node) {
        try { properties[property] = node[property]; } catch {}
      }
    }
    records.set(node, {
      children,
      attributes,
      properties,
      nodeValue: node.nodeType === 3 || node.nodeType === 8 ? node.nodeValue : undefined,
      hasVNodeKey: Object.prototype.hasOwnProperty.call(node, "__vdkKey"),
      vnodeKey: node.__vdkKey,
      events: snapshotDOMEvents(node)
    });
    for (const child of children) capture(child);
  }

  for (const node of roots) capture(node);
  return records;
}

function restoreDOMTransaction(snapshot) {
  const errors = [];
  const entries = [...snapshot.entries()];

  // First detach children that were introduced or moved by the failed commit.
  for (const [node, record] of entries) {
    if (!record.children) continue;
    const expected = new Set(record.children);
    for (const child of childNodes(node)) {
      if (expected.has(child)) continue;
      try { node.removeChild(child); }
      catch (error) { errors.push(error); }
    }
  }

  // Then restore the original child identity and ordering.
  for (const [node, record] of entries) {
    if (!record.children) continue;
    for (let index = 0; index < record.children.length; index += 1) {
      const wanted = record.children[index];
      const current = childNodes(node)[index] ?? null;
      if (current === wanted) continue;
      try {
        if (typeof node.insertBefore === "function") node.insertBefore(wanted, current);
        else if (typeof node.appendChild === "function") node.appendChild(wanted);
        else throw new TypeError("DOM node cannot restore its original child order");
      } catch (error) { errors.push(error); }
    }
  }

  // Restore node data, reflected properties and managed listeners.
  for (const [node, record] of entries) {
    try {
      if (record.attributes && node.attributes) {
        const wanted = new Map(record.attributes);
        for (const attribute of Array.from(node.attributes)) {
          if (!wanted.has(attribute.name)) node.removeAttribute(attribute.name);
        }
        for (const [name, value] of wanted) {
          if (node.getAttribute(name) !== value) node.setAttribute(name, value);
        }
      }
    } catch (error) { errors.push(error); }

    for (const [property, value] of Object.entries(record.properties)) {
      try { node[property] = value; }
      catch (error) { errors.push(error); }
    }
    if (record.nodeValue !== undefined) {
      try { node.nodeValue = record.nodeValue; }
      catch (error) { errors.push(error); }
    }
    try {
      if (record.hasVNodeKey) node.__vdkKey = record.vnodeKey;
      else delete node.__vdkKey;
    } catch (error) { errors.push(error); }
    try { restoreDOMEvents(node, record.events); }
    catch (error) { errors.push(error); }
  }

  if (errors.length) {
    throw new AggregateError(errors, "DOM rollback could not fully restore the previous tree");
  }
}

function materializeRawNodes(rootNode, placeholders) {
  if (placeholders.has(rootNode)) return placeholders.get(rootNode);
  for (const child of childNodes(rootNode)) {
    const rawNode = placeholders.get(child);
    if (rawNode) {
      rootNode.replaceChild(rawNode, child);
    } else {
      materializeRawNodes(child, placeholders);
    }
  }
  return rootNode;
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
  const onError = typeof options.onError === "function" ? options.onError : () => {};
  const onHydrationMismatch = typeof options.onHydrationMismatch === "function" ? options.onHydrationMismatch : () => {};

  function mountInternal({ component, root, props = {} } = {}, shouldHydrate = false) {
      let boundaryErrors = new Map();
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
      let currentProps = { ...props };
      let scheduled = false;
      let runningScheduled = false;
      let scheduleAgain = false;
      let scheduledPromise = Promise.resolve();
      let resolveScheduled = null;
      let runtime;
      let wasHydrated = false;
      let hydrationStatus = shouldHydrate ? "pending" : "not-requested";
      let hydrationMismatch = null;
      const hydrationMismatches = [];
      let omittedHydrationMismatches = 0;

      function recordHydrationMismatch(info) {
        if (hydrationMismatches.length < 100) {
          hydrationMismatches.push(Object.freeze(info));
        } else {
          omittedHydrationMismatches += 1;
        }
      }

      function notifyHydrationMismatch(info) {
        hydrationMismatch = Object.freeze(info);
        try { onHydrationMismatch(hydrationMismatch); }
        catch (error) { reportRenderError(error, "hydration-mismatch-callback"); }
      }

      function reportRenderError(error, phase = "render") {
        try { onError(error, { phase, component }); } catch {}
      }

      const eventHandlerCache = new WeakMap();
      const guardedEventHandlers = new WeakSet();

      function reportEventError(error, eventType) {
        try { onError(error, { phase: "event-handler", eventType, component }); } catch {}
      }

      function guardEventHandler(handler, eventType) {
        if (guardedEventHandlers.has(handler)) return handler;
        let byType = eventHandlerCache.get(handler);
        if (!byType) {
          byType = new Map();
          eventHandlerCache.set(handler, byType);
        }
        if (byType.has(eventType)) return byType.get(eventType);

        const guarded = function (...args) {
          let result;
          try {
            result = handler.apply(this, args);
            if (result !== null && result !== undefined &&
                typeof result.then === "function") {
              Promise.resolve(result).catch(error => reportEventError(error, eventType));
            }
          } catch (error) {
            reportEventError(error, eventType);
          }
          return result;
        };
        guardedEventHandlers.add(guarded);
        byType.set(eventType, guarded);
        return guarded;
      }

      function scheduleUpdate() {
        if (disposed) return Promise.resolve();
        if (scheduled) {
          if (runningScheduled) scheduleAgain = true;
          return scheduledPromise;
        }
        scheduled = true;
        scheduledPromise = new Promise(resolve => { resolveScheduled = resolve; });
        queueMicrotask(() => {
          runningScheduled = true;
          if (!disposed) {
            try { updateCurrent(currentProps); }
            catch (error) { reportRenderError(error, "scheduled-render"); }
          }
          runningScheduled = false;
          const repeat = scheduleAgain;
          scheduleAgain = false;
          scheduled = false;
          const resolve = resolveScheduled;
          resolveScheduled = null;
          resolve?.();
          if (repeat && !disposed) void scheduleUpdate();
        });
        return scheduledPromise;
      }

      runtime = createComponentRuntime({ schedule: scheduleUpdate, onError });

      function renderTree(nextProps) {
        runtime.begin();
        const renderState = {
          boundaryErrors: new Map(boundaryErrors),
          seenBoundaries: new Set(),
          rawNodePlaceholders: new Map(),
          rawNodes: new Set(),
          reportRenderError,
          resetBoundary(id) {
            if (!boundaryErrors.has(id)) return false;
            const next = new Map(boundaryErrors);
            next.delete(id);
            boundaryErrors = next;
            void scheduleUpdate();
            return true;
          }
        };
        try {
          const output = runtime.renderComponent(component, nextProps, "$root", new Map());
          const element = isVNode(output)
            ? renderVNode(output, documentRef, runtime, new Map(), "$root/output", renderState)
            : output;
          if (!element || (element.nodeType !== 1 && element.nodeType !== 3)) {
            throw new TypeError("A DOM component must return one virtual node or DOM root");
          }
          if (element.ownerDocument && element.ownerDocument !== documentRef) {
            throw new TypeError("A DOM component must return a node from the renderer document");
          }
          guardDOMEvents(element, guardEventHandler);
          validateTreeKeys(element);
          return { element, renderState };
        } catch (error) {
          runtime.abort();
          throw error;
        }
      }

      function commitTree(nextElement, nextProps, renderState, initial = false) {
        const previousElement = currentElement;
        const focus = captureFocus(documentRef, root);
        const snapshot = captureDOMTransaction(root, renderState.rawNodes);
        const pendingDisposals = [];
        let hydrationReport = null;

        try {
          nextElement = materializeRawNodes(nextElement, renderState.rawNodePlaceholders);

          if (initial) {
            const existing = childNodes(root);
            if (shouldHydrate && existing.length === 1 && compatible(existing[0], nextElement)) {
              hydrationMismatches.length = 0;
              omittedHydrationMismatches = 0;
              nextElement = patchNode(root, existing[0], nextElement, pendingDisposals, true, recordHydrationMismatch, "$root");
              wasHydrated = true;
              if (hydrationMismatches.length || omittedHydrationMismatches) {
                hydrationStatus = "recovered";
                hydrationReport = {
                  reason: "nested-mismatch",
                  mismatches: Object.freeze([...hydrationMismatches]),
                  ...(omittedHydrationMismatches ? { omittedCount: omittedHydrationMismatches } : {})
                };
              } else {
                hydrationStatus = "hydrated";
              }
            } else {
              if (shouldHydrate) {
                const reason = existing.length === 0 ? "empty-root" : existing.length > 1 ? "multiple-root-nodes" : "root-node-mismatch";
                hydrationStatus = "recovered";
                hydrationReport = {
                  reason,
                  expectedNodeName: nextElement.nodeName || null,
                  actualNodeNames: Object.freeze(existing.map(node => node.nodeName || null))
                };
              } else hydrationStatus = "mounted";
              pendingDisposals.push(...existing);
              root.replaceChildren(nextElement);
            }
          } else if (nextElement !== currentElement) {
            if (compatible(currentElement, nextElement)) {
              nextElement = patchNode(root, currentElement, nextElement, pendingDisposals);
            } else {
              pendingDisposals.push(currentElement);
              nextElement = replaceNode(root, currentElement, nextElement);
            }
          }

          // Component state/effects become committed only after DOM work succeeds.
          runtime.commit();
          currentElement = nextElement;
          boundaryErrors = new Map(
            [...renderState.boundaryErrors].filter(([id]) => renderState.seenBoundaries.has(id))
          );
          currentProps = { ...nextProps };

          // Release listeners only after the transaction is irrevocably committed.
          for (const removed of new Set(pendingDisposals)) disposeDOMEvents(removed);
          restoreFocus(root, focus);
          if (hydrationReport) notifyHydrationMismatch(hydrationReport);
        } catch (error) {
          runtime.abort();
          currentElement = previousElement;
          try {
            restoreDOMTransaction(snapshot);
            restoreFocus(root, focus);
          } catch (rollbackError) {
            throw new AggregateError(
              [error, rollbackError],
              "DOM update failed and rollback was incomplete"
            );
          }
          throw error;
        }
      }

      function updateCurrent(nextProps) {
        const rendered = renderTree(nextProps);
        commitTree(rendered.element, nextProps, rendered.renderState, false);
      }

      const firstRender = renderTree(currentProps);
      commitTree(firstRender.element, currentProps, firstRender.renderState, true);

      return Object.freeze({
        update(nextProps) {
          if (disposed) throw new Error("Cannot update a disposed DOM renderer");
          assertObject(nextProps, "Next DOM component props");
          updateCurrent(nextProps);
        },

        async flush() {
          while (scheduled) {
            const pending = scheduledPromise;
            await pending;
          }
        },

        dispose() {
          if (disposed) return;
          disposed = true;
          runtime.dispose();
          if (currentElement) {
            disposeDOMEvents(currentElement);
            if (currentElement.parentNode === root) root.removeChild(currentElement);
          }
          currentElement = null;
          boundaryErrors.clear();
        },

        get element() { return currentElement; },
        get isDisposed() { return disposed; },
        get componentCount() { return runtime.componentCount; },
        get wasHydrated() { return wasHydrated; },
        get hydrationStatus() { return hydrationStatus; },
        get hydrationMismatch() { return hydrationMismatch; }
      });
  }

  return Object.freeze({
    mount(args = {}) { return mountInternal(args, false); },
    hydrate(args = {}) { return mountInternal(args, true); }
  });
}
