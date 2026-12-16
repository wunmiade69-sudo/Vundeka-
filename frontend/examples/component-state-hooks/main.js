import {
  createDOMRenderer, createStateScope, createStateContext, h
} from "../../src/index.js";

const State = createStateContext();
const scope = createStateScope();
let count = 0;
const listeners = new Set();
const counterStore = {
  getState: () => ({ count }),
  setState(next) {
    count = typeof next === "function" ? next({ count }).count : next.count;
    for (const listener of [...listeners]) listener({ count });
  },
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }
};
scope.register("counter", counterStore);

function Counter() {
  const value = State.useSelector("counter", state => state.count);
  const update = State.useUpdate("counter");
  return h("button", {
    type: "button",
    onClick: () => update(state => ({ ...state, count: state.count + 1 }))
  }, "Count: " + value);
}

const view = createDOMRenderer().mount({
  root: document.querySelector("#app"),
  component: () => h(State.Provider, { value: scope }, h(Counter, {}))
});

window.addEventListener("pagehide", () => {
  view.dispose();
  scope.dispose();
}, { once: true });
