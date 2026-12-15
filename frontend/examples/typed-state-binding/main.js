import {
  createDOMRenderer,
  createStateScope,
  createTypedBinding,
  h,
  mountReactiveComponent
} from "../../src/index.js";

function createStore(initialState) {
  let currentState = initialState;
  const listeners = new Set();
  return {
    getState() { return currentState; },
    setState(nextState) {
      currentState = typeof nextState === "function" ? nextState(currentState) : nextState;
      for (const listener of [...listeners]) listener(currentState);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get listenerCount() { return listeners.size; }
  };
}

const store = createStore({ name: "Ada", age: 36 });
const state = createStateScope();
state.register("profile", store);
const renderer = createDOMRenderer({ document });
const status = document.querySelector("#status");

function ProfileEditor({ name, age, onNameChange, onAgeChange }) {
  return h("section", { className: "profile-editor" },
    h("label", { htmlFor: "name-input" }, "Name",
      h("input", {
        id: "name-input",
        type: "text",
        value: name,
        autocomplete: "name",
        onInput(event) {
          try {
            onNameChange(event);
            status.textContent = "Name saved to application state.";
          } catch (error) {
            status.textContent = error.message;
            event.currentTarget.value = name;
          }
        }
      })
    ),
    h("label", { htmlFor: "age-input" }, "Age",
      h("input", {
        id: "age-input",
        type: "number",
        min: 0,
        max: 130,
        step: 1,
        value: String(age),
        onInput(event) {
          try {
            onAgeChange(event);
            status.textContent = "Age saved to application state.";
          } catch (error) {
            status.textContent = error.message;
            event.currentTarget.value = String(age);
          }
        }
      })
    ),
    h("p", { id: "profile-summary" }, name + " is " + age + " years old.")
  );
}

const root = document.querySelector("#app");
const view = await mountReactiveComponent({
  renderer: {
    mount({ component, root: mountRoot, props }) {
      const mounted = renderer.mount({ component, root: mountRoot, props });
      return {
        update(nextProps) { mounted.update(nextProps); },
        dispose() { mounted.dispose(); }
      };
    }
  },
  component: ProfileEditor,
  root,
  state,
  bindings: {
    name: createTypedBinding({
      store: "profile",
      select: profile => profile.name,
      type: "string",
      validate: name => name.trim().length > 0 || "Name cannot be empty.",
      update: (profile, name) => ({ ...profile, name })
    }),
    age: createTypedBinding({
      store: "profile",
      select: profile => profile.age,
      type: "integer",
      validate: age => age >= 0 && age <= 130 || "Age must be between 0 and 130.",
      update: (profile, age) => ({ ...profile, age })
    })
  },
  onError(error, context) {
    status.textContent = context.phase + ": " + error.message;
  }
});

window.__typedBindingExample = { view, state, store };
window.__typedBindingReady = true;
