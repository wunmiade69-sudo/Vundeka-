const eventTables = new WeakMap();

function normalizeOptions(options) {
  if (options === undefined || options === null || typeof options === "boolean") return options ?? false;
  if (typeof options !== "object") throw new TypeError("Event options must be a boolean or object");
  return { capture: options.capture === true, once: options.once === true, passive: options.passive === true };
}

export function bindDOMEvent(element, type, handler, options = false) {
  if (!element || typeof element.addEventListener !== "function") {
    throw new TypeError("Event target must be a DOM EventTarget");
  }
  if (typeof type !== "string" || !/^[a-z][a-z0-9:-]*$/i.test(type)) {
    throw new TypeError("Event type must be a valid DOM event name");
  }
  if (typeof handler !== "function") throw new TypeError("Event handler must be a function");

  const normalized = normalizeOptions(options);
  let table = eventTables.get(element);
  if (!table) {
    table = new Map();
    eventTables.set(element, table);
  }

  const previous = table.get(type);
  if (previous) element.removeEventListener(type, previous.handler, previous.options);
  element.addEventListener(type, handler, normalized);
  table.set(type, { handler, options: normalized });
  return () => {
    const active = eventTables.get(element)?.get(type);
    if (!active || active.handler !== handler) return;
    element.removeEventListener(type, active.handler, active.options);
    eventTables.get(element).delete(type);
  };
}

/** Keep event bindings created through bindDOMEvent in sync during DOM reconciliation. */
export function syncDOMEvents(current, desired) {
  if (!current || typeof current.addEventListener !== "function") return;
  const previousTable = eventTables.get(current) ?? new Map();
  const nextTable = desired ? eventTables.get(desired) ?? new Map() : new Map();

  for (const [type, previous] of previousTable) {
    const next = nextTable.get(type);
    if (!next || next.handler !== previous.handler || next.options !== previous.options) {
      current.removeEventListener(type, previous.handler, previous.options);
    }
  }

  for (const [type, next] of nextTable) {
    const previous = previousTable.get(type);
    if (!previous || previous.handler !== next.handler || previous.options !== next.options) {
      current.addEventListener(type, next.handler, next.options);
    }
  }

  if (nextTable.size) eventTables.set(current, new Map(nextTable));
  else eventTables.delete(current);
}


/** Capture renderer-owned event bindings so a failed DOM commit can be rolled back. */
export function snapshotDOMEvents(element) {
  const table = eventTables.get(element);
  return table ? new Map([...table].map(([type, entry]) => [
    type, { handler: entry.handler, options: entry.options }
  ])) : new Map();
}

/** Restore the exact event bindings that existed before a failed DOM transaction. */
export function restoreDOMEvents(element, snapshot) {
  if (!element || typeof element !== "object" || !(snapshot instanceof Map)) {
    throw new TypeError("Invalid DOM event snapshot");
  }
  if (typeof element.removeEventListener !== "function" ||
      typeof element.addEventListener !== "function") {
    if (snapshot.size === 0 && !eventTables.has(element)) return;
    throw new TypeError("DOM event snapshot target is not an EventTarget");
  }
  const current = eventTables.get(element) ?? new Map();
  for (const [type, entry] of current) {
    element.removeEventListener(type, entry.handler, entry.options);
  }
  for (const [type, entry] of snapshot) {
    element.addEventListener(type, entry.handler, entry.options);
  }
  if (snapshot.size) eventTables.set(element, new Map(snapshot));
  else eventTables.delete(element);
}

/** Remove renderer-managed listeners from a detached or disposed DOM subtree. */
export function disposeDOMEvents(root) {
  if (!root || typeof root !== "object") return;
  const children = Array.from(root.childNodes ?? root.children ?? []);
  for (const child of children) disposeDOMEvents(child);

  const table = eventTables.get(root);
  if (!table) return;
  for (const [type, entry] of table) {
    try { root.removeEventListener(type, entry.handler, entry.options); }
    catch {}
  }
  eventTables.delete(root);
}


/**
 * Wrap renderer-managed event handlers before they are attached to the live
 * tree. This includes handlers created by VNodes and the Vundeka UI helpers.
 */
export function guardDOMEvents(root, wrapHandler) {
  if (!root || typeof root !== "object") {
    throw new TypeError("A DOM event root is required");
  }
  if (typeof wrapHandler !== "function") {
    throw new TypeError("An event handler wrapper is required");
  }

  function visit(node) {
    const table = eventTables.get(node);
    if (table) {
      for (const [type, entry] of [...table]) {
        const wrapped = wrapHandler(entry.handler, type, node);
        if (typeof wrapped !== "function") {
          throw new TypeError("A guarded DOM event handler must be a function");
        }
        if (wrapped === entry.handler) continue;

        node.addEventListener(type, wrapped, entry.options);
        try {
          node.removeEventListener(type, entry.handler, entry.options);
        } catch (error) {
          try { node.removeEventListener(type, wrapped, entry.options); } catch {}
          throw error;
        }
        table.set(type, { handler: wrapped, options: entry.options });
      }
    }

    for (const child of Array.from(node.childNodes ?? node.children ?? [])) {
      visit(child);
    }
  }

  visit(root);
  return root;
}
