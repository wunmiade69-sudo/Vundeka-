function assertObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(label + " must be an object");
  }
}

function findById(root, id) {
  const stack = Array.from(root.children ?? []);
  while (stack.length) {
    const node = stack.shift();
    if (node.id === id) return node;
    if (node.children) stack.unshift(...Array.from(node.children));
  }
  return null;
}

function captureFocus(documentRef, root) {
  const active = documentRef.activeElement;
  if (!active || !root.contains(active) || typeof active.id !== "string" || !active.id) return null;
  const focus = { id: active.id };
  try {
    if (typeof active.selectionStart === "number") {
      focus.selectionStart = active.selectionStart;
      focus.selectionEnd = active.selectionEnd;
      focus.selectionDirection = active.selectionDirection;
    }
  } catch {}
  return focus;
}

function restoreFocus(root, focus) {
  if (!focus) return;
  const target = findById(root, focus.id);
  if (!target || typeof target.focus !== "function") return;
  try { target.focus({ preventScroll: true }); }
  catch { target.focus(); }
  if (typeof target.setSelectionRange === "function" &&
      Number.isInteger(focus.selectionStart) && Number.isInteger(focus.selectionEnd)) {
    try {
      target.setSelectionRange(focus.selectionStart, focus.selectionEnd, focus.selectionDirection ?? "none");
    } catch {}
  }
}

/**
 * Small full-root DOM renderer for component functions. Components receive
 * props and return one DOM Element. Updates replace that element while
 * preserving focus and selection for controls with stable IDs. This is not a
 * virtual DOM, child reconciler, or diffing engine.
 */
export function createDOMRenderer(options = {}) {
  assertObject(options, "DOM renderer options");
  const documentRef = options.document ?? globalThis.document;
  if (!documentRef || typeof documentRef.createElement !== "function") {
    throw new TypeError("A browser document is required");
  }

  return Object.freeze({
    mount({ component, root, props = {} } = {}) {
      if (typeof component !== "function") {
        throw new TypeError("DOM components must be functions that return an Element");
      }
      if (!root || typeof root.replaceChildren !== "function" ||
          typeof root.contains !== "function" || typeof root.removeChild !== "function") {
        throw new TypeError("A DOM mount root with replaceChildren(), contains(), and removeChild() is required");
      }
      assertObject(props, "DOM component props");

      let disposed = false;
      let currentElement = null;
      function render(nextProps) {
        const element = component(nextProps);
        if (!element || element.nodeType !== 1) {
          throw new TypeError("A DOM component must return one DOM Element");
        }
        if (element.ownerDocument && element.ownerDocument !== documentRef) {
          throw new TypeError("A DOM component must return an Element from the renderer document");
        }
        return element;
      }

      const firstElement = render(props);
      root.replaceChildren(firstElement);
      currentElement = firstElement;

      return Object.freeze({
        update(nextProps) {
          if (disposed) throw new Error("Cannot update a disposed DOM renderer");
          assertObject(nextProps, "Next DOM component props");
          const nextElement = render(nextProps);
          if (nextElement === currentElement) return;
          const focus = captureFocus(documentRef, root);
          root.replaceChildren(nextElement);
          currentElement = nextElement;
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
