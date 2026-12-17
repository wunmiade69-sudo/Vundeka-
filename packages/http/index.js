/**
 * Browser/Node HTTP client for Vundeka applications.
 *
 * Security defaults:
 * - HTTP(S) only; URL user-info is rejected.
 * - The configured API origin is trusted. Other origins must be allow-listed.
 * - The token provider is called only after the destination origin is approved.
 * - Redirects are rejected by default so credentials cannot silently follow redirects.
 * - Cookie credentials remain same-origin unless the caller explicitly opts in.
 *
 * The small API is deliberately independent of Express, FastAPI, Supabase or any
 * other server framework. It speaks ordinary HTTP and JSON by default.
 */

const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const ALLOWED_CREDENTIALS = new Set(['omit', 'same-origin', 'include']);
const RESPONSE_TYPES = new Set(['auto', 'json', 'text', 'blob', 'arrayBuffer']);
const JSON_TYPES = /(?:^|\/)json(?:$|;)|\+json(?:$|;)/i;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function toHttpUrl(value, label) {
  let url;
  try { url = new URL(value); }
  catch { throw new TypeError(`${label} must be a valid absolute URL`); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new TypeError(`${label} must use HTTP or HTTPS`);
  if (url.username || url.password) throw new TypeError(`${label} must not contain URL credentials`);
  return url;
}

function makeError(message, details = {}) {
  const ErrorType = details.ErrorType || VundekaHttpError;
  return new ErrorType(message, details);
}

export class VundekaHttpError extends Error {
  constructor(message, details = {}) {
    super(message, details.cause ? { cause: details.cause } : undefined);
    this.name = new.target.name;
    this.code = details.code || 'HTTP_ERROR';
    if (details.status !== undefined) this.status = details.status;
    if (details.statusText !== undefined) this.statusText = details.statusText;
    if (details.data !== undefined) this.data = details.data;
    if (details.url) this.url = details.url;
    if (details.method) this.method = details.method;
    if (details.headers) this.headers = new Headers(details.headers);
    if (details.requestId) this.requestId = details.requestId;
    if (details.retryAfter !== undefined) this.retryAfter = details.retryAfter;
    if (details.issues !== undefined) this.issues = details.issues;
  }
}

export class VundekaNetworkError extends VundekaHttpError {}
export class VundekaTimeoutError extends VundekaHttpError {}
export class VundekaCancelError extends VundekaHttpError {}
export class VundekaOriginError extends VundekaHttpError {}
export class VundekaResponseError extends VundekaHttpError {}
export class VundekaValidationError extends VundekaHttpError {}

function appendParams(url, params) {
  if (params === undefined || params === null) return;
  const entries = params instanceof URLSearchParams
    ? params.entries()
    : params && typeof params === 'object' && !Array.isArray(params)
      ? Object.entries(params)
      : null;
  if (!entries) throw new TypeError('params must be an object or URLSearchParams');
  for (const [key, raw] of entries) {
    if (typeof key !== 'string' || !key) throw new TypeError('Query parameter names must be non-empty strings');
    if (raw === undefined || raw === null) continue;
    const values = Array.isArray(raw) ? raw : [raw];
    for (const value of values) {
      if (value === undefined || value === null) continue;
      if (typeof value === 'object' && !(value instanceof Date)) {
        throw new TypeError(`Query parameter "${key}" values must be scalar values`);
      }
      url.searchParams.append(key, value instanceof Date ? value.toISOString() : String(value));
    }
  }
}

function applySchema(schema, value, phase, context) {
  if (schema === undefined || schema === null) return value;
  try {
    if (typeof schema === 'function') {
      const result = schema(value, context);
      if (result === false) throw new Error(`${phase} validation returned false`);
      return result === undefined || result === true ? value : result;
    }
    if (typeof schema.safeParse === 'function') {
      const result = schema.safeParse(value);
      if (!result?.success) {
        throw makeError(`${phase} did not match its schema`, {
          ErrorType: VundekaValidationError,
          code: phase === 'Request' ? 'INVALID_REQUEST_DATA' : 'INVALID_RESPONSE_DATA',
          issues: result?.error?.issues || result?.issues || []
        });
      }
      return result.data;
    }
    if (typeof schema.parse === 'function') return schema.parse(value);
  } catch (cause) {
    if (cause instanceof VundekaHttpError) throw cause;
    throw makeError(`${phase} validation failed: ${cause?.message || 'schema rejected the value'}`, {
      ErrorType: VundekaValidationError,
      code: phase === 'Request' ? 'INVALID_REQUEST_DATA' : 'INVALID_RESPONSE_DATA',
      issues: cause?.issues,
      cause
    });
  }
  throw new TypeError(`${phase.toLowerCase()}Schema must be a function or provide parse()/safeParse()`);
}

function serializeBody(value, headers) {
  if (value === undefined) return undefined;
  if (typeof FormData !== 'undefined' && value instanceof FormData) {
    // The browser must add the multipart boundary; a global JSON Content-Type is invalid here.
    headers.delete('Content-Type');
    return value;
  }
  if (typeof Blob !== 'undefined' && value instanceof Blob) return value;
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return value;
  if (typeof URLSearchParams !== 'undefined' && value instanceof URLSearchParams) {
    if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/x-www-form-urlencoded;charset=UTF-8');
    return value;
  }
  if (typeof ReadableStream !== 'undefined' && value instanceof ReadableStream) return value;
  if (typeof value === 'string') return value;
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  try { return JSON.stringify(value); }
  catch (cause) {
    throw makeError('Request body could not be serialized as JSON', {
      ErrorType: VundekaValidationError, code: 'REQUEST_SERIALIZATION_FAILED', cause
    });
  }
}

function errorMessage(data, status, statusText) {
  if (typeof data === 'string' && data.trim()) return data.slice(0, 500);
  if (data && typeof data === 'object') {
    for (const key of ['detail', 'message', 'error', 'title']) {
      if (typeof data[key] === 'string' && data[key].trim()) return data[key].slice(0, 500);
    }
  }
  return `HTTP ${status}${statusText ? ` ${statusText}` : ''}`;
}

function getRequestId(headers) {
  return headers.get('x-request-id') || headers.get('traceparent') || undefined;
}

async function readResponse(response, method, responseType, url, requestMethod) {
  if (response.status === 204 || response.status === 205 || method === 'HEAD') return null;
  if (responseType === 'blob') return response.blob();
  if (responseType === 'arrayBuffer') return response.arrayBuffer();
  if (responseType === 'text') return response.text();
  const contentType = response.headers.get('content-type') || '';
  const parseJson = responseType === 'json' || (responseType === 'auto' && JSON_TYPES.test(contentType));
  if (!parseJson) return response.text();
  const text = await response.text();
  if (!text.trim()) return null;
  try { return JSON.parse(text); }
  catch (cause) {
    throw makeError('The API returned invalid JSON', {
      ErrorType: VundekaResponseError,
      code: 'INVALID_JSON_RESPONSE',
      status: response.status,
      statusText: response.statusText,
      url,
      method: requestMethod,
      cause
    });
  }
}

export function createHttpClient(baseURL = '', options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('HTTP client options must be an object');
  const originFallback = globalThis.location?.origin || 'http://localhost';
  const base = toHttpUrl(baseURL || originFallback, 'API base URL');
  const timeout = Number.isFinite(options.timeout) && options.timeout > 0 ? options.timeout : 15000;
  const defaultHeaders = new Headers(options.headers || {});
  const credentials = options.credentials || 'same-origin';
  if (!ALLOWED_CREDENTIALS.has(credentials)) throw new TypeError('credentials must be omit, same-origin or include');
  if (options.getToken !== undefined && typeof options.getToken !== 'function') throw new TypeError('getToken must be a function');

  const allowedOrigins = new Set([base.origin]);
  if (options.allowedOrigins !== undefined && !Array.isArray(options.allowedOrigins)) {
    throw new TypeError('allowedOrigins must be an array of absolute HTTP/HTTPS origins');
  }
  for (const item of options.allowedOrigins || []) {
    const allowed = toHttpUrl(item, 'Allowed API origin');
    if (allowed.pathname !== '/' || allowed.search || allowed.hash) {
      throw new TypeError('allowedOrigins entries must contain an origin only');
    }
    allowedOrigins.add(allowed.origin);
  }

  function resolveUrl(path, params) {
    if (typeof path !== 'string' || !path.trim()) throw new TypeError('Request path must be a non-empty string');
    let url;
    try { url = new URL(path, base); }
    catch { throw new TypeError('Request path must resolve to a valid URL'); }
    if (!['http:', 'https:'].includes(url.protocol)) throw new TypeError('API requests must use HTTP or HTTPS');
    if (url.username || url.password) throw new TypeError('API requests must not contain URL credentials');
    if (!allowedOrigins.has(url.origin)) {
      throw makeError(`Request origin ${url.origin} is not allow-listed`, {
        ErrorType: VundekaOriginError, code: 'ORIGIN_NOT_ALLOWED', url: url.toString()
      });
    }
    appendParams(url, params);
    url.hash = '';
    return url;
  }

  async function execute(method, path, body, requestOptions = {}) {
    if (!requestOptions || typeof requestOptions !== 'object' || Array.isArray(requestOptions)) {
      throw new TypeError('Request options must be an object');
    }
    const url = resolveUrl(path, requestOptions.params);
    const verb = String(method || 'GET').toUpperCase();
    if (!ALLOWED_METHODS.has(verb)) throw new TypeError(`Unsupported HTTP method: ${verb}`);
    if ((verb === 'GET' || verb === 'HEAD') && body !== undefined) {
      throw new TypeError(`${verb} requests cannot have a JSON body`);
    }
    const requestTimeout = Number.isFinite(requestOptions.timeout) && requestOptions.timeout > 0
      ? requestOptions.timeout : timeout;
    const requestCredentials = requestOptions.credentials || credentials;
    if (!ALLOWED_CREDENTIALS.has(requestCredentials)) throw new TypeError('credentials must be omit, same-origin or include');
    const responseType = requestOptions.responseType || 'auto';
    if (!RESPONSE_TYPES.has(responseType)) throw new TypeError(`responseType must be one of: ${[...RESPONSE_TYPES].join(', ')}`);

    const controller = new AbortController();
    const externalSignal = requestOptions.signal;
    if (externalSignal !== undefined && (!externalSignal || typeof externalSignal.addEventListener !== 'function')) {
      throw new TypeError('signal must be an AbortSignal');
    }
    let abortKind = '';
    const abortFromExternal = () => {
      abortKind = 'cancelled';
      controller.abort(externalSignal?.reason);
    };
    if (externalSignal?.aborted) abortFromExternal();
    else externalSignal?.addEventListener?.('abort', abortFromExternal, { once: true });
    const timer = setTimeout(() => {
      abortKind = 'timeout';
      controller.abort(new Error('Request timed out'));
    }, requestTimeout);

    let rejectOnAbort;
    const aborted = new Promise((_, reject) => { rejectOnAbort = reject; });
    aborted.catch(() => {});
    const onAbort = () => rejectOnAbort(makeError(
      abortKind === 'cancelled' ? 'Request was cancelled' : 'Request timed out', {
        ErrorType: abortKind === 'cancelled' ? VundekaCancelError : VundekaTimeoutError,
        code: abortKind === 'cancelled' ? 'REQUEST_CANCELLED' : 'REQUEST_TIMEOUT',
        url: url.toString(), method: verb
      }
    ));
    controller.signal.addEventListener('abort', onAbort, { once: true });
    if (controller.signal.aborted) onAbort();

    try {
      let requestBody = body;
      if (requestOptions.requestSchema !== undefined) {
        requestBody = applySchema(requestOptions.requestSchema, requestBody, 'Request', { method: verb, url: url.toString() });
      }
      const headers = new Headers(defaultHeaders);
      new Headers(requestOptions.headers || {}).forEach((value, key) => headers.set(key, value));
      if (!headers.has('Accept')) headers.set('Accept', 'application/json');
      const serializedBody = serializeBody(requestBody, headers);
      if (requestOptions.requestId !== undefined) {
        if (typeof requestOptions.requestId !== 'string' || !requestOptions.requestId.trim()) throw new TypeError('requestId must be a non-empty string');
        headers.set('X-Request-ID', requestOptions.requestId);
      }
      if (!headers.has('Authorization')) {
        const tokenProvider = requestOptions.getToken || options.getToken;
        if (tokenProvider) {
          if (typeof tokenProvider !== 'function') throw new TypeError('getToken must be a function');
          let token;
          try { token = await Promise.race([Promise.resolve().then(() => tokenProvider({ url: url.toString(), method: verb, signal: controller.signal })), aborted]); }
          catch (cause) {
            if (cause instanceof VundekaHttpError) throw cause;
            throw makeError('The access-token provider failed', {
              ErrorType: VundekaHttpError, code: 'TOKEN_PROVIDER_FAILED', url: url.toString(), method: verb, cause
            });
          }
          if (token !== undefined && token !== null && token !== '') {
            if (typeof token !== 'string') throw makeError('The access-token provider must return a string', {
              ErrorType: VundekaValidationError, code: 'INVALID_ACCESS_TOKEN', url: url.toString(), method: verb
            });
            headers.set('Authorization', `Bearer ${token}`);
          }
        }
      }
      if (controller.signal.aborted) throw makeError(abortKind === 'cancelled' ? 'Request was cancelled' : 'Request timed out', {
        ErrorType: abortKind === 'cancelled' ? VundekaCancelError : VundekaTimeoutError,
        code: abortKind === 'cancelled' ? 'REQUEST_CANCELLED' : 'REQUEST_TIMEOUT', url: url.toString(), method: verb
      });

      let response;
      try {
        response = await Promise.race([
          fetch(url, {
            method: verb,
            signal: controller.signal,
            headers,
            credentials: requestCredentials,
            // Reject redirects by default. This is important when Authorization is attached.
            redirect: 'error',
            body: serializedBody
          }),
          aborted
        ]);
      } catch (cause) {
        if (cause instanceof VundekaHttpError) throw cause;
        if (controller.signal.aborted) throw cause;
        throw makeError('Network request failed. Check the API URL, connection and CORS policy.', {
          ErrorType: VundekaNetworkError, code: 'NETWORK_ERROR', url: url.toString(), method: verb, cause
        });
      }

      const responseHeaders = new Headers(response.headers);
      const data = await Promise.race([readResponse(response, verb, responseType, url.toString(), verb), aborted]);
      const metadata = {
        data,
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders,
        url: response.url || url.toString(),
        ok: response.ok,
        requestId: getRequestId(responseHeaders)
      };

      if (!response.ok) {
        throw makeError(errorMessage(data, response.status, response.statusText), {
          ErrorType: VundekaHttpError,
          code: 'HTTP_ERROR',
          status: response.status,
          statusText: response.statusText,
          data,
          url: metadata.url,
          method: verb,
          headers: responseHeaders,
          requestId: metadata.requestId,
          retryAfter: responseHeaders.get('retry-after') || undefined
        });
      }

      metadata.data = await Promise.race([
        Promise.resolve().then(() => applySchema(requestOptions.responseSchema, data, 'Response', metadata)),
        aborted
      ]);
      return metadata;
    } catch (error) {
      if (error instanceof VundekaHttpError) throw error;
      if (controller.signal.aborted) {
        throw makeError(abortKind === 'cancelled' ? 'Request was cancelled' : 'Request timed out', {
          ErrorType: abortKind === 'cancelled' ? VundekaCancelError : VundekaTimeoutError,
          code: abortKind === 'cancelled' ? 'REQUEST_CANCELLED' : 'REQUEST_TIMEOUT',
          url: url.toString(), method: verb, cause: error
        });
      }
      throw error;
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', onAbort);
      externalSignal?.removeEventListener?.('abort', abortFromExternal);
    }
  }

  async function request(method, path, body, requestOptions) {
    return (await execute(method, path, body, requestOptions)).data;
  }
  async function requestWithMeta(method, path, body, requestOptions) {
    return execute(method, path, body, requestOptions);
  }

  return Object.freeze({
    baseURL: base.toString(),
    request,
    requestWithMeta,
    get: (path, opts) => request('GET', path, undefined, opts),
    head: (path, opts) => request('HEAD', path, undefined, opts),
    post: (path, body, opts) => request('POST', path, body, opts),
    put: (path, body, opts) => request('PUT', path, body, opts),
    patch: (path, body, opts) => request('PATCH', path, body, opts),
    delete: (path, body, opts) => body === undefined ? request('DELETE', path, undefined, opts) : request('DELETE', path, body, opts),
    options: (path, opts) => request('OPTIONS', path, undefined, opts)
  });
}

/**
 * Create a named API surface from endpoint descriptors.
 *
 * Each descriptor can map an input value to a path, body and query parameters.
 * Runtime schemas are passed to the HTTP client for request/response validation.
 */
export function createApiClient(httpClient, endpoints) {
  if (!httpClient || typeof httpClient.request !== 'function') throw new TypeError('createApiClient requires a Vundeka HTTP client');
  if (!endpoints || typeof endpoints !== 'object' || Array.isArray(endpoints)) throw new TypeError('endpoints must be an object');
  const api = Object.create(null);
  for (const [name, descriptor] of Object.entries(endpoints)) {
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) throw new TypeError(`Invalid API endpoint name: ${name}`);
    if (!descriptor || typeof descriptor !== 'object') throw new TypeError(`Endpoint "${name}" must be an object`);
    const method = String(descriptor.method || 'GET').toUpperCase();
    if (!ALLOWED_METHODS.has(method)) throw new TypeError(`Endpoint "${name}" has an unsupported method`);
    if (typeof descriptor.path !== 'string' && typeof descriptor.path !== 'function') throw new TypeError(`Endpoint "${name}" path must be a string or function`);
    Object.defineProperty(api, name, { enumerable: true, configurable: false, writable: false, value: async (input, requestOptions = {}) => {
      const path = typeof descriptor.path === 'function' ? descriptor.path(input) : descriptor.path;
      const body = typeof descriptor.body === 'function'
        ? descriptor.body(input)
        : Object.hasOwn(descriptor, 'body') ? descriptor.body
          : SAFE_METHODS.has(method) ? undefined : input;
      const params = typeof descriptor.params === 'function' ? descriptor.params(input) : descriptor.params;
      return httpClient.request(method, path, body, {
        ...requestOptions,
        ...(params === undefined ? {} : { params }),
        ...(descriptor.requestSchema === undefined ? {} : { requestSchema: descriptor.requestSchema }),
        ...(descriptor.responseSchema === undefined ? {} : { responseSchema: descriptor.responseSchema })
      });
    }});
  }
  return Object.freeze(api);
}
