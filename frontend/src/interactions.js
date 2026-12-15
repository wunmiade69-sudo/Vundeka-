function focusableElements(root) {
  return Array.from(root.querySelectorAll(
    'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
  )).filter(element =>
    !element.hidden &&
    element.getAttribute("aria-hidden") !== "true" &&
    element.getAttribute("disabled") === null
  );
}

function focusElement(target) {
  if (!target || typeof target.focus !== "function") return;
  try { target.focus({ preventScroll: true }); }
  catch { target.focus(); }
}

/**
 * Adds modal focus trapping and Escape handling to a Dialog component.
 * Pass the outer Dialog element returned by Dialog(). The controller owns
 * document keyboard listeners and restores focus to the trigger on close.
 */
export function createDialogController(element, options = {}) {
  if (!element || typeof element.querySelector !== "function" ||
      !element.ownerDocument || !element.ownerDocument.addEventListener) {
    throw new TypeError("Dialog controller requires a DOM dialog wrapper");
  }
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Dialog controller options must be an object");
  }

  const documentRef = element.ownerDocument;
  const dialog = element.matches?.('[role="dialog"]')
    ? element
    : element.querySelector('[role="dialog"]');
  if (!dialog) throw new TypeError("Dialog element must contain an element with role=dialog");
  if (options.trigger !== undefined && typeof options.trigger.focus !== "function") {
    throw new TypeError("Dialog trigger must be focusable");
  }
  if (options.initialFocus !== undefined &&
      (!options.initialFocus || typeof options.initialFocus.focus !== "function")) {
    throw new TypeError("initialFocus must be focusable");
  }
  if (options.onClose !== undefined && typeof options.onClose !== "function") {
    throw new TypeError("onClose must be a function");
  }

  let active = true;
  let opened = !element.hidden;
  let previousFocus = null;

  function setVisibility(value) {
    element.hidden = !value;
    element.setAttribute("aria-hidden", value ? "false" : "true");
  }

  function handleKeydown(event) {
    if (!opened || !active) return;

    if (event.key === "Escape") {
      event.preventDefault();
      close();
      options.onClose?.("escape");
      return;
    }
    if (event.key !== "Tab") return;

    const items = focusableElements(dialog);
    if (!items.length) {
      event.preventDefault();
      if (!dialog.hasAttribute("tabindex")) dialog.tabIndex = -1;
      focusElement(dialog);
      return;
    }

    const first = items[0];
    const last = items[items.length - 1];
    const outside = !dialog.contains(documentRef.activeElement);
    if (event.shiftKey && (documentRef.activeElement === first || outside)) {
      event.preventDefault();
      focusElement(last);
    } else if (!event.shiftKey && (documentRef.activeElement === last || outside)) {
      event.preventDefault();
      focusElement(first);
    }
  }

  function attachKeyboard() {
    documentRef.removeEventListener("keydown", handleKeydown);
    documentRef.addEventListener("keydown", handleKeydown);
  }

  function open() {
    if (!active) throw new Error("Dialog controller has been disposed");
    if (opened) return;
    previousFocus = documentRef.activeElement;
    opened = true;
    setVisibility(true);
    attachKeyboard();
    const target = options.initialFocus && dialog.contains(options.initialFocus)
      ? options.initialFocus
      : focusableElements(dialog)[0] ?? dialog;
    if (target === dialog && !dialog.hasAttribute("tabindex")) dialog.tabIndex = -1;
    focusElement(target);
  }

  function close(reason = "programmatic") {
    if (!active || !opened) return;
    opened = false;
    setVisibility(false);
    documentRef.removeEventListener("keydown", handleKeydown);
    const target = options.trigger ?? previousFocus;
    if (target && target.isConnected !== false) focusElement(target);
    previousFocus = null;
    if (reason !== "programmatic") options.onClose?.(reason);
  }

  if (opened) {
    previousFocus = options.trigger ?? documentRef.activeElement;
    attachKeyboard();
  } else {
    setVisibility(false);
  }

  return Object.freeze({
    open,
    close: () => close(),
    toggle() { if (opened) close(); else open(); },
    dispose() {
      if (!active) return;
      if (opened) close();
      active = false;
      documentRef.removeEventListener("keydown", handleKeydown);
    },
    get isOpen() { return opened; },
    get isDisposed() { return !active; }
  });
}
