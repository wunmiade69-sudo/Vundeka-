/** Permission-gated browser capabilities for Vundeka applications and IDE hosts. */

const CAPABILITIES = new Set([
  "clipboard.read",
  "clipboard.write",
  "dom.focus",
  "dom.selection",
  "dom.edit",
  "timers.delay"
]);
const EDITOR_ID = /^[A-Za-z][A-Za-z0-9:_-]{0,127}$/;
let installedBridge = null;

function requireCapability(granted, capability) {
  if (!granted.has(capability)) {
    throw new Error(`Vundeka browser capability "${capability}" has not been granted by the host.`);
  }
}

function requireEditorId(id) {
  if (typeof id !== "string" || !EDITOR_ID.test(id)) {
    throw new TypeError("Editor element id must be a simple, valid identifier.");
  }
}

function findElement(root, id) {
  if (root?.id === id) return root;
  if (typeof root?.querySelectorAll !== "function") return null;
  for (const element of root.querySelectorAll("[id]")) {
    if (element.id === id) return element;
  }
  return null;
}

function requireEditor(root, id) {
  requireEditorId(id);
  const element = findElement(root, id);
  if (!element || !root.contains?.(element)) {
    throw new Error(`Vundeka editor element "${id}" was not found inside the granted host root.`);
  }
  const tag = String(element.tagName || "").toLowerCase();
  if (!["textarea", "input"].includes(tag) || typeof element.setSelectionRange !== "function") {
    throw new TypeError("This capability is restricted to input and textarea editor elements.");
  }
  if (element.disabled) throw new Error("The editor element is disabled.");
  return element;
}

/**
 * Create a host bridge scoped to one DOM subtree. No capability is granted by
 * default. Trusted host code must explicitly pass each capability it permits.
 */
export function createBrowserHostBridge(options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Browser host bridge options must be an object.");
  }
  const root = options.root ?? globalThis.document;
  if (!root || typeof root.querySelectorAll !== "function" || typeof root.contains !== "function") {
    throw new TypeError("Browser host bridge requires a Document or Element root.");
  }
  const requested = options.capabilities ?? [];
  if (!Array.isArray(requested) && !(requested instanceof Set)) {
    throw new TypeError("capabilities must be an array or Set of explicit capability names.");
  }
  const granted = new Set(requested);
  for (const capability of granted) {
    if (!CAPABILITIES.has(capability)) throw new TypeError(`Unknown Vundeka browser capability: ${capability}`);
  }
  const clipboard = options.clipboard ?? globalThis.navigator?.clipboard;
  const schedule = options.setTimeout ?? globalThis.setTimeout;
  let disposed = false;

  function assertActive() {
    if (disposed) throw new Error("Vundeka browser host bridge has been disposed.");
  }

  return Object.freeze({
    async copyText(value) {
      assertActive();
      requireCapability(granted, "clipboard.write");
      if (typeof value !== "string") throw new TypeError("copyText requires a string.");
      if (typeof clipboard?.writeText !== "function") throw new Error("Clipboard writing is unavailable in this browser context.");
      await clipboard.writeText(value);
      return true;
    },
    async readText() {
      assertActive();
      requireCapability(granted, "clipboard.read");
      if (typeof clipboard?.readText !== "function") throw new Error("Clipboard reading is unavailable in this browser context.");
      return clipboard.readText();
    },
    focusElement(id) {
      assertActive();
      requireCapability(granted, "dom.focus");
      const element = requireEditor(root, id);
      try { element.focus({ preventScroll: true }); }
      catch { element.focus(); }
      return true;
    },
    setSelectionRange(id, start, end, direction = "none") {
      assertActive();
      requireCapability(granted, "dom.selection");
      const element = requireEditor(root, id);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) {
        throw new TypeError("Selection start/end must be non-negative ordered integers.");
      }
      if (!["none", "forward", "backward"].includes(direction)) {
        throw new TypeError("Selection direction must be none, forward or backward.");
      }
      element.setSelectionRange(start, end, direction);
      return Object.freeze({
        start: element.selectionStart,
        end: element.selectionEnd,
        direction: element.selectionDirection ?? direction
      });
    },
    replaceSelection(id, text) {
      assertActive();
      requireCapability(granted, "dom.edit");
      const element = requireEditor(root, id);
      if (typeof text !== "string") throw new TypeError("replaceSelection requires text.");
      const start = Number.isSafeInteger(element.selectionStart) ? element.selectionStart : 0;
      const end = Number.isSafeInteger(element.selectionEnd) ? element.selectionEnd : start;
      element.setRangeText(text, start, end, "end");
      const EventConstructor = element.ownerDocument?.defaultView?.Event ?? globalThis.Event;
      if (typeof EventConstructor === "function") {
        element.dispatchEvent(new EventConstructor("input", { bubbles: true }));
      }
      return element.value;
    },
    delay(milliseconds) {
      assertActive();
      requireCapability(granted, "timers.delay");
      if (!Number.isSafeInteger(milliseconds) || milliseconds < 0 || milliseconds > 30_000) {
        throw new RangeError("Vundeka delay must be an integer between 0 and 30000 milliseconds.");
      }
      if (typeof schedule !== "function") throw new Error("Timers are unavailable in this host.");
      return new Promise(resolve => schedule(() => resolve(true), milliseconds));
    },
    dispose() { disposed = true; }
  });
}

/** Install capabilities for imported @vundeka/browser functions in this module instance. */
export function installBrowserHostBridge(options = {}) {
  const bridge = createBrowserHostBridge(options);
  const previous = installedBridge;
  installedBridge = bridge;
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    if (installedBridge === bridge) installedBridge = previous;
    bridge.dispose();
  };
}

function currentBridge() {
  if (!installedBridge) throw new Error("No Vundeka browser host bridge is installed by the host application.");
  return installedBridge;
}

export function copyText(value) { return currentBridge().copyText(value); }
export function readText() { return currentBridge().readText(); }
export function focusElement(id) { return currentBridge().focusElement(id); }
export function setSelectionRange(id, start, end, direction) {
  return currentBridge().setSelectionRange(id, start, end, direction);
}
export function replaceSelection(id, text) { return currentBridge().replaceSelection(id, text); }
export function delay(milliseconds) { return currentBridge().delay(milliseconds); }

export const browserCapabilities = Object.freeze([...CAPABILITIES]);
