export function createBrowserHarness(initialUrl = "http://vundeka.test/") {
  let entries = [new URL(initialUrl)];
  let index = 0;
  const listeners = new Map();
  let state = null;

  const location = {};
  for (const key of ["href", "origin", "pathname", "search", "hash"]) {
    Object.defineProperty(location, key, {
      enumerable: true,
      get() {
        const url = entries[index];
        return key === "href" ? url.href : url[key];
      }
    });
  }

  function emit(type) {
    for (const listener of listeners.get(type) || []) listener({ type });
  }

  const history = {
    get state() { return state; },
    pushState(nextState, _title, href) {
      const next = new URL(href, entries[index]);
      entries = entries.slice(0, index + 1);
      entries.push(next);
      index += 1;
      state = nextState;
    },
    replaceState(nextState, _title, href) {
      entries[index] = new URL(href, entries[index]);
      state = nextState;
    },
    back() {
      if (index === 0) return;
      index -= 1;
      state = null;
      emit("popstate");
    },
    forward() {
      if (index >= entries.length - 1) return;
      index += 1;
      state = null;
      emit("popstate");
    }
  };

  return {
    location,
    history,
    addEventListener(type, listener) {
      const group = listeners.get(type) || new Set();
      group.add(listener);
      listeners.set(type, group);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    dispatch(type) { emit(type); },
    get historyLength() { return entries.length; }
  };
}
