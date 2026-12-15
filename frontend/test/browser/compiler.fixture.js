import {
  createCompilerRuntime, createDOMRenderer, h, useState
} from "../../src/index.js";

const { UI } = createCompilerRuntime();

function ItemGroup({ title, children = [] } = {}) {
  return UI.fragment(UI.heading(title, 2), ...children);
}

function CompiledApp() {
  const [count, setCount] = useState(0);
  const [name, setName] = useState("Ada");
  const [items, setItems] = useState([
    { id: "alpha", label: "Alpha" },
    { id: "beta", label: "Beta" }
  ]);

  return UI.container(
    UI.heading("Compiled Vundeka app", 1),
    UI.stat("Counter", count, "State is managed by the compiled module"),
    UI.text(count, { id: "count-value" }),
    UI.button("Increment", () => setCount(value => value + 1), { id: "increment" }),
    UI.label("Name", UI.input({
      id: "name-input",
      value: name,
      onInput: event => setName(event.currentTarget.value)
    })),
    h(ItemGroup, { title: "Items" },
      ...UI.each(items, item => h("p", { id: "item-" + item.id }, item.label), item => item.id)
    ),
    UI.button("Reverse items", () => setItems(value => [...value].reverse()), { id: "reverse-items" })
  );
}

const root = document.querySelector("#app");
const view = createDOMRenderer({ document }).mount({ component: CompiledApp, root });
window.__compiledFrontendView = view;
window.__compiledReady = true;
