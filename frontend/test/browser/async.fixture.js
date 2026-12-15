import {
  createDOMRenderer, createAsyncComponent, ErrorBoundary, h, useEffect
} from "../../src/index.js";

window.__loaderAttempts = 0;
window.__boundaryFailed = true;
window.__asyncChildLifecycle = [];

const AsyncPanel = createAsyncComponent(({ attempt, signal }) => {
  window.__loaderAttempts = attempt + 1;
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  if (attempt === 0) return new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error("Module download failed")), 150);
  });
  return Promise.resolve({
    default: ({ children }) => h("section", { id: "async-loaded" }, children)
  });
}, {
  loading: h("p", { id: "async-loading", role: "status" }, "Loading module"),
  error: ({ error, retry }) => h("button", {
    id: "async-retry",
    type: "button",
    onClick: retry
  }, "Retry: " + error.message)
});

function AsyncChild() {
  useEffect(() => {
    window.__asyncChildLifecycle.push("mounted");
    return () => window.__asyncChildLifecycle.push("unmounted");
  }, []);
  return h("span", {}, "Loaded component child");
}

function FlakyPanel() {
  if (window.__boundaryFailed) throw new Error("Panel render failed");
  return h("p", { id: "boundary-recovered" }, "Boundary recovered");
}

function App() {
  return h("main", {},
    h(AsyncPanel, {}, h(AsyncChild, {})),
    h(ErrorBoundary, {
      fallback: ({ error, reset }) => h("button", {
        id: "boundary-retry",
        type: "button",
        onClick() {
          window.__boundaryFailed = false;
          reset();
        }
      }, "Recover: " + error.message)
    }, h(FlakyPanel, {}))
  );
}

const root = document.querySelector("#app");
const view = createDOMRenderer({ document }).mount({ component: App, root });
window.__vundekaAsyncView = view;
window.__vundekaAsyncReady = true;
