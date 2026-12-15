const REDIRECT_LIMIT = 10;
const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function assertObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(label + " must be an object");
  }
}

function normalizePath(path, label = "Route path") {
  if (typeof path !== "string" || !path) throw new TypeError(label + " must be a non-empty string");
  const pathWithoutOptionalMarkers = path.replace(/:[A-Za-z_][A-Za-z0-9_]*\?/g, "");
  if (/[?#]/.test(pathWithoutOptionalMarkers)) throw new TypeError(label + " must not contain a query string or hash");
  const parts = path.split("/").filter(Boolean);
  return parts.length ? "/" + parts.join("/") : "/";
}

function joinPaths(parent, child) {
  if (child.startsWith("/")) return normalizePath(child);
  if (!parent || parent === "/") return normalizePath("/" + child);
  return normalizePath(parent + "/" + child);
}

function escapeRegExp(value) {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
}

function compilePath(path) {
  const segments = path.split("/").filter(Boolean);
  const names = [];
  let score = 0;
  let source = "^";

  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];

    if (segment === "*") {
      if (index !== segments.length - 1) throw new TypeError("A wildcard route segment must be last");
      names.push("pathMatch");
      source += "(?:/(.*))?";
      score -= 100;
      continue;
    }

    if (segment.startsWith(":")) {
      const optional = segment.endsWith("?");
      const name = segment.slice(1, optional ? -1 : undefined);
      if (!PARAM_NAME.test(name)) throw new TypeError("Invalid route parameter name: " + segment);
      if (names.includes(name)) throw new TypeError("Duplicate route parameter: " + name);
      names.push(name);
      source += optional ? "(?:/([^/]+))?" : "/([^/]+)";
      score += optional ? 10 : 20;
      continue;
    }

    source += "/" + escapeRegExp(segment);
    score += 40;
  }

  if (segments.length === 0) source += "/";
  source += "/?$";
  return { regex: new RegExp(source), names, score: score + segments.length };
}

function flattenRoutes(routes) {
  if (!Array.isArray(routes) || routes.length === 0) throw new TypeError("At least one route is required");
  const records = [];
  const names = new Set();

  function visit(list, parentPath, parents, parentMeta) {
    for (const route of list) {
      assertObject(route, "Each route");
      if (typeof route.path !== "string") throw new TypeError("Every route requires a path");
      const path = route.path.startsWith("/")
        ? normalizePath(route.path)
        : joinPaths(parentPath || "/", route.path);
      const ownMeta = route.meta ?? {};
      assertObject(ownMeta, "Route meta");
      const meta = Object.assign({}, parentMeta, ownMeta);
      const matched = parents.concat(route);
      const compiled = compilePath(path);

      if (route.name !== undefined) {
        if (typeof route.name !== "string" || !route.name.trim()) throw new TypeError("Route names must be non-empty strings");
        if (names.has(route.name)) throw new Error("Duplicate route name: " + route.name);
        names.add(route.name);
      }

      records.push({
        path, name: route.name, component: route.component, redirect: route.redirect,
        meta, matched, compiled, score: compiled.score, order: records.length
      });

      if (route.children !== undefined) {
        if (!Array.isArray(route.children)) throw new TypeError("Route children must be an array");
        visit(route.children, path, matched, meta);
      }
    }
  }

  visit(routes, "/", [], {});
  records.sort((a, b) => b.score - a.score || b.path.length - a.path.length || a.order - b.order);
  return records;
}

function decodeParam(value, name) {
  try { return decodeURIComponent(value); }
  catch { throw new URIError("Malformed URL encoding in route parameter: " + name); }
}

function matchRecord(records, path) {
  for (const record of records) {
    const match = record.compiled.regex.exec(path);
    if (!match) continue;
    const params = {};
    record.compiled.names.forEach((name, index) => {
      if (match[index + 1] !== undefined) params[name] = decodeParam(match[index + 1], name);
    });
    return { record, params };
  }
  return null;
}

function parseQuery(search) {
  const values = {};
  for (const [key, value] of new URLSearchParams(search)) {
    if (Object.prototype.hasOwnProperty.call(values, key)) {
      values[key] = Array.isArray(values[key]) ? values[key].concat(value) : [values[key], value];
    } else values[key] = value;
  }
  return values;
}

function stringifyQuery(query = {}) {
  assertObject(query, "Query");
  const params = new URLSearchParams();
  for (const [key, raw] of Object.entries(query)) {
    if (raw === undefined || raw === null) continue;
    const values = Array.isArray(raw) ? raw : [raw];
    for (const value of values) {
      if (value === undefined || value === null) continue;
      if (typeof value === "object") throw new TypeError("Query values must be primitive values");
      params.append(key, String(value));
    }
  }
  const result = params.toString();
  return result ? "?" + result : "";
}

function normalizeHash(hash) {
  if (hash === undefined || hash === null || hash === "") return "";
  const value = String(hash);
  return value.startsWith("#") ? value : "#" + value;
}

function normalizeBase(base) {
  if (typeof base !== "string" || !base.startsWith("/")) throw new TypeError("Router base must be an absolute path");
  const clean = normalizePath(base, "Router base");
  return clean === "/" ? "/" : clean + "/";
}

function joinBase(base, path) {
  return base === "/" ? path : base + path.replace(/^\//, "");
}

function stripBase(base, pathname) {
  if (base === "/") return normalizePath(pathname);
  const prefix = base.slice(0, -1);
  if (pathname === prefix || pathname === base) return "/";
  if (!pathname.startsWith(base)) throw new Error("URL is outside the router base: " + pathname);
  return normalizePath(pathname.slice(base.length));
}

function buildNamedPath(record, params = {}) {
  assertObject(params, "Route params");
  const output = [];
  for (const segment of record.path.split("/").filter(Boolean)) {
    if (segment === "*") {
      const raw = params.pathMatch;
      if (raw !== undefined && raw !== null && raw !== "") {
        output.push(String(raw).split("/").map(encodeURIComponent).join("/"));
      }
    } else if (segment.startsWith(":")) {
      const optional = segment.endsWith("?");
      const name = segment.slice(1, optional ? -1 : undefined);
      const value = params[name];
      if (value === undefined || value === null || value === "") {
        if (!optional) throw new TypeError("Missing route parameter: " + name);
      } else output.push(encodeURIComponent(String(value)));
    } else output.push(segment);
  }
  return output.length ? "/" + output.join("/") : "/";
}

function isRedirect(value) {
  return typeof value === "string" || (
    value && typeof value === "object" && !Array.isArray(value) &&
    (typeof value.path === "string" || typeof value.name === "string")
  );
}

function freezeRoute(route) {
  Object.freeze(route.params);
  Object.freeze(route.query);
  Object.freeze(route.meta);
  Object.freeze(route.matched);
  return Object.freeze(route);
}

function buildRouteView(matched, component, notFound) {
  const leafRoute = matched.length ? matched[matched.length - 1] : null;
  let tree = Object.freeze({
    type: notFound ? "not-found" : "page",
    component,
    route: leafRoute
  });
  const layouts = [];

  for (let index = matched.length - 1; index >= 0; index -= 1) {
    const route = matched[index];
    // A parent route component is its layout. A leaf can opt into a
    // layout explicitly without changing its page component.
    const layoutComponent = route.layout ?? (index < matched.length - 1 ? route.component : null);
    if (layoutComponent === undefined || layoutComponent === null) continue;

    layouts.unshift(layoutComponent);
    tree = Object.freeze({
      type: "layout",
      component: layoutComponent,
      route,
      child: tree
    });
  }

  return { view: tree, layouts: Object.freeze(layouts) };
}

export function createRouter(options = {}) {
  assertObject(options, "Router options");
  const {
    routes, window: windowRef = globalThis.window, base = "/", notFound,
    onError = () => {}
  } = options;

  if (!windowRef || !windowRef.history || !windowRef.location) {
    throw new TypeError("A browser-compatible window with history and location is required");
  }
  if (typeof onError !== "function") throw new TypeError("onError must be a function");

  const basePath = normalizeBase(base);
  const records = flattenRoutes(routes);
  const byName = new Map(records.filter(record => record.name).map(record => [record.name, record]));
  const beforeGuards = new Set();
  const afterGuards = new Set();
  const listeners = new Set();
  let current = null;
  let started = false;
  let sequence = 0;
  let activeController = null;

  function makeLocation(path, query = {}, hash = "") {
    const normalized = normalizePath(path);
    const search = stringifyQuery(query);
    const normalizedHash = normalizeHash(hash);
    return {
      path: normalized,
      fullPath: normalized + search + normalizedHash,
      href: joinBase(basePath, normalized) + search + normalizedHash,
      query: parseQuery(search),
      hash: normalizedHash
    };
  }

  function resolve(to) {
    let location;
    let matched;

    if (typeof to === "string") {
      let parsed;
      try { parsed = new URL(to, windowRef.location.href); }
      catch { throw new TypeError("Invalid navigation target"); }
      const currentOrigin = new URL(windowRef.location.href).origin;
      if (parsed.origin !== currentOrigin) throw new Error("External URLs cannot be resolved by the Vundeka router");
      // Root-relative targets are application paths. Browser location URLs carry
      // the deployment base and are stripped before matching.
      const isAppPath = to.startsWith("/") && !to.startsWith("//");
      const path = isAppPath ? normalizePath(parsed.pathname) : stripBase(basePath, parsed.pathname);
      location = {
        path,
        fullPath: path + parsed.search + parsed.hash,
        href: joinBase(basePath, path) + parsed.search + parsed.hash,
        query: parseQuery(parsed.search),
        hash: parsed.hash
      };
    } else {
      assertObject(to, "Navigation target");
      const query = to.query || {};
      const hash = to.hash || "";
      let path;
      if (to.name !== undefined) {
        const record = byName.get(to.name);
        if (!record) throw new Error("Unknown route name: " + to.name);
        const params = to.params || {};
        assertObject(params, "Route params");
        path = buildNamedPath(record, params);
        matched = { record, params: { ...params } };
      } else if (typeof to.path === "string") path = normalizePath(to.path);
      else throw new TypeError("Navigation target requires a path or route name");
      location = makeLocation(path, query, hash);
    }

    if (!matched) matched = matchRecord(records, location.path);
    const record = matched?.record || null;
    const matchedRoutes = record?.matched || [];
    const pageComponent = record?.component ?? notFound ?? null;
    const routeView = buildRouteView(matchedRoutes, pageComponent, !record);
    return freezeRoute({
      path: location.path, fullPath: location.fullPath, href: location.href,
      name: record?.name || null, params: matched?.params || {},
      query: location.query, hash: location.hash, meta: record?.meta || {},
      matched: matchedRoutes, component: pageComponent,
      view: routeView.view, layouts: routeView.layouts,
      record, notFound: !record
    });
  }

  function reportError(error, context) {
    try { onError(error, context); } catch {}
  }

  function notify(route, from, failure = null) {
    for (const listener of [...listeners]) {
      try { listener(route, from, failure); }
      catch (error) { reportError(error, { phase: "subscriber", route, from }); }
    }
  }

  function restoreCurrentLocation() {
    if (current) windowRef.history.replaceState(windowRef.history.state ?? null, "", current.href);
  }

  async function navigate(to, navigationOptions = {}) {
    const { replace = false, trigger = "imperative", state = null } = navigationOptions;
    const id = ++sequence;
    if (activeController) activeController.abort();
    const controller = new AbortController();
    activeController = controller;
    const from = current;

    try {
      let target = resolve(to);
      let redirects = 0;

      while (true) {
        if (controller.signal.aborted || id !== sequence) return { status: "cancelled", route: current };

        if (target.record?.redirect !== undefined) {
          if (redirects >= REDIRECT_LIMIT) throw new Error("Too many route redirects");
          redirects += 1;
          const redirect = target.record.redirect;
          target = resolve(typeof redirect === "function" ? await redirect(target) : redirect);
          continue;
        }

        let redirectTarget = null;
        let blocked = false;
        for (const guard of [...beforeGuards]) {
          const result = await guard(target, from, { signal: controller.signal });
          if (controller.signal.aborted || id !== sequence) return { status: "cancelled", route: current };
          if (result === false) { blocked = true; break; }
          if (isRedirect(result)) { redirectTarget = result; break; }
        }

        if (blocked) {
          if (trigger === "popstate") restoreCurrentLocation();
          const failure = { type: "blocked", to: target, from };
          for (const hook of [...afterGuards]) {
            try { await hook(target, from, failure); }
            catch (error) { reportError(error, { phase: "afterEach", route: target, from }); }
          }
          return { status: "blocked", route: current, failure };
        }

        if (redirectTarget) {
          if (redirects >= REDIRECT_LIMIT) throw new Error("Too many navigation redirects");
          redirects += 1;
          target = resolve(redirectTarget);
          continue;
        }

        if (controller.signal.aborted || id !== sequence) return { status: "cancelled", route: current };
        if (current && current.fullPath === target.fullPath && trigger !== "popstate") {
          return { status: "duplicated", route: current };
        }

        if (trigger !== "popstate" && trigger !== "initial") {
          const method = replace || trigger === "initial" ? "replaceState" : "pushState";
          windowRef.history[method](state, "", target.href);
        }

        current = target;
        notify(target, from);
        for (const hook of [...afterGuards]) {
          try { await hook(target, from, null); }
          catch (error) { reportError(error, { phase: "afterEach", route: target, from }); }
        }
        return { status: "success", route: target };
      }
    } catch (error) {
      if (trigger === "popstate") restoreCurrentLocation();
      reportError(error, { phase: "navigation", to, from });
      throw error;
    } finally {
      if (id === sequence) activeController = null;
    }
  }

  function onPopState() {
    navigate(windowRef.location.href, { trigger: "popstate" }).catch(() => {});
  }

  function start() {
    if (started) return Promise.resolve({ status: "started", route: current });
    started = true;
    windowRef.addEventListener?.("popstate", onPopState);
    return navigate(windowRef.location.href, { trigger: "initial", replace: true });
  }

  function stop() {
    if (!started) return;
    started = false;
    windowRef.removeEventListener?.("popstate", onPopState);
    if (activeController) activeController.abort();
    sequence += 1;
    activeController = null;
  }

  function beforeEach(guard) {
    if (typeof guard !== "function") throw new TypeError("Navigation guard must be a function");
    beforeGuards.add(guard);
    return () => beforeGuards.delete(guard);
  }

  function afterEach(hook) {
    if (typeof hook !== "function") throw new TypeError("After-navigation hook must be a function");
    afterGuards.add(hook);
    return () => afterGuards.delete(hook);
  }

  function subscribe(listener) {
    if (typeof listener !== "function") throw new TypeError("Route subscriber must be a function");
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return Object.freeze({
    resolve, navigate, start, stop, beforeEach, afterEach, subscribe,
    back() { windowRef.history.back(); },
    forward() { windowRef.history.forward(); },
    get currentRoute() { return current; },
    get isStarted() { return started; }
  });
}
