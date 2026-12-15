import { createDOMRenderer, h } from "../../src/index.js";

function App() {
  return h("main", {},
    h("button", {
      id: "sync-error",
      onClick() { throw new Error("Synchronous handler failed"); }
    }, "Trigger synchronous error"),
    h("button", {
      id: "async-error",
      onClick: async () => {
        await Promise.resolve();
        throw new Error("Asynchronous handler failed");
      }
    }, "Trigger asynchronous error"),
    h("pre", { id: "errors", "aria-live": "polite" }, "No errors captured.")
  );
}

createDOMRenderer({
  onError(error, context) {
    const output = document.querySelector("#errors");
    if (!output) return;
    output.textContent += "\n" + context.phase + " [" + context.eventType + "]: " + error.message;
  }
}).mount({
  root: document.querySelector("#app"),
  component: App
});
