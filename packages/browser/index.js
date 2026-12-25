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


const ISOLATED_FRAME_SANDBOX = "allow-scripts";

/**
 * Run already-compiled Vundeka JavaScript in a separate-origin opaque-origin
 * iframe. The frame receives source through a one-use MessagePort; no DOM,
 * clipboard, or host bridge is shared with the parent.
 *
 * The preview URL must serve the Vundeka isolated-preview bootstrap from an
 * origin different from the IDE. Its server must send CORS headers for runtime
 * ES modules imported by the generated program.
 */
export function createIsolatedPreviewFrame(options = {}) {
  if (typeof document === "undefined") throw new Error("Isolated previews require a browser document.");
  const previewUrl = options.previewUrl;
  if (typeof previewUrl !== "string") throw new TypeError("previewUrl must be an absolute isolated-origin URL.");
  const parsedUrl = new URL(previewUrl, globalThis.location?.href);
  if (!["https:", "http:"].includes(parsedUrl.protocol)) throw new TypeError("Isolated preview URL must use HTTP or HTTPS.");
  if (parsedUrl.origin === globalThis.location?.origin) {
    throw new Error("The preview must use a separate origin from the IDE; a same-origin iframe is not an isolation boundary.");
  }
  const mountSelector = options.mountSelector ?? "#vundeka-preview";
  if (typeof mountSelector !== "string" || !/^#[A-Za-z][A-Za-z0-9_-]*$/.test(mountSelector)) {
    throw new TypeError("mountSelector must be a simple element id selector.");
  }
  const timeoutMs = options.timeoutMs ?? 10000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60000) {
    throw new RangeError("timeoutMs must be between 100 and 60000.");
  }

  const iframe = document.createElement("iframe");
  iframe.title = options.title ?? "Isolated Vundeka preview";
  iframe.setAttribute("sandbox", ISOLATED_FRAME_SANDBOX);
  iframe.setAttribute("referrerpolicy", "no-referrer");
  iframe.setAttribute("allow", "");
  iframe.src = parsedUrl.href;
  iframe.style.width = "100%";
  iframe.style.height = options.height ?? "480px";
  iframe.style.border = "0";
  iframe.style.display = "block";

  let disposed = false;
  let settled = false;
  let timer;
  let port;
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  const cleanupListeners = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    iframe.removeEventListener("load", onLoad);
    iframe.removeEventListener("error", onError);
  };
  const cleanup = () => {
    cleanupListeners();
    if (port) { port.close(); port = null; }
  };
  const onError = () => {
    if (settled) return;
    settled = true;
    cleanup();
    rejectReady(new Error("The isolated preview origin failed to load."));
  };
  const onLoad = () => {
    if (disposed || settled) return;
    const channel = new MessageChannel();
    port = channel.port1;
    port.onmessage = event => {
      const data = event.data;
      if (!data || data.type !== "vundeka:preview-ready") return;
      settled = true;
      cleanupListeners();
      resolveReady(Object.freeze({ iframe, status: data.status ?? "ready" }));
    };
    port.start();
    iframe.contentWindow.postMessage({ type: "vundeka:preview-init", mountSelector }, "*", [channel.port2]);
  };
  iframe.addEventListener("load", onLoad);
  iframe.addEventListener("error", onError);
  timer = setTimeout(() => {
    if (settled) return;
    settled = true;
    cleanup();
    rejectReady(new Error("Timed out waiting for the isolated preview bootstrap."));
  }, timeoutMs);

  const container = options.container ?? document.body;
  if (!container || typeof container.appendChild !== "function") {
    cleanup();
    throw new TypeError("container must be a DOM element.");
  }
  container.appendChild(iframe);

  return Object.freeze({
    iframe,
    ready,
    async run(compiled) {
      if (disposed) throw new Error("The isolated preview has been disposed.");
      const code = typeof compiled === "string" ? compiled : compiled?.code;
      if (typeof code !== "string" || code.length === 0) throw new TypeError("run requires non-empty compiled JavaScript.");
      const maxCodeBytes = options.maxCodeBytes ?? 2_000_000;
      if (!Number.isSafeInteger(maxCodeBytes) || maxCodeBytes < 1 || maxCodeBytes > 8_000_000) {
        throw new RangeError("maxCodeBytes must be an integer between 1 and 8000000.");
      }
      if (new TextEncoder().encode(code).byteLength > maxCodeBytes) {
        throw new RangeError("Compiled preview exceeds the configured UTF-8 source limit.");
      }
      await ready;
      if (disposed || !port) throw new Error("The isolated preview channel is unavailable.");
      const result = await new Promise((resolve, reject) => {
        const onMessage = event => {
          if (event.data?.type !== "vundeka:preview-result") return;
          clearTimeout(runTimeout);
          clearTimeout(runTimeout);
          port.removeEventListener("message", onMessage);
          if (event.data.ok) resolve(event.data);
          else reject(new Error(String(event.data.error || "Preview execution failed.")));
        };
        const runTimeout = setTimeout(() => {
          port.removeEventListener("message", onMessage);
          reject(new Error("The isolated preview did not respond to the run request."));
        }, timeoutMs);
        port.addEventListener("message", onMessage);
        port.postMessage({ type: "vundeka:preview-run", code, mountSelector });
      });
      return result;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cleanup();
      iframe.remove();
    }
  });
}
