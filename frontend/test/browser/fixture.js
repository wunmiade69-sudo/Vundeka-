import {
  createFrontendApp,
  createRouter,
  createRouterLink,
  mountReactiveComponent
} from "../../src/index.js";

function createStore(initialState) {
  let state = initialState;
  const listeners = new Set();
  return {
    getState() { return state; },
    setState(next) {
      state = next;
      for (const listener of [...listeners]) listener(state);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get listenerCount() { return listeners.size; }
  };
}

const root = document.querySelector("#app");
const store = createStore({ count: 0 });
const router = createRouter({
  window,
  routes: [
    { path: "/", name: "home", component: "HomePage" },
    { path: "/settings", name: "settings", component: "SettingsPage" }
  ]
});

const app = createFrontendApp({
  router,
  root,
  onError(error, context) {
    window.__vundekaError = { message: error.message, phase: context.phase };
  },
  async render({ route, root: mountRoot, state }) {
    const nav = document.createElement("nav");
    nav.setAttribute("aria-label", "Main navigation");

    const home = createRouterLink({
      router,
      to: { name: "home" },
      document,
      children: "Home",
      className: "vdk-link",
      activeClass: "is-active"
    });
    const settings = createRouterLink({
      router,
      to: { name: "settings" },
      document,
      children: "Settings",
      className: "vdk-link",
      activeClass: "is-active"
    });
    nav.append(home.element, settings.element);

    const content = document.createElement("div");
    content.dataset.testid = "content";
    mountRoot.replaceChildren(nav, content);

    const renderer = {
      mount({ component, root: componentRoot, props }) {
        const section = document.createElement("section");
        const heading = document.createElement("h1");
        heading.dataset.testid = "view-title";
        heading.textContent = component;

        const count = document.createElement("output");
        count.dataset.testid = "count";
        count.textContent = String(props.count);

        const increment = document.createElement("button");
        increment.type = "button";
        increment.textContent = "Increment";
        const onIncrement = () => store.setState({ count: store.getState().count + 1 });
        increment.addEventListener("click", onIncrement);

        section.append(heading, count, increment);
        componentRoot.replaceChildren(section);

        return {
          update(nextProps) {
            count.textContent = String(nextProps.count);
          },
          dispose() {
            increment.removeEventListener("click", onIncrement);
            section.remove();
          }
        };
      }
    };

    const view = await mountReactiveComponent({
      renderer,
      component: route.component,
      root: content,
      state,
      bindings: {
        count: { store: "counter", select: value => value.count }
      }
    });

    return async () => {
      home.dispose();
      settings.dispose();
      await view.dispose();
    };
  }
});

app.registerStore("counter", store);
await app.mount();

window.__vundekaReady = true;
window.__vundekaFixture = {
  app,
  router,
  store,
  get listenerCount() { return store.listenerCount; }
};
