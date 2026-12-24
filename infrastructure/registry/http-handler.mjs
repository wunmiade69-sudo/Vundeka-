import { createHash, randomUUID } from 'node:crypto';
import { RegistryServiceError } from './registry-service.mjs';

const MAX_JSON_BYTES = 256 * 1024;
const MAX_ARTIFACT_BYTES = 50 * 1024 * 1024;
const ARTIFACT_MEDIA_TYPE = 'application/vnd.vundeka.source-package+tar';

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function bearerToken(request) {
  const value = request.headers.get('authorization') || '';
  const match = /^Bearer ([A-Za-z0-9._~-]{16,8192})$/.exec(value);
  if (!match) throw new HttpError(401, 'unauthenticated', 'A valid publisher bearer token is required.');
  return match[1];
}

function segments(pathname) {
  try {
    return pathname.split('/').filter(Boolean).map(part => {
      const value = decodeURIComponent(part);
      if (!value || value.includes('/') || value.includes('\\') || value === '.' || value === '..') {
        throw new Error('unsafe path segment');
      }
      return value;
    });
  } catch {
    throw new HttpError(400, 'invalid_path', 'Request path is invalid.');
  }
}

async function readBody(request, limit, mediaType) {
  const contentType = (request.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
  if (contentType !== mediaType) throw new HttpError(415, 'unsupported_media_type', 'Request content type is not supported.');
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) throw new HttpError(413, 'request_too_large', 'Request body exceeds the configured size limit.');
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      if (!(item.value instanceof Uint8Array)) throw new HttpError(400, 'invalid_body', 'Request body stream is invalid.');
      size += item.value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        throw new HttpError(413, 'request_too_large', 'Request body exceeds the configured size limit.');
      }
      chunks.push(Buffer.from(item.value));
    }
  } finally {
    reader.releaseLock();
  }
  return new Uint8Array(Buffer.concat(chunks, size));
}

async function jsonBody(request) {
  const bytes = await readBody(request, MAX_JSON_BYTES, 'application/json');
  try {
    const value = JSON.parse(Buffer.from(bytes).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        Object.getPrototypeOf(value) !== Object.prototype) throw new Error('not an object');
    return value;
  } catch {
    throw new HttpError(400, 'invalid_json', 'Request body must be a valid JSON object.');
  }
}

function provenanceHeader(request) {
  const encoded = request.headers.get('x-vundeka-provenance');
  if (!encoded || encoded.length > 8 * 1024 || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
    throw new HttpError(400, 'missing_provenance', 'A bounded base64url X-Vundeka-Provenance header is required.');
  }
  try {
    const bytes = Buffer.from(encoded, 'base64url');
    if (bytes.toString('base64url') !== encoded) throw new Error('non-canonical base64url');
    const value = JSON.parse(bytes.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
    return value;
  } catch {
    throw new HttpError(400, 'invalid_provenance', 'Provenance header is not valid canonical JSON.');
  }
}

function response(status, body, headers = {}) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
      ...headers
    }
  });
}

function errorResponse(error, requestId) {
  const known = error instanceof HttpError || error instanceof RegistryServiceError;
  const status = known ? error.status : 500;
  const code = known ? error.code : 'internal_error';
  const message = known ? error.message : 'Registry request could not be completed.';
  return response(status, { code, message, requestId });
}

/**
 * Fetch-compatible registry API handler. It is framework-neutral and can be
 * mounted in Node, a worker or a serverless adapter. It never exposes storage
 * credentials, filesystem paths or raw exceptions.
 */
export function createRegistryHttpHandler({ service, rateLimiter, clientAddress } = {}) {
  if (!service || typeof service.reservePublish !== 'function' ||
      typeof service.completePublish !== 'function' ||
      typeof service.getUploadStatus !== 'function' ||
      typeof service.getVersion !== 'function' ||
      typeof service.getPackageSummary !== 'function' ||
      typeof service.listVersions !== 'function' ||
      typeof service.searchPackages !== 'function' ||
      typeof service.downloadArtifact !== 'function' ||
      !rateLimiter || typeof rateLimiter.consume !== 'function' ||
      typeof clientAddress !== 'function') {
    throw new TypeError('Registry service, shared rate limiter and trusted client-address resolver are required.');
  }

  return async function handle(request) {
    const requestId = randomUUID();
    try {
      if (!(request instanceof Request)) throw new HttpError(400, 'invalid_request', 'A Fetch Request is required.');
      const method = request.method.toUpperCase();
      const address = clientAddress(request);
      if (typeof address !== 'string' || !address.trim() || address.length > 128) {
        throw new HttpError(503, 'client_address_unavailable', 'Trusted client address is unavailable for rate limiting.');
      }
      const addressKey = createHash('sha256').update(address).digest('hex');
      const rate = await rateLimiter.consume('registry:http:' + addressKey, { limit: 120, windowMs: 60_000 });
      if (!rate?.allowed) throw new HttpError(429, 'rate_limited', 'Registry request rate limit exceeded.');
      const url = new URL(request.url);
      const parts = segments(url.pathname);
      if (parts[0] === 'v1') parts.shift();

      if (method === 'POST' && parts.length === 5 &&
          parts[0] === 'publishers' && parts[2] === 'packages' && parts[4] === 'versions') {
        const body = await jsonBody(request);
        const result = await service.reservePublish({
          token: bearerToken(request),
          namespace: parts[1],
          packageName: parts[3],
          version: body.version,
          manifest: body.manifest,
          artifactSize: body.artifactSize,
          idempotencyKey: request.headers.get('idempotency-key')
        });
        return response(201, result);
      }

      if (method === 'GET' && parts.length === 2 && parts[0] === 'uploads') {
        const result = await service.getUploadStatus({
          token: bearerToken(request), uploadId: parts[1]
        });
        return response(200, result);
      }

      if (method === 'POST' && parts.length === 3 && parts[0] === 'uploads' && parts[2] === 'complete') {
        const artifact = await readBody(request, MAX_ARTIFACT_BYTES, ARTIFACT_MEDIA_TYPE);
        const result = await service.completePublish({
          token: bearerToken(request),
          uploadId: parts[1],
          idempotencyKey: request.headers.get('idempotency-key'),
          artifact,
          provenance: provenanceHeader(request)
        });
        return response(200, result);
      }

      if (method === 'GET' && parts.length === 3 &&
          parts[0] === 'packages') {
        const summary = await service.getPackageSummary({ namespace: parts[1], packageName: parts[2] });
        return response(200, summary, { 'cache-control': 'public, max-age=60' });
      }

      if (method === 'GET' && parts.length === 4 &&
          parts[0] === 'packages' && parts[3] === 'versions') {
        const url = new URL(request.url);
        const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : 25;
        const result = await service.listVersions({
          namespace: parts[1], packageName: parts[2],
          cursor: url.searchParams.get('cursor'), limit
        });
        return response(200, result, { 'cache-control': 'public, max-age=60' });
      }

      if (method === 'GET' && parts.length === 5 &&
          parts[0] === 'packages' && parts[3] === 'versions') {
        const metadata = await service.getVersion({
          namespace: parts[1], packageName: parts[2], version: parts[4]
        });
        return response(200, metadata, { 'cache-control': 'public, max-age=300' });
      }

      if (method === 'GET' && parts.length === 1 && parts[0] === 'search') {
        const url = new URL(request.url);
        const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : 25;
        const result = await service.searchPackages({
          query: url.searchParams.get('q'),
          cursor: url.searchParams.get('cursor'),
          limit
        });
        return response(200, result, { 'cache-control': 'public, max-age=60' });
      }

      if (method === 'GET' && parts.length === 3 &&
          parts[0] === 'artifacts' && parts[1] === 'sha256') {
        const result = await service.downloadArtifact({ digest: parts[2] });
        return new Response(result.bytes, {
          status: 200,
          headers: {
            'content-type': ARTIFACT_MEDIA_TYPE,
            'content-length': String(result.bytes.byteLength),
            'content-disposition': 'attachment',
            'etag': '"' + parts[2] + '"',
            'cache-control': 'public, max-age=300',
            'x-content-type-options': 'nosniff'
          }
        });
      }

      if (!['GET', 'POST'].includes(method)) {
        return response(405, { code: 'method_not_allowed', message: 'HTTP method is not supported.', requestId }, { allow: 'GET, POST' });
      }
      return response(404, { code: 'route_not_found', message: 'Registry route was not found.', requestId });
    } catch (error) {
      return errorResponse(error, requestId);
    }
  };
}
