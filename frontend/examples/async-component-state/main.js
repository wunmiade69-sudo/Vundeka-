import { createDOMRenderer, createStateContext, h } from "../../src/index.js";

const State = createStateContext();

function waitForResult(query, { signal }) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve({
        query,
        matches: [
          query + " — language documentation",
          query + " — runtime reference",
          query + " — working example"
        ]
      });
    }, 900);

    function onAbort() {
      clearTimeout(timer);
      cleanup();
      reject(signal.reason);
    }

    function cleanup() {
      signal.removeEventListener("abort", onAbort);
    }

    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
}

function SearchPanel() {
  const operation = State.useAsyncOperation(waitForResult, { timeoutMs: 10000 });

  return h("section", { className: "panel" },
    h("h1", {}, "Async component state"),
    h("p", { role: "status", "aria-live": "polite" },
      "Status: " + operation.status
    ),
    h("div", { className: "actions" },
      h("button", {
        type: "button",
        onClick: () => operation.run("Vundeka")
          .catch(error => {
            if (error.name !== "AbortError") console.error(error);
          })
      }, "Start search"),
      h("button", {
        type: "button",
        disabled: operation.status !== "pending",
        onClick: () => operation.cancel("Cancelled from the interface")
      }, "Cancel"),
      h("button", {
        type: "button",
        onClick: () => operation.reset()
      }, "Reset")
    ),
    operation.error
      ? h("p", { role: "alert" }, operation.error.message)
      : null,
    operation.data
      ? h("ul", {}, operation.data.matches.map((match, index) =>
          h("li", { key: index }, match)
        ))
      : h("p", {}, "Start the sample search to see pending and success states.")
  );
}

const view = createDOMRenderer().mount({
  root: document.querySelector("#app"),
  component: () => h(SearchPanel, {})
});

window.addEventListener("pagehide", () => view.dispose(), { once: true });
