import { Alert, Button, Card, Heading, Stack, TextField } from "../../src/ui.js";
import { h } from "../../src/vdom.js";
import {
  createFrontendApp,
  createRouter,
  createRouterLink,
  createDOMRenderer,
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
const profileStore = createStore({
  email: "",
  saved: false,
  items: [
    { id: "a", label: "Alpha" },
    { id: "b", label: "Beta" },
    { id: "c", label: "Gamma" }
  ]
});

function KeyedList(props) {
  return h("ul", { id: "keyed-list" },
    props.items.map(item => h("li", { key: item.id, id: "item-" + item.id }, item.label))
  );
}

function ProfileForm(props) {
  return Card({
    document,
    children: Stack({
      document,
      gap: "12px",
      children: [
        Heading({ document, level: 3, children: "Profile settings" }),
        TextField({
          document,
          id: "ui-email",
          label: "Email address",
          description: "Used for account notifications.",
          value: props.email,
          onChange(value) {
            profileStore.setState({ ...profileStore.getState(), email: value, saved: false });
          }
        }),
        Alert({
          document,
          id: "ui-status",
          tone: props.saved ? "success" : "info",
          children: props.saved ? "Profile saved" : "Changes are not saved"
        }),
        Button({
          document,
          id: "ui-save",
          children: "Save profile",
          onClick() {
            profileStore.setState({ ...profileStore.getState(), saved: true });
          }
        }),
        Button({
          document,
          id: "ui-reorder",
          variant: "secondary",
          children: "Reorder items",
          onClick() {
            const current = profileStore.getState();
            profileStore.setState({ ...current, items: [...current.items].reverse() });
          }
        })
      ]
    })
  });
}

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
    const uiRoot = document.createElement("div");
    uiRoot.id = "ui-root";
    const keyedRoot = document.createElement("div");
    keyedRoot.id = "keyed-root";
    mountRoot.replaceChildren(nav, content, uiRoot, keyedRoot);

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

    const profileView = await mountReactiveComponent({
      renderer: createDOMRenderer({ document }),
      component: ProfileForm,
      root: uiRoot,
      state,
      bindings: {
        email: { store: "profile", select: value => value.email },
        saved: { store: "profile", select: value => value.saved }
      }
    });

    const keyedView = await mountReactiveComponent({
      renderer: createDOMRenderer({ document }),
      component: KeyedList,
      root: keyedRoot,
      state,
      bindings: {
        items: { store: "profile", select: value => value.items }
      }
    });

    return async () => {
      home.dispose();
      settings.dispose();
      await view.dispose();
      await profileView.dispose();
      await keyedView.dispose();
    };
  }
});

app.registerStore("counter", store);
app.registerStore("profile", profileStore);
await app.mount();

window.__vundekaReady = true;
window.__vundekaFixture = {
  app,
  router,
  store,
  profileStore,
  get listenerCount() { return store.listenerCount; }
};
