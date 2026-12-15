function assertFunction(value, label) {
  if (typeof value !== "function") throw new TypeError(label + " must be a function");
}

function appendContent(documentRef, parent, value) {
  if (value === undefined || value === null) return;
  if (Array.isArray(value)) {
    for (const child of value) appendContent(documentRef, parent, child);
    return;
  }
  if (typeof value === "string" || typeof value === "number") {
    parent.appendChild(documentRef.createTextNode(String(value)));
    return;
  }
  if (typeof value === "object" && typeof value.nodeType === "number") {
    parent.appendChild(value);
    return;
  }
  throw new TypeError("Router link children must be text, DOM nodes, or arrays of them");
}

function isModifiedClick(event) {
  return event.button !== undefined && event.button !== 0 ||
    event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

function isWithinPath(currentPath, targetPath) {
  if (targetPath === "/") return currentPath === "/";
  return currentPath === targetPath || currentPath.startsWith(targetPath + "/");
}

/**
 * Creates an accessible native anchor connected to the Vundeka router.
 * The returned controller owns the router subscription and must be disposed
 * when the containing view is removed.
 */
export function createRouterLink(options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Router link options must be an object");
  }

  const {
    router,
    to,
    document: documentRef = globalThis.document,
    children,
    label,
    className = "",
    activeClass = "vdk-active",
    exact = false,
    replace = false,
    target,
    rel,
    title,
    id,
    ariaLabel,
    ariaCurrent = "page",
    onError = () => {}
  } = options;

  if (!router || typeof router.resolve !== "function" || typeof router.navigate !== "function" ||
      typeof router.subscribe !== "function") {
    throw new TypeError("A Vundeka router is required");
  }
  if (!documentRef || typeof documentRef.createElement !== "function" ||
      typeof documentRef.createTextNode !== "function") {
    throw new TypeError("A browser document is required");
  }
  if (typeof exact !== "boolean" || typeof replace !== "boolean") {
    throw new TypeError("exact and replace must be booleans");
  }
  if (typeof className !== "string" || typeof activeClass !== "string") {
    throw new TypeError("Router link classes must be strings");
  }
  if (activeClass && /\s/.test(activeClass.trim())) {
    throw new TypeError("activeClass must contain a single CSS class name");
  }
  assertFunction(onError, "onError");

  const targetRoute = router.resolve(to);
  const element = documentRef.createElement("a");
  if (className) element.className = className;
  if (target !== undefined) element.setAttribute("target", String(target));
  if (rel !== undefined) element.setAttribute("rel", String(rel));
  if (title !== undefined) element.setAttribute("title", String(title));
  if (id !== undefined) element.setAttribute("id", String(id));
  if (ariaLabel !== undefined) element.setAttribute("aria-label", String(ariaLabel));

  appendContent(documentRef, element, children ?? label ?? "");

  let disposed = false;
  let active = false;

  function refresh(route = router.currentRoute) {
    if (disposed) return;
    const resolved = router.resolve(to);
    element.setAttribute("href", resolved.href);
    const currentPath = route?.path;
    const exactMatch = currentPath === targetRoute.path;
    active = Boolean(route && (exact ? exactMatch : isWithinPath(currentPath, targetRoute.path)));

    if (activeClass) element.classList.toggle(activeClass, active);
    if (exactMatch) element.setAttribute("aria-current", ariaCurrent);
    else element.removeAttribute("aria-current");
  }

  function handleClick(event) {
    if (disposed || event.defaultPrevented || isModifiedClick(event)) return;
    if (element.hasAttribute("download")) return;
    const linkTarget = element.getAttribute("target");
    if (linkTarget && linkTarget.toLowerCase() !== "_self") return;

    event.preventDefault();
    Promise.resolve(router.navigate(to, { replace })).catch(error => {
      try { onError(error, { phase: "navigation", to }); } catch {}
    });
  }

  element.addEventListener("click", handleClick);
  const unsubscribe = router.subscribe(route => refresh(route));
  refresh();

  return Object.freeze({
    element,
    dispose() {
      if (disposed) return;
      disposed = true;
      element.removeEventListener("click", handleClick);
      unsubscribe();
    },
    get isActive() { return active; }
  });
}
