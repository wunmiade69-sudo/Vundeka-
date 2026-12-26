import { createHash } from 'node:crypto';
import { validateVundekaPackageManifest } from '../../packages/manager/index.js';
import { verifyProvenance } from './provenance.mjs';

const PACKAGE_NAME = /^@([a-z][a-z0-9-]{0,38})\/([a-z][a-z0-9-]{0,38})$/;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/;
const DIGEST = /^[a-f0-9]{64}$/;
const ARTIFACT_TYPE = 'application/vnd.vundeka.source-package+tar';
const MAX_ARTIFACT_BYTES = 50 * 1024 * 1024;
const MAX_METADATA_BYTES = 256 * 1024;

export class RegistryPackageSourceError extends Error {
  constructor(code, message, status = null) {
    super(message);
    this.name = 'RegistryPackageSourceError';
    this.code = code;
    this.status = status;
  }
}

function isRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function assertSemver(value, label) {
  if (typeof value !== 'string' || !VERSION.test(value)) {
    throw new TypeError(label + ' must be an exact semantic version.');
  }
  return value;
}

function assertPackageName(value) {
  const match = typeof value === 'string' ? PACKAGE_NAME.exec(value) : null;
  if (!match) throw new TypeError('Package name must use the scoped form @namespace/name.');
  return { name: value, namespace: match[1], packageName: match[2] };
}

function sortedObject(value) {
  return Object.fromEntries(Object.entries(value || {}).sort(([a], [b]) => a.localeCompare(b)));
}

function canonicalObjectEqual(left, right) {
  return JSON.stringify(sortedObject(left)) === JSON.stringify(sortedObject(right));
}

function registryReference(digest) {
  return 'registry:sha256-' + digest;
}

function normalizeFilePath(value) {
  if (typeof value !== 'string' || !value || value.length > 1024 || value.startsWith('/') ||
      value.includes(String.fromCharCode(92)) || value.includes(String.fromCharCode(0)) ||
      value.includes('?') || value.includes('#')) {
    throw new TypeError('Package source contains an invalid relative file path.');
  }
  const parts = value.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) {
    throw new TypeError('Package source paths cannot contain empty, dot or parent segments.');
  }
  if (parts.some(part => ['.git', 'node_modules', 'vundeka_modules', '.vundeka'].includes(part))) {
    throw new TypeError('Package source contains a reserved path segment.');
  }
  const file = parts.at(-1);
  if (file === '.env' || (file.startsWith('.env.') && file !== '.env.example')) {
    throw new TypeError('Package source archives must not contain environment files.');
  }
  return parts.join('/');
}

async function readBoundedBody(response, maxBytes, label) {
  const declared = response.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maxBytes)) {
    throw new RegistryPackageSourceError('response_too_large', label + ' response exceeds its size limit.');
  }
  if (!response.body?.getReader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) {
      throw new RegistryPackageSourceError('response_too_large', label + ' response exceeds its size limit.');
    }
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array)) {
        throw new RegistryPackageSourceError('invalid_response_body', label + ' response yielded invalid bytes.');
      }
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new RegistryPackageSourceError('response_too_large', label + ' response exceeds its size limit.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock?.();
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

async function readJsonResponse(response, maxBytes, label) {
  const bytes = await readBoundedBody(response, maxBytes, label);
  let value;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new RegistryPackageSourceError('invalid_json', label + ' response is not valid UTF-8 JSON.'); }
  if (!isRecord(value)) throw new RegistryPackageSourceError('invalid_json', label + ' response must be a JSON object.');
  return value;
}

async function normalizeSnapshotFiles(input, options) {
  const entries = input instanceof Map ? [...input.entries()] :
    (isRecord(input) ? Object.entries(input) : null);
  if (!entries) throw new RegistryPackageSourceError('invalid_snapshot', 'The isolated unpacker must return a Map or plain object of package files.');
  if (entries.length < 1 || entries.length > options.maxFiles) {
    throw new RegistryPackageSourceError('snapshot_file_limit', 'Unpacked package file count is outside the configured limit.');
  }
  const files = new Map();
  let totalBytes = 0;
  for (const [rawPath, rawValue] of entries) {
    const path = normalizeFilePath(rawPath);
    if (files.has(path)) throw new RegistryPackageSourceError('duplicate_snapshot_path', 'Unpacked package contains duplicate file paths.');
    let bytes;
    if (typeof rawValue === 'string') bytes = new TextEncoder().encode(rawValue);
    else if (rawValue instanceof Uint8Array) bytes = rawValue;
    else if (rawValue instanceof ArrayBuffer) bytes = new Uint8Array(rawValue);
    else throw new RegistryPackageSourceError('invalid_snapshot_file', 'Package snapshot files must be UTF-8 text or byte arrays.');
    if (bytes.byteLength > options.maxFileBytes) {
      throw new RegistryPackageSourceError('snapshot_file_too_large', 'Unpacked package file ' + path + ' exceeds the configured size limit.');
    }
    totalBytes += bytes.byteLength;
    if (totalBytes > options.maxTotalBytes) {
      throw new RegistryPackageSourceError('snapshot_too_large', 'Unpacked package exceeds the aggregate source size limit.');
    }
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw new RegistryPackageSourceError('invalid_utf8', 'Package file ' + path + ' is not valid UTF-8 text.'); }
    files.set(path, text);
  }
  if (!files.has('package.json')) {
    throw new RegistryPackageSourceError('missing_package_manifest', 'Unpacked package is missing package.json.');
  }
  return { files, totalBytes };
}

function orderedPackageFiles(files) {
  const root = new Map();
  for (const [path, source] of files) {
    const parts = path.split('/');
    let directory = root;
    for (let index = 0; index < parts.length; index += 1) {
      const name = parts[index];
      const final = index === parts.length - 1;
      const existing = directory.get(name);
      if (final) {
        if (existing) throw new RegistryPackageSourceError('snapshot_path_collision', 'Package file/directory path collision at ' + path + '.');
        directory.set(name, { kind: 'file', path, source });
      } else {
        if (existing?.kind === 'file') throw new RegistryPackageSourceError('snapshot_path_collision', 'Package file/directory path collision at ' + path + '.');
        if (!existing) directory.set(name, { kind: 'directory', children: new Map() });
        directory = directory.get(name).children;
      }
    }
  }
  const ordered = [];
  function walk(directory) {
    for (const [, entry] of [...directory.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      if (entry.kind === 'file') ordered.push([entry.path, entry.source]);
      else walk(entry.children);
    }
  }
  walk(root);
  return ordered;
}

function computeSourceIntegrity(files) {
  const hash = createHash('sha256');
  for (const [path, text] of orderedPackageFiles(files)) {
    const bytes = Buffer.from(text, 'utf8');
    hash.update(path).update('\0');
    hash.update(String(bytes.byteLength)).update('\0');
    hash.update(bytes).update('\0');
  }
  return 'sha256-' + hash.digest('hex');
}

function validatePackageSnapshot(files, metadata, coordinates) {
  let manifest;
  try { manifest = JSON.parse(files.get('package.json')); }
  catch { throw new RegistryPackageSourceError('invalid_package_manifest', 'Unpacked package.json is not valid JSON.'); }
  const validation = validateVundekaPackageManifest(manifest);
  if (!validation.valid) {
    throw new RegistryPackageSourceError('invalid_package_manifest', 'Unpacked Vundeka package manifest is invalid: ' + validation.errors.join('; '));
  }
  if (manifest.name !== coordinates.name || manifest.version !== coordinates.version) {
    throw new RegistryPackageSourceError('package_coordinate_mismatch', 'Unpacked package name and version do not match registry metadata.');
  }
  if (manifest.vundeka.type !== metadata.type || manifest.vundeka.format !== metadata.format ||
      !canonicalObjectEqual(manifest.vundeka.exports, metadata.exports)) {
    throw new RegistryPackageSourceError('package_export_mismatch', 'Unpacked package exports do not match immutable registry metadata.');
  }
  for (const target of Object.values(manifest.vundeka.exports)) {
    const path = normalizeFilePath(target.slice(2));
    if (!files.has(path)) {
      throw new RegistryPackageSourceError('missing_export_target', 'Package export target ' + target + ' is missing from the verified snapshot.');
    }
  }
  const sourceModules = [...files.keys()].filter(path => /\.(?:vdk|paxi)$/i.test(path));
  if (!sourceModules.length) throw new RegistryPackageSourceError('empty_package', 'Verified package contains no Vundeka source modules.');
  return manifest;
}

function verifyMetadata(metadata, coordinates, options) {
  if (metadata.name !== coordinates.name || metadata.version !== coordinates.version ||
      metadata.format !== 1 || metadata.type !== 'source') {
    throw new RegistryPackageSourceError('package_coordinate_mismatch', 'Registry version metadata does not match the requested package coordinate: ' + JSON.stringify({
      received: { name: metadata?.name, version: metadata?.version, format: metadata?.format, type: metadata?.type },
      expected: { name: coordinates.name, version: coordinates.version }
    }));
  }
  if (metadata.status !== 'available') {
    throw new RegistryPackageSourceError('package_unavailable', 'Registry package version is not available for installation.');
  }
  const artifact = metadata.artifact;
  if (!isRecord(artifact) || artifact.mediaType !== ARTIFACT_TYPE ||
      !Number.isSafeInteger(artifact.size) || artifact.size < 1 || artifact.size > options.maxArtifactBytes ||
      typeof artifact.sha256 !== 'string' || !DIGEST.test(artifact.sha256) ||
      typeof artifact.integrity !== 'string') {
    throw new RegistryPackageSourceError('invalid_artifact_metadata', 'Registry artifact metadata is invalid or outside the configured limit.');
  }
  const provenance = metadata.provenance;
  if (!isRecord(provenance) || typeof provenance.keyId !== 'string' ||
      typeof provenance.builderId !== 'string' || !isRecord(provenance.envelope)) {
    throw new RegistryPackageSourceError('missing_provenance', 'Registry package metadata is missing signed provenance.');
  }
  const verified = verifyProvenance(provenance.envelope, {
    trustedKeys: options.trustedKeys,
    expectedSubject: { name: coordinates.name, version: coordinates.version, sha256: artifact.sha256 },
    now: options.now(),
    maxAgeMs: options.maxAgeMs,
    allowedClockSkewMs: options.allowedClockSkewMs
  });
  if (!verified.valid || verified.keyId !== provenance.keyId || verified.builderId !== provenance.builderId) {
    throw new RegistryPackageSourceError('provenance_rejected', 'Registry package provenance was rejected: ' + verified.reason + '.');
  }
  return { artifact, verified, provenance };
}

export function createRegistryPackageSourceClient(options = {}) {
  if (!isRecord(options)) throw new TypeError('Registry package source client options must be an object.');
  const baseUrl = new URL(options.registryUrl);
  if (baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
    throw new TypeError('registryUrl must not contain credentials, a query or a fragment.');
  }
  const localHttp = baseUrl.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(baseUrl.hostname);
  if (baseUrl.protocol !== 'https:' && !(localHttp && options.allowInsecureLocalhost === true)) {
    throw new TypeError('Registry package downloads require HTTPS (HTTP is allowed only for explicitly enabled localhost tests).');
  }
  if (typeof options.fetchImpl !== 'function' && typeof globalThis.fetch !== 'function') {
    throw new TypeError('A Fetch API implementation is required.');
  }
  if (typeof options.unpackArchive !== 'function') {
    throw new TypeError('unpackArchive must be an isolated archive-inspection adapter; host-side tar extraction is not supported.');
  }
  if (!options.trustedKeys) throw new TypeError('An independently provisioned trustedKeys map is required.');
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const policy = {
    trustedKeys: options.trustedKeys,
    maxArtifactBytes: options.maxArtifactBytes ?? MAX_ARTIFACT_BYTES,
    maxMetadataBytes: options.maxMetadataBytes ?? MAX_METADATA_BYTES,
    maxFiles: options.maxFiles ?? 2048,
    maxFileBytes: options.maxFileBytes ?? 1_048_576,
    maxTotalBytes: options.maxTotalBytes ?? 10_485_760,
    maxAgeMs: options.maxAgeMs ?? null,
    allowedClockSkewMs: options.allowedClockSkewMs ?? 300_000,
    now: options.now ?? (() => Date.now())
  };
  if (!Number.isSafeInteger(policy.maxArtifactBytes) || policy.maxArtifactBytes < 1 || policy.maxArtifactBytes > MAX_ARTIFACT_BYTES ||
      !Number.isSafeInteger(policy.maxMetadataBytes) || policy.maxMetadataBytes < 1024 || policy.maxMetadataBytes > MAX_METADATA_BYTES ||
      !Number.isSafeInteger(policy.maxFiles) || policy.maxFiles < 1 || policy.maxFiles > 20_000 ||
      !Number.isSafeInteger(policy.maxFileBytes) || policy.maxFileBytes < 1 || policy.maxFileBytes > 16_777_216 ||
      !Number.isSafeInteger(policy.maxTotalBytes) || policy.maxTotalBytes < policy.maxFileBytes || policy.maxTotalBytes > 134_217_728 ||
      (policy.maxAgeMs !== null && (!Number.isFinite(policy.maxAgeMs) || policy.maxAgeMs < 0)) ||
      !Number.isFinite(policy.allowedClockSkewMs) || policy.allowedClockSkewMs < 0 ||
      typeof policy.now !== 'function') {
    throw new RangeError('Registry package source resource or provenance policy is invalid.');
  }

  async function request(path, signal) {
    let response;
    try {
      response = await fetchImpl(new URL(path, baseUrl), {
        method: 'GET',
        redirect: 'error',
        cache: 'no-store',
        headers: { accept: 'application/json, application/vnd.vundeka.source-package+tar' },
        ...(signal ? { signal } : {})
      });
    } catch (error) {
      if (signal?.aborted) throw new RegistryPackageSourceError('request_aborted', 'Registry package request was aborted.');
      throw new RegistryPackageSourceError('registry_unavailable', 'Registry package request failed: ' + String(error?.message || error));
    }
    if (!response.ok) {
      throw new RegistryPackageSourceError('registry_http_error', 'Registry returned HTTP ' + response.status + ' for package source request.', response.status);
    }
    return response;
  }

  return Object.freeze({
    async loadPackage({ name, version, signal } = {}) {
      const coordinates = assertPackageName(name);
      coordinates.version = assertSemver(version, 'Package version');
      const metadataPath = 'v1/packages/' + encodeURIComponent(coordinates.namespace) + '/' +
        encodeURIComponent(coordinates.packageName) + '/versions/' + encodeURIComponent(version);
      const metadataResponse = await request(metadataPath, signal);
      const metadata = await readJsonResponse(metadataResponse, policy.maxMetadataBytes, 'Registry version metadata');
      const { artifact, verified } = verifyMetadata(metadata, coordinates, policy);

      const artifactPath = 'v1/artifacts/sha256/' + artifact.sha256;
      const artifactResponse = await request(artifactPath, signal);
      const contentType = (artifactResponse.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (contentType !== ARTIFACT_TYPE) {
        throw new RegistryPackageSourceError('invalid_artifact_media_type', 'Registry artifact response has an unexpected media type.');
      }
      const contentLength = artifactResponse.headers.get('content-length');
      if (contentLength !== null && Number(contentLength) !== artifact.size) {
        throw new RegistryPackageSourceError('artifact_size_mismatch', 'Registry artifact Content-Length does not match signed metadata.');
      }
      const etag = artifactResponse.headers.get('etag');
      if (etag !== null && etag !== '"' + artifact.sha256 + '"') {
        throw new RegistryPackageSourceError('artifact_etag_mismatch', 'Registry artifact ETag does not match the expected digest.');
      }
      const bytes = await readBoundedBody(artifactResponse, Math.min(policy.maxArtifactBytes, artifact.size), 'Registry package artifact');
      if (bytes.byteLength !== artifact.size) {
        throw new RegistryPackageSourceError('artifact_size_mismatch', 'Downloaded registry artifact size does not match signed metadata.');
      }
      const hash = createHash('sha256').update(bytes).digest();
      const hexDigest = hash.toString('hex');
      const sri = 'sha256-' + hash.toString('base64');
      if (hexDigest !== artifact.sha256 || sri !== artifact.integrity) {
        throw new RegistryPackageSourceError('artifact_integrity_mismatch', 'Downloaded package artifact failed its SHA-256 digest or SRI check.');
      }

      let unpacked;
      try {
        unpacked = await options.unpackArchive(new Uint8Array(bytes), Object.freeze({
          packageName: coordinates.name,
          version,
          artifactSha256: artifact.sha256,
          maxFiles: policy.maxFiles,
          maxFileBytes: policy.maxFileBytes,
          maxTotalBytes: policy.maxTotalBytes,
          expectedExports: Object.freeze({ ...metadata.exports })
        }), signal);
      } catch (error) {
        throw new RegistryPackageSourceError('archive_unpack_failed', 'Isolated package archive inspection failed: ' + String(error?.message || error));
      }
      let snapshot;
      let manifest;
      try {
        snapshot = await normalizeSnapshotFiles(unpacked, policy);
        manifest = validatePackageSnapshot(snapshot.files, metadata, coordinates);
      } catch (error) {
        if (error instanceof RegistryPackageSourceError) throw error;
        throw new RegistryPackageSourceError('invalid_snapshot', 'Isolated unpacker returned an invalid source snapshot: ' + String(error?.message || error));
      }
      const sourceIntegrity = computeSourceIntegrity(snapshot.files);
      return Object.freeze({
        name: coordinates.name,
        version,
        files: snapshot.files,
        dependencies: Object.freeze({ ...(manifest.dependencies || {}) }),
        exports: Object.freeze({ ...manifest.vundeka.exports }),
        artifact: Object.freeze({ sha256: artifact.sha256, integrity: artifact.integrity, size: artifact.size }),
        sourceIntegrity,
        provenance: Object.freeze({ keyId: verified.keyId, builderId: verified.builderId })
      });
    }
  });
}

export function createBrowserPackageInputs({ project, directDependencies, packages } = {}) {
  if (!isRecord(project) || typeof project.name !== 'string' || !project.name ||
      typeof project.version !== 'string' || !VERSION.test(project.version)) {
    throw new TypeError('project must contain a name and exact semantic version.');
  }
  if (!Array.isArray(directDependencies) || directDependencies.length < 1 ||
      directDependencies.some(name => typeof name !== 'string' || !PACKAGE_NAME.test(name)) ||
      new Set(directDependencies).size !== directDependencies.length) {
    throw new TypeError('directDependencies must be a non-empty array of unique scoped package names.');
  }
  const packageEntries = packages instanceof Map ? [...packages.entries()] :
    (Array.isArray(packages) ? packages.map(item => [item?.name, item]) : null);
  if (!packageEntries || packageEntries.length < 1) {
    throw new TypeError('packages must be a Map or array of verified registry package snapshots.');
  }
  const indexed = new Map();
  for (const [name, item] of packageEntries) {
    if (typeof name !== 'string' || !PACKAGE_NAME.test(name) || !isRecord(item) ||
        item.name !== name || typeof item.version !== 'string' || !VERSION.test(item.version) ||
        !DIGEST.test(item.artifact?.sha256 || '') || !/^sha256-[a-f0-9]{64}$/.test(item.sourceIntegrity || '') ||
        !(item.files instanceof Map)) {
      throw new TypeError('Each package input must be a verified registry source snapshot.');
    }
    if (indexed.has(name)) throw new TypeError('Duplicate package snapshot ' + name + '.');
    indexed.set(name, item);
  }
  const packageNames = [...indexed.keys()].sort((a, b) => a.localeCompare(b));
  const lockPackages = Object.create(null);
  const packageSources = Object.create(null);
  const packagePolicy = Object.create(null);
  for (const name of packageNames) {
    const item = indexed.get(name);
    const dependencies = sortedObject(item.dependencies || {});
    for (const [dependencyName, source] of Object.entries(dependencies)) {
      if (!PACKAGE_NAME.test(dependencyName) || typeof source !== 'string' ||
          (!source.startsWith('file:') && !/^registry:sha256-[a-f0-9]{64}$/.test(source))) {
        throw new TypeError('Package ' + name + ' contains an invalid or unsupported dependency source.');
      }
      if (!indexed.has(dependencyName)) {
        throw new Error('Verified package graph is missing transitive dependency ' + dependencyName + ' required by ' + name + '.');
      }
    }
    const reference = registryReference(item.artifact.sha256);
    lockPackages[name] = {
      version: item.version,
      resolved: reference,
      integrity: item.sourceIntegrity,
      dependencies
    };
    packageSources[name] = Object.fromEntries(item.files);
    packagePolicy[name] = { version: item.version, integrity: item.sourceIntegrity };
  }
  for (const name of directDependencies) {
    if (!indexed.has(name)) throw new Error('Verified package graph is missing direct dependency ' + name + '.');
  }
  const reachable = new Set();
  const pending = [...directDependencies];
  while (pending.length) {
    const name = pending.pop();
    if (reachable.has(name)) continue;
    const item = indexed.get(name);
    if (!item) throw new Error('Verified package graph is missing dependency ' + name + '.');
    reachable.add(name);
    pending.push(...Object.keys(item.dependencies || {}));
  }
  const unreachable = packageNames.filter(name => !reachable.has(name));
  if (unreachable.length) throw new Error('Verified package graph contains unreferenced package snapshots: ' + unreachable.join(', ') + '.');
  const rootDependencies = Object.create(null);
  for (const name of directDependencies) rootDependencies[name] = registryReference(indexed.get(name).artifact.sha256);
  return Object.freeze({
    dependencyLock: Object.freeze({
      lockfileVersion: 1,
      project: Object.freeze({ name: project.name, version: project.version }),
      dependencies: Object.freeze(sortedObject(rootDependencies)),
      packages: Object.freeze(lockPackages)
    }),
    packagePolicy: Object.freeze(packagePolicy),
    packageSources: Object.freeze(packageSources)
  });
}
