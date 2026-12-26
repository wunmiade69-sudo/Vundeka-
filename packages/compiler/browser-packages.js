/**
 * Browser-side verifier for host-approved Vundeka source packages.
 *
 * The host supplies the project lockfile, a trusted exact-version/integrity
 * policy, and package file snapshots. This module never performs network or
 * registry access and never accepts JavaScript/TypeScript package entrypoints.
 */
const PACKAGE_ROOT = "__vundeka_packages__";
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]{0,38}\/)?[a-z0-9][a-z0-9._-]{0,63}$/;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/;
const INTEGRITY = /^sha256-[a-f0-9]{64}$/;

function isRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function entriesOf(value, label) {
  if (value instanceof Map) return [...value.entries()];
  if (isRecord(value)) return Object.entries(value);
  throw new TypeError(label + " must be a Map or a plain object.");
}

function sortedObject(value) {
  return Object.fromEntries(Object.entries(value || {}).sort(([a], [b]) => a.localeCompare(b)));
}

function sameObject(left, right) {
  return JSON.stringify(sortedObject(left)) === JSON.stringify(sortedObject(right));
}

function validSemver(version) {
  if (typeof version !== "string") return false;
  const match = VERSION.exec(version);
  if (!match) return false;
  for (const id of match[4] ? match[4].split(".") : []) {
    if (!id || !/^[0-9A-Za-z-]+$/.test(id) || /^0\d+$/.test(id)) return false;
  }
  for (const id of match[5] ? match[5].split(".") : []) {
    if (!id || !/^[0-9A-Za-z-]+$/.test(id)) return false;
  }
  return true;
}

function validateDependencyMap(value, label) {
  if (value == null) return {};
  if (!isRecord(value)) throw new TypeError(label + " must be an object.");
  const result = {};
  for (const [name, source] of Object.entries(value)) {
    if (!PACKAGE_NAME.test(name)) throw new TypeError(label + " contains invalid package name " + JSON.stringify(name) + ".");
    if (typeof source !== "string") {
      throw new TypeError(label + "." + name + " must use a supported file: or registry: source reference.");
    }
    if (source.startsWith("registry:")) {
      if (!/^registry:sha256-[a-f0-9]{64}$/.test(source)) {
        throw new TypeError(label + "." + name + " has an invalid registry digest reference.");
      }
    } else if (source.startsWith("file:")) {
      const relative = source.slice(5);
      if (!relative || relative.startsWith("/") || relative.includes(String.fromCharCode(92)) ||
          relative.includes(String.fromCharCode(0)) || relative.includes("?") || relative.includes("#") ||
          relative.split("/").some(part => !part)) {
        throw new TypeError(label + "." + name + " has an invalid file: source.");
      }
    } else {
      throw new TypeError(label + "." + name + " must use a supported file: or registry: source reference.");
    }
    result[name] = source;
  }
  return sortedObject(result);
}

function normalizePackageFilePath(path, packageName) {
  if (typeof path !== "string" || !path || path.startsWith("/") ||
      path.includes(String.fromCharCode(92)) || path.includes(String.fromCharCode(0)) ||
      path.includes("?") || path.includes("#")) {
    throw new TypeError("Package " + packageName + " contains an invalid relative file path.");
  }
  const parts = path.split("/");
  if (parts.some(part => !part || part === "." || part === "..")) {
    throw new TypeError("Package " + packageName + " file paths cannot contain empty, dot or parent segments.");
  }
  if (parts.some(part => [".git", "node_modules", "vundeka_modules", "__vundeka_packages__", ".vundeka"].includes(part))) {
    throw new TypeError("Package " + packageName + " contains a reserved file path.");
  }
  const fileName = parts.at(-1);
  if (fileName === ".env" || (fileName.startsWith(".env.") && fileName !== ".env.example")) {
    throw new TypeError("Package " + packageName + " must not contain environment files.");
  }
  return parts.join("/");
}

function normalizePackageFiles(input, packageName) {
  const files = new Map();
  for (const [rawPath, source] of entriesOf(input, "packageSources[" + packageName + "]")) {
    const path = normalizePackageFilePath(rawPath, packageName);
    if (files.has(path)) throw new TypeError("Package " + packageName + " contains duplicate normalized file path " + path + ".");
    if (typeof source !== "string") throw new TypeError("Package file " + path + " must contain UTF-8 text.");
    files.set(path, source);
  }
  if (!files.has("package.json")) throw new Error("Approved package " + packageName + " is missing package.json.");
  return files;
}

/** Match the package manager's sorted directory traversal over an in-memory file map. */
function orderedPackageFiles(files) {
  const root = new Map();
  for (const [path, source] of files) {
    const parts = path.split("/");
    let directory = root;
    for (let index = 0; index < parts.length; index += 1) {
      const name = parts[index];
      const final = index === parts.length - 1;
      const existing = directory.get(name);
      if (final) {
        if (existing) throw new Error("Package file/directory path collision at " + path + ".");
        directory.set(name, { kind: "file", path, source });
      } else {
        if (existing?.kind === "file") throw new Error("Package file/directory path collision at " + path + ".");
        if (!existing) directory.set(name, { kind: "directory", children: new Map() });
        directory = directory.get(name).children;
      }
    }
  }
  const ordered = [];
  function walk(directory) {
    for (const [name, entry] of [...directory.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      if (entry.kind === "file") ordered.push([entry.path, entry.source]);
      else walk(entry.children);
    }
  }
  walk(root);
  return ordered;
}

/** Match packages/manager.computePackageIntegrity byte-for-byte. */
async function computeBrowserPackageIntegrity(files) {
  const encoder = new TextEncoder();
  const ordered = orderedPackageFiles(files);
  const chunks = [];
  let totalLength = 0;
  for (const [path, source] of ordered) {
    const pathBytes = encoder.encode(path);
    const sourceBytes = encoder.encode(source);
    const lengthBytes = encoder.encode(String(sourceBytes.byteLength));
    const chunk = [pathBytes, new Uint8Array([0]), lengthBytes, new Uint8Array([0]), sourceBytes, new Uint8Array([0])];
    chunks.push(chunk);
    for (const item of chunk) totalLength += item.byteLength;
  }
  const payload = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    for (const item of chunk) {
      payload.set(item, offset);
      offset += item.byteLength;
    }
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof subtle.digest !== "function") {
    throw new Error("Browser package integrity verification requires Web Crypto SHA-256 in a secure browser context.");
  }
  const digest = new Uint8Array(await subtle.digest("SHA-256", payload));
  const hex = [...digest].map(value => value.toString(16).padStart(2, "0")).join("");
  return "sha256-" + hex;
}

function validatePackageManifest(name, files, lockRecord) {
  let manifest;
  try { manifest = JSON.parse(files.get("package.json")); }
  catch (error) { throw new Error("Approved package " + name + " has an invalid package.json: " + error.message); }
  if (!isRecord(manifest) || manifest.name !== name || !validSemver(manifest.version)) {
    throw new Error("Approved package " + name + " has an invalid name or semantic version in package.json.");
  }
  if (manifest.version !== lockRecord.version) {
    throw new Error("Package " + name + " package.json version does not match the project lockfile.");
  }
  const config = manifest.vundeka;
  if (!isRecord(config) || config.format !== 1 || config.type !== "source" || !isRecord(config.exports)) {
    throw new Error("Package " + name + " must declare vundeka.format 1, type source and a source exports map.");
  }
  if (!Object.hasOwn(config.exports, ".")) {
    throw new Error("Package " + name + " must define the root export \".\".");
  }
  const exports = {};
  for (const [key, target] of Object.entries(config.exports)) {
    if (!(key === "." || /^\.\/[a-z0-9][a-z0-9._/-]*$/.test(key)) ||
        (key !== "." && key.slice(2).split("/").some(part => !part || part === "." || part === ".."))) {
      throw new Error("Package " + name + " has an invalid export key " + JSON.stringify(key) + ".");
    }
    if (typeof target !== "string" || !target.startsWith("./") ||
        target.includes(String.fromCharCode(92)) || target.includes(String.fromCharCode(0)) ||
        target.includes("?") || target.includes("#") ||
        target.slice(2).split("/").some(part => !part || part === "." || part === "..") ||
        !/\.(?:vdk|paxi)$/i.test(target)) {
      throw new Error("Package " + name + " export " + JSON.stringify(key) + " must target a package-relative .vdk or .paxi file.");
    }
    const relativeTarget = target.slice(2);
    if (!files.has(relativeTarget)) {
      throw new Error("Package " + name + " export " + JSON.stringify(key) + " is missing " + relativeTarget + ".");
    }
    exports[key] = relativeTarget;
  }
  const dependencies = validateDependencyMap(manifest.dependencies, "package " + name + " dependencies");
  if (!sameObject(dependencies, validateDependencyMap(lockRecord.dependencies, "lockfile package " + name + " dependencies"))) {
    throw new Error("Package " + name + " dependency declarations do not match the project lockfile.");
  }
  return { manifest, exports, dependencies };
}

function parsePackageSpecifier(specifier) {
  if (typeof specifier !== "string" || !specifier || specifier.startsWith(".") ||
      specifier.startsWith("/") || specifier.endsWith("/") ||
      specifier.includes(String.fromCharCode(92)) || specifier.includes(String.fromCharCode(0)) ||
      specifier.includes("?") || specifier.includes("#")) return null;
  const parts = specifier.split("/");
  const packageName = parts[0].startsWith("@")
    ? (parts.length >= 2 ? parts.slice(0, 2).join("/") : "")
    : parts[0];
  const subpath = parts.slice(packageName.startsWith("@") ? 2 : 1);
  if (!PACKAGE_NAME.test(packageName) || subpath.some(part => !part || part === "." || part === "..")) return null;
  return { packageName, exportKey: subpath.length ? "./" + subpath.join("/") : "." };
}

function virtualRoot(packageName) {
  return PACKAGE_ROOT + "/" + packageName + "/";
}

export function packageForVirtualFile(file, packages) {
  for (const [name, record] of packages) {
    if (file.startsWith(record.virtualRoot)) return { name, record };
  }
  return null;
}

export function resolveApprovedPackageImport(specifier, importerFile, packages, rootDependencies) {
  const parsed = parsePackageSpecifier(specifier);
  if (!parsed) {
    throw new Error("Import " + JSON.stringify(specifier) + " is not a valid approved Vundeka source package specifier.");
  }
  const owner = packageForVirtualFile(importerFile, packages);
  const dependencies = owner ? owner.record.dependencies : rootDependencies;
  if (!Object.hasOwn(dependencies || {}, parsed.packageName)) {
    throw new Error("Package " + parsed.packageName + " is not declared as a dependency of " + (owner ? "package " + owner.name : "this project") + ".");
  }
  const record = packages.get(parsed.packageName);
  if (!record) throw new Error("Package " + parsed.packageName + " is not present in the host-approved package snapshot.");
  const target = record.exports[parsed.exportKey];
  if (!target) throw new Error("Package " + parsed.packageName + " does not export " + JSON.stringify(parsed.exportKey) + ".");
  return record.virtualRoot + target;
}

/**
 * Verify a Vundeka lockfile against an IDE-host-owned exact version/integrity
 * allowlist and in-memory source snapshots. Does not fetch or evaluate code.
 */
export async function prepareBrowserPackages(options = {}, remainingLimits = {}) {
  const lock = options.dependencyLock;
  const policy = options.packagePolicy;
  const sourceInput = options.packageSources;
  if (lock === undefined && policy === undefined && sourceInput === undefined) {
    return { files: new Map(), packages: new Map(), rootDependencies: {}, byteCount: 0, sourceCount: 0 };
  }
  if (!isRecord(lock) || lock.lockfileVersion !== 1 || !isRecord(lock.project) ||
      !isRecord(lock.packages) || !isRecord(lock.dependencies)) {
    throw new TypeError("dependencyLock must be a valid Vundeka v1 lockfile with project, dependencies and packages.");
  }
  if (!isRecord(policy)) throw new TypeError("packagePolicy must be a trusted host-owned package version/integrity allowlist.");
  const rootDependencies = validateDependencyMap(lock.dependencies, "dependencyLock.dependencies");
  const packageNames = Object.keys(lock.packages).sort((a, b) => a.localeCompare(b));
  const sourceNames = entriesOf(sourceInput ?? {}, "packageSources").map(([name]) => name).sort((a, b) => a.localeCompare(b));
  const maxSourceBytes = remainingLimits.maxSourceBytes ?? 16_777_216;
  const maxProjectSourceBytes = remainingLimits.maxProjectSourceBytes ?? 134_217_728;
  const maxProjectModules = remainingLimits.maxProjectModules ?? 4096;
  if (packageNames.length > maxProjectModules) {
    throw new RangeError("Project resource limit exceeded: maxProjectModules is " + maxProjectModules + "; package lock contains " + packageNames.length + " packages.");
  }
  if (sourceNames.length !== packageNames.length || sourceNames.some((name, index) => name !== packageNames[index])) {
    throw new Error("packageSources must contain exactly the packages recorded in dependencyLock.packages.");
  }

  const reachable = new Set();
  const pending = Object.keys(rootDependencies);
  while (pending.length) {
    const name = pending.pop();
    if (reachable.has(name)) continue;
    const record = lock.packages[name];
    if (!record) throw new Error("dependencyLock is missing package " + name + " referenced by the dependency graph.");
    reachable.add(name);
    const dependencies = validateDependencyMap(record.dependencies, "dependencyLock.packages." + name + ".dependencies");
    pending.push(...Object.keys(dependencies));
  }
  const unreachable = packageNames.filter(name => !reachable.has(name));
  if (unreachable.length) throw new Error("dependencyLock contains unreachable packages: " + unreachable.join(", ") + ".");

  const files = new Map();
  const packages = new Map();
  let packageFileCount = 0;
  const maxPackageFiles = Math.min(65_536, Math.max(16, maxProjectModules * 16));
  let byteCount = 0;
  let sourceCount = 0;
  const encoder = new TextEncoder();
  for (const name of packageNames) {
    if (!PACKAGE_NAME.test(name)) throw new TypeError("dependencyLock contains invalid package name " + JSON.stringify(name) + ".");
    const record = lock.packages[name];
    const resolved = record?.resolved;
    const resolvedValid = typeof resolved === "string" &&
      (/^registry:sha256-[a-f0-9]{64}$/.test(resolved) ||
       (resolved.startsWith("file:") && (() => {
         const path = resolved.slice(5);
         return Boolean(path) && !path.startsWith("/") &&
           !path.includes(String.fromCharCode(92)) && !path.includes(String.fromCharCode(0)) &&
           !path.includes("?") && !path.includes("#") && !path.split("/").some(part => !part);
       })()));
    if (!isRecord(record) || !validSemver(record.version) || !INTEGRITY.test(record.integrity || "") || !resolvedValid) {
      throw new Error("dependencyLock has an invalid version, integrity or source reference for " + name + ".");
    }
    const approval = policy[name];
    if (!isRecord(approval) || approval.version !== record.version || approval.integrity !== record.integrity) {
      throw new Error("Package " + name + " is not approved at the exact locked version and SHA-256 integrity.");
    }
    const packageSourceEntry = sourceInput instanceof Map ? sourceInput.get(name) : sourceInput[name];
    const packageFiles = normalizePackageFiles(packageSourceEntry, name);
    packageFileCount += packageFiles.size;
    if (packageFileCount > maxPackageFiles) throw new RangeError("Project resource limit exceeded: package snapshots contain more than " + maxPackageFiles + " files.");
    for (const [relativePath, source] of packageFiles) {
      const bytes = encoder.encode(source).byteLength;
      if (bytes > maxSourceBytes) {
        throw new RangeError("Project resource limit exceeded: maxSourceBytes is " + maxSourceBytes + "; package " + name + "/" + relativePath + " contains " + bytes + " bytes.");
      }
      byteCount += bytes;
      if (byteCount > maxProjectSourceBytes) {
        throw new RangeError("Project resource limit exceeded: maxProjectSourceBytes is " + maxProjectSourceBytes + "; approved package snapshots contain at least " + byteCount + " bytes.");
      }
      if (/\.(?:vdk|paxi)$/i.test(relativePath)) sourceCount += 1;
      if (sourceCount > maxProjectModules) {
        throw new RangeError("Project resource limit exceeded: maxProjectModules is " + maxProjectModules + "; approved packages contain " + sourceCount + " source modules.");
      }
    }
    const actualIntegrity = await computeBrowserPackageIntegrity(packageFiles);
    if (actualIntegrity !== record.integrity) {
      throw new Error("SHA-256 integrity mismatch for package " + name + ".");
    }
    const validated = validatePackageManifest(name, packageFiles, record);
    const root = virtualRoot(name);
    for (const [relativePath, source] of packageFiles) {
      const virtualPath = root + relativePath;
      if (files.has(virtualPath)) throw new Error("Duplicate verified package file path " + virtualPath + ".");
      files.set(virtualPath, source);
    }
    packages.set(name, {
      version: record.version,
      integrity: record.integrity,
      dependencies: validated.dependencies,
      exports: validated.exports,
      virtualRoot: root
    });
  }
  return { files, packages, rootDependencies, byteCount, sourceCount };
}
