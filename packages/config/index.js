const PUBLIC_NAME = /^[A-Z][A-Z0-9_]{1,63}$/;

function currentConfig() {
  const value = globalThis.VUNDEKA_CONFIG;
  return value && typeof value === 'object' && !Array.isArray(value) ? value : Object.create(null);
}

function publicValues() {
  const value = currentConfig().publicEnv;
  return value && typeof value === 'object' && !Array.isArray(value) ? value : Object.create(null);
}

function assertPublicName(name) {
  if (typeof name !== 'string' || !PUBLIC_NAME.test(name)) {
    throw new TypeError('Public environment names must be uppercase identifiers (2-64 characters)');
  }
}

/** Return a read-only snapshot of values explicitly allow-listed in vundeka.json. */
export function getPublicConfig() {
  const output = Object.create(null);
  for (const [name, value] of Object.entries(publicValues())) {
    if (PUBLIC_NAME.test(name) && typeof value === 'string') output[name] = value;
  }
  return Object.freeze(output);
}

/** Read one build-time public value. Never reads process.env or server-side secrets. */
export function getPublicEnv(name) {
  assertPublicName(name);
  const value = publicValues()[name];
  return typeof value === 'string' ? value : undefined;
}

export function hasPublicEnv(name) {
  return getPublicEnv(name) !== undefined;
}

/** Read a host-injected, provider-neutral authentication adapter. */
export function getAuthProvider() {
  const provider = currentConfig().authProvider;
  if (!provider || typeof provider !== 'object' || typeof provider.getSession !== 'function' || typeof provider.signIn !== 'function' || typeof provider.signOut !== 'function') {
    throw new Error('No valid Vundeka authProvider was installed in globalThis.VUNDEKA_CONFIG');
  }
  return provider;
}

/** Read a host-injected, provider-neutral data adapter. */
export function getDataAdapter() {
  const adapter = currentConfig().dataAdapter;
  if (!adapter || typeof adapter !== 'object' || !adapter.data || ['select', 'insert', 'update', 'remove', 'upsert'].some(method => typeof adapter.data[method] !== 'function')) {
    throw new Error('No valid Vundeka dataAdapter was installed in globalThis.VUNDEKA_CONFIG');
  }
  return adapter;
}
