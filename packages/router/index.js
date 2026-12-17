/**
 * Vundeka Router — dependency-free browser router.
 * Supports History API routing, legacy hash routing, dynamic segments,
 * nested route layouts, query strings, not-found routes and subscriptions.
 */

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function normalizePath(path) {
  if (typeof path !== 'string') throw new TypeError('Vundeka route path must be a string');
  const trimmed = path.trim();
  if (!trimmed || trimmed === '/') return '/';
  const leading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return leading.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/';
}

function joinPaths(parent, child) {
  if (!child || child === '/') return normalizePath(parent || '/');
  if (child.startsWith('/')) return normalizePath(child);
  return normalizePath(`${parent === '/' ? '' : parent}/${child}`);
}

function flattenRoutes(input, parentPath = '/', parentChain = [], output = []) {
  if (Array.isArray(input)) {
    for (const definition of input) {
      if (!isPlainObject(definition)) throw new TypeError('Vundeka route definitions must be objects');
      const path = joinPaths(parentPath, definition.path ?? '');
      const chain = [...parentChain, definition];
      if (definition.component !== undefined || definition.element !== undefined || definition.value !== undefined || !definition.children?.length) {
        output.push({ path, definition, chain });
      }
      if (definition.children) flattenRoutes(definition.children, path, chain, output);
    }
    return output;
  }
  if (!isPlainObject(input)) throw new TypeError('Vundeka routes must be an object or an array');
  for (const [path, value] of Object.entries(input)) {
    if (path === '*') continue;
    output.push({ path: normalizePath(path), definition: { value }, chain: [{ value }] });
  }
  return output;
}

function matchPattern(pattern, pathname) {
  const expected = pattern.split('/').filter(Boolean);
  const actual = pathname.split('/').filter(Boolean);
  const params = Object.create(null);
  let consumed = 0;
  for (let i = 0; i < expected.length; i += 1) {
    const segment = expected[i];
    if (segment === '*') {
      params['*'] = actual.slice(consumed).map(decodeSegment).join('/');
      consumed = actual.length;
      break;
    }
    const current = actual[consumed];
    if (segment.startsWith(':')) {
      const optional = segment.endsWith('?');
      const key = segment.slice(1, optional ? -1 : undefined);
      if (current === undefined) {
        if (optional) continue;
        return null;
      }
      params[key] = decodeSegment(current);
      consumed += 1;
    } else {
      if (current === undefined || decodeSegment(current) !== segment) return null;
      consumed += 1;
    }
  }
  if (consumed !== actual.length) return null;
  const staticCount = expected.filter(segment => !segment.startsWith(':') && segment !== '*').length;
  return { params, score: staticCount * 10 + expected.length };
}

function decodeSegment(value) {
  try { return decodeURIComponent(value); }
  catch { return value; }
}

function readLocation(mode) {
  const location = globalThis.location;
  if (!location) return { pathname: '/', search: '' };
  if (mode === 'hash') {
    const raw = String(location.hash || '').replace(/^#/, '') || '/';
    const parsed = new URL(raw, 'http://vundeka.local');
    return { pathname: parsed.pathname, search: parsed.search };
  }
  return { pathname: location.pathname || '/', search: location.search || '' };
}

export function createRouter(routes, onChange = () => {}, options = {}) {
  if (typeof onChange !== 'function') throw new TypeError('Vundeka router onChange must be a function');
  const mode = options.mode || (typeof globalThis.location?.pathname === 'string' ? 'history' : 'hash');
  if (!['history', 'hash'].includes(mode)) throw new TypeError('Router mode must be "history" or "hash"');
  const basePath = options.basePath ? normalizePath(options.basePath) : '';
  const entries = flattenRoutes(routes);
  const fallback = options.notFound ?? (isPlainObject(routes) ? routes['*'] : undefined);
  const listeners = new Set();
  let current = null;
  let started = false;

  const resolve = () => {
    const location = readLocation(mode);
    let pathname = normalizePath(location.pathname);
    if (basePath && pathname.startsWith(basePath)) pathname = pathname.slice(basePath.length) || '/';
    const candidates = entries
      .map(entry => ({ entry, match: matchPattern(entry.path, pathname) }))
      .filter(item => item.match)
      .sort((a, b) => b.match.score - a.match.score);
    const selected = candidates[0] || null;
    const query = new URLSearchParams(location.search);
    const route = selected?.entry.definition ?? null;
    const leaf = selected?.entry.chain?.at(-1) ?? null;
    current = {
      path: pathname,
      pathname,
      search: location.search,
      query,
      params: selected?.match.params ?? Object.create(null),
      route,
      chain: selected?.entry.chain ?? [],
      layouts: (selected?.entry.chain ?? []).slice(0, -1),
      element: leaf?.element ?? leaf?.component ?? leaf?.value ?? fallback,
      matched: Boolean(selected),
      notFound: !selected
    };
    const callbackValue = selected
      ? (leaf?.element ?? leaf?.component ?? leaf?.value ?? route)
      : fallback;
    onChange(callbackValue, pathname, current);
    for (const listener of listeners) listener(current);
    return current;
  };

  const navigate = (to, navigationOptions = {}) => {
    if (typeof to !== 'string' || !to.trim()) throw new TypeError('Vundeka navigation target must be a non-empty string');
    const target = to.trim();
    if (/^(?:https?:)?\/\//i.test(target)) throw new TypeError('Vundeka router only navigates within the current origin');
    if (mode === 'hash') {
      if (!globalThis.location) throw new Error('Vundeka hash router requires a browser location');
      globalThis.location.hash = target.startsWith('#') ? target.slice(1) : (target.startsWith('/') ? target : `/${target}`);
      if (!started) return resolve();
      return undefined;
    }
    if (!globalThis.history || !globalThis.location) throw new Error('Vundeka history router requires browser history and location');
    const url = new URL(target, globalThis.location.origin || 'http://vundeka.local');
    if (url.origin !== (globalThis.location.origin || url.origin)) throw new TypeError('Vundeka router cannot navigate to another origin');
    const destination = `${basePath}${url.pathname === '/' ? '/' : url.pathname}${url.search}${url.hash}`;
    const method = navigationOptions.replace ? 'replaceState' : 'pushState';
    globalThis.history[method](navigationOptions.state ?? null, '', destination);
    return resolve();
  };

  const onPopState = () => resolve();
  const onHashChange = () => resolve();
  const start = () => {
    if (!started) {
      globalThis.addEventListener?.(mode === 'hash' ? 'hashchange' : 'popstate', mode === 'hash' ? onHashChange : onPopState);
      started = true;
    }
    return resolve();
  };
  const destroy = () => {
    if (started) globalThis.removeEventListener?.(mode === 'hash' ? 'hashchange' : 'popstate', mode === 'hash' ? onHashChange : onPopState);
    started = false;
    listeners.clear();
  };
  const subscribe = listener => {
    if (typeof listener !== 'function') throw new TypeError('Router subscriber must be a function');
    listeners.add(listener);
    if (current) listener(current);
    return () => listeners.delete(listener);
  };
  const createHref = path => {
    const normalized = path.startsWith('/') ? path : `/${path}`;
    return mode === 'hash' ? `#${normalized}` : `${basePath}${normalized}`;
  };

  return {
    navigate,
    start,
    resolve,
    current: () => current,
    subscribe,
    createHref,
    destroy,
    mode
  };
}

export { matchPattern, normalizePath };
