/**
 * Bootstrap for a separate-origin, sandboxed Vundeka preview.
 * The parent transfers a private MessagePort; the opaque-origin frame never
 * receives host DOM or browser capability objects.
 */
let channel;
let mountSelector = "#vundeka-preview";
let activeModule;
let activeUrl;

function send(data) {
  channel?.postMessage(data);
}

function disposeCurrent() {
  try { activeModule?.__paxiDispose?.(); } catch {}
  activeModule = null;
  if (activeUrl) URL.revokeObjectURL(activeUrl);
  activeUrl = null;
}

window.addEventListener("message", event => {
  if (event.source !== parent || event.data?.type !== "vundeka:preview-init") return;
  const transferred = event.ports?.[0];
  if (!transferred || channel) return;
  channel = transferred;
  if (typeof event.data.mountSelector === "string" && /^#[A-Za-z][A-Za-z0-9_-]*$/.test(event.data.mountSelector)) {
    mountSelector = event.data.mountSelector;
  }
  channel.onmessage = async message => {
    const data = message.data;
    if (data?.type !== "vundeka:preview-run") return;
    if (typeof data.code !== "string" || data.code.length === 0 || data.code.length > 2_000_000) {
      send({ type: "vundeka:preview-result", ok: false, error: "Invalid or oversized compiled source." });
      return;
    }
    const root = document.querySelector(mountSelector);
    if (!root) {
      send({ type: "vundeka:preview-result", ok: false, error: "Preview mount element was not found." });
      return;
    }
    disposeCurrent();
    try {
      activeUrl = URL.createObjectURL(new Blob([data.code], { type: "text/javascript" }));
      activeModule = await import(activeUrl);
      send({ type: "vundeka:preview-result", ok: true });
    } catch (error) {
      disposeCurrent();
      send({ type: "vundeka:preview-result", ok: false, error: String(error?.message || error).slice(0, 1000) });
    }
  };
  channel.start();
  send({ type: "vundeka:preview-ready", status: "ready" });
});

window.addEventListener("pagehide", disposeCurrent);
