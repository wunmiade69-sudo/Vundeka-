import {
  createDOMRenderer, h, renderToString, useState
} from "../../src/index.js";

function Counter() {
  const [count, setCount] = useState(2);
  return h("button", {
    id: "ssr-action",
    type: "button",
    onClick: () => setCount(value => value + 1)
  }, "Count: " + count);
}

const root = document.querySelector("#app");
root.innerHTML = renderToString(h(Counter, {}));
window.__ssrServerNode = root.firstElementChild;
window.__ssrView = createDOMRenderer({ document }).hydrate({
  root,
  component: Counter
});
window.__ssrReady = true;
