/**
 * Vundeka source package manager (local-source alpha).
 *
 * The first release intentionally accepts only `file:` directory dependencies.
 * It never evaluates package code, downloads packages, runs lifecycle scripts,
 * or extracts an untrusted archive. Installed packages are integrity-locked.
 */
import {
  lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, writeFile
} from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { validateManifest } from '../core/src/manifest.js';

export const LOCKFILE_VERSION = 1;
export const MANIFEST_FILE = 'vundeka.json';
export const LOCKFILE_NAME = 'vundeka.lock.json';
export const MODULES_DIR = 'vundeka_modules';
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]{0,38}\/)?[a-z0-9][a-z0-9._-]{0,63}$/;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/;
const SKIP_DIRECTORIES = new Set(['.git', 'node_modules', MODULES_DIR, '.vundeka']);

function inside(root, target) {
  const rel = relative(root, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function sortedObject(value) {
  return Object.fromEntries(Object.entries(value || {}).sort(([left], [right]) => left.localeCompare(right)));
}

function validatePackageName(name) {
  if (typeof name !== 'string' || !PACKAGE_NAME.test(name)) {
    throw new Error(`Invalid Vundeka package name ${JSON.stringify(name)}. Use a lowercase name such as @studio/ui-kit.`);
  }
  return name;
}

function validSemver(version) {
  if (typeof version !== 'string') return false;
  const match = VERSION.exec(version);
  if (!match) return false;
  const prerelease = match[4];
  const build = match[5];
  for (const identifier of prerelease ? prerelease.split('.') : []) {
    if (!identifier || !/^[0-9A-Za-z-]+$/.test(identifier)) return false;
    if (/^0\d+$/.test(identifier)) return false;
  }
  for (const identifier of build ? build.split('.') : []) {
    if (!identifier || !/^[0-9A-Za-z-]+$/.test(identifier)) return false;
  }
  return true;
}


export function validateDependencyMap(dependencies, label = 'dependencies') {
  if (dependencies == null) return {};
  if (typeof dependencies !== 'object' || Array.isArray(dependencies)) {
    throw new Error(`${label} must be an object mapping package names to local file: directory sources.`);
  }
  const result = {};
  for (const [name, source] of Object.entries(dependencies)) {
    validatePackageName(name);
    if (typeof source !== 'string' || !source.startsWith('file:')) {
      throw new Error(`${label}.${name} must use a local file: directory source in this release; registry dependencies are not enabled yet.`);
    }
    const path = source.slice(5);
    if (!path || isAbsolute(path) || path.includes('\\') || /[?#\0]/.test(path) || path.split('/').some(part => part === '')) {
      throw new Error(`${label}.${name} has an invalid file: path. Use a project-relative directory such as file:../packages/ui-kit.`);
    }
    result[name] = source;
  }
  return sortedObject(result);
}

export function validateVundekaPackageManifest(value) {
  const errors = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { valid: false, errors: ['package.json must contain an object'] };
  if (!PACKAGE_NAME.test(value.name || '')) errors.push('package name must be a valid lowercase package name (scoped or unscoped)');
  if (!validSemver(value.version)) errors.push('package version must use major.minor.patch semantic versioning');
  const config = value.vundeka;
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    errors.push('vundeka must be an object with type "source" and an exports map');
  } else {
    if (config.format !== 1) errors.push('vundeka.format must be 1');
    if (config.type !== 'source') errors.push('vundeka.type must be "source"');
    if (!config.exports || typeof config.exports !== 'object' || Array.isArray(config.exports) || !Object.keys(config.exports).length) {
      errors.push('vundeka.exports must contain at least one source export');
    } else {
      for (const [key, target] of Object.entries(config.exports)) {
        const keySegments = key === '.' ? [] : key.startsWith('./') ? key.slice(2).split('/') : [key];
        if (!(key === '.' || /^\.\/[a-z0-9][a-z0-9._/-]*$/.test(key)) || keySegments.some(part => !part || part === '.' || part === '..')) {
          errors.push(`invalid Vundeka export key ${JSON.stringify(key)}`);
        }
        const targetSegments = typeof target === 'string' && target.startsWith('./') ? target.slice(2).split('/') : [];
        if (typeof target !== 'string' || !target.startsWith('./') || target.includes('\\') || /[?#\0]/.test(target) || targetSegments.some(part => !part || part === '.' || part === '..') || !/\.(?:vdk|paxi)$/i.test(target)) {
          errors.push(`vundeka.exports[${JSON.stringify(key)}] must point to a package-relative .vdk or .paxi file without traversal`);
        }
      }
      if (!Object.hasOwn(config.exports, '.')) errors.push('vundeka.exports must define the package root export "."');
    }
  }
  try { validateDependencyMap(value.dependencies, 'package dependencies'); }
  catch (error) { errors.push(error.message); }
  return { valid: errors.length === 0, errors };
}

async function assertNoSymlinkPath(root, target) {
  const rel = relative(root, target);
  if (!inside(root, target)) throw new Error(`Package path escapes the project root: ${target}`);
  let current = root;
  for (const part of rel.split(sep).filter(Boolean)) {
    current = join(current, part);
    const info = await lstat(current);
    if (info.isSymbolicLink()) throw new Error(`Symbolic links are not allowed in local package paths: ${current}`);
  }
}

/** Reject symlinked ancestors while allowing not-yet-created leaf directories. */
async function assertNoSymlinkAncestors(root, target) {
  if (!inside(root, target)) throw new Error(`Package path escapes the project root: ${target}`);
  let current = root;
  const parts = relative(root, target).split(sep).filter(Boolean);
  for (const part of parts) {
    current = join(current, part);
    let info;
    try { info = await lstat(current); }
    catch (error) { if (error.code === 'ENOENT') break; throw error; }
    if (info.isSymbolicLink()) throw new Error(`Symbolic links are not allowed in local package paths: ${current}`);
    if (!info.isDirectory() && current !== target) throw new Error(`Package path ancestor is not a directory: ${current}`);
  }
}

async function packageFiles(directory) {
  const root = await realpath(directory);
  const files = [];
  async function walk(folder, prefix = '') {
    const entries = await readdir(folder, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory() && SKIP_DIRECTORIES.has(entry.name)) continue;
      if (entry.name === '.env' || (entry.name.startsWith('.env.') && entry.name !== '.env.example')) {
        throw new Error(`Refusing to package environment file ${rel}; remove secrets from package source.`);
      }
      const absolute = join(folder, entry.name);
      const info = await lstat(absolute);
      if (info.isSymbolicLink()) throw new Error(`Symbolic links are not allowed in Vundeka packages: ${rel}`);
      if (info.isDirectory()) await walk(absolute, rel);
      else if (info.isFile()) files.push({ path: rel, absolute, size: info.size });
      else throw new Error(`Unsupported package filesystem entry: ${rel}`);
    }
  }
  await walk(root);
  return { root, files };
}

/** SHA-256 over sorted relative paths and file bytes; stable across platforms. */
export async function computePackageIntegrity(directory) {
  const { files } = await packageFiles(directory);
  const hash = createHash('sha256');
  for (const file of files) {
    const bytes = await readFile(file.absolute);
    hash.update(file.path.replaceAll('\\', '/')).update('\0');
    hash.update(String(bytes.length)).update('\0');
    hash.update(bytes);
    hash.update('\0');
  }
  return `sha256-${hash.digest('hex')}`;
}

async function copyPackageContents(sourceDirectory, targetDirectory) {
  const { files } = await packageFiles(sourceDirectory);
  await mkdir(targetDirectory, { recursive: true });
  for (const file of files) {
    const target = join(targetDirectory, ...file.path.split('/'));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, await readFile(file.absolute));
  }
}

async function readPackage(sourceDirectory) {
  let value;
  try { value = JSON.parse(await readFile(join(sourceDirectory, 'package.json'), 'utf8')); }
  catch (error) {
    if (error instanceof SyntaxError) throw new Error(`Invalid package.json in ${sourceDirectory}: ${error.message}`);
    if (error.code === 'ENOENT') throw new Error(`Local package is missing package.json: ${sourceDirectory}`);
    throw error;
  }
  const validation = validateVundekaPackageManifest(value);
  if (!validation.valid) throw new Error(`Invalid Vundeka package at ${sourceDirectory}: ${validation.errors.join('; ')}`);
  const packageRoot = await realpath(sourceDirectory);
  for (const [exportKey, target] of Object.entries(value.vundeka.exports)) {
    const targetPath = resolve(packageRoot, target);
    if (!inside(packageRoot, targetPath)) throw new Error(`Package export ${exportKey} escapes the package root.`);
    await assertNoSymlinkPath(packageRoot, targetPath);
    const actual = await realpath(targetPath);
    if (!inside(packageRoot, actual) || !(await stat(actual)).isFile()) throw new Error(`Package export ${exportKey} must point to an existing regular source file.`);
    if (!['.vdk', '.paxi'].includes(actual.slice(actual.lastIndexOf('.')).toLowerCase())) throw new Error(`Package export ${exportKey} must point to .vdk or .paxi source.`);
  }
  const dependencies = validateDependencyMap(value.dependencies, `${value.name} dependencies`);
  return { manifest: value, dependencies };
}

async function resolveFileSource(rootDir, fromDirectory, specifier) {
  if (typeof specifier !== 'string' || !specifier.startsWith('file:')) throw new Error(`Only local file: package sources are supported: ${specifier}`);
  const relativePath = specifier.slice(5);
  if (!relativePath || isAbsolute(relativePath) || relativePath.includes('\\') || /[?#\0]/.test(relativePath) || relativePath.split('/').some(part => part === '')) {
    throw new Error(`Invalid local package source ${JSON.stringify(specifier)}.`);
  }
  const candidate = resolve(fromDirectory, relativePath);
  const root = await realpath(rootDir);
  if (!inside(root, candidate)) throw new Error(`Local package source must remain inside the project root: ${specifier}`);
  await assertNoSymlinkPath(root, candidate);
  const source = await realpath(candidate);
  if (!inside(root, source)) throw new Error(`Local package source must remain inside the project root: ${specifier}`);
  if (!(await stat(source)).isDirectory()) throw new Error(`Local package source must be a directory: ${specifier}`);
  return source;
}

function installPath(root, packageName, baseDirectory = MODULES_DIR) {
  const segments = packageName.split('/');
  return resolve(root, baseDirectory, ...segments);
}

function sourceFromRoot(rootDir, sourceDirectory) {
  const rel = relative(rootDir, sourceDirectory).split(sep).join('/');
  return `file:${rel || '.'}`;
}

async function readProject(rootDir) {
  const root = await realpath(rootDir);
  let manifest;
  try { manifest = JSON.parse(await readFile(join(root, MANIFEST_FILE), 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') throw new Error(`No ${MANIFEST_FILE} found in ${root}. Run vundeka create or add a Vundeka project manifest first.`);
    if (error instanceof SyntaxError) throw new Error(`${MANIFEST_FILE} is not valid JSON: ${error.message}`);
    throw error;
  }
  const validation = validateManifest(manifest);
  if (!validation.valid || validation.format !== 'vundeka') throw new Error(`Invalid ${MANIFEST_FILE}: ${validation.errors.join('; ') || 'expected a Vundeka project manifest'}`);
  const dependencies = validateDependencyMap(manifest.dependencies, 'dependencies');
  return { root, manifest: { ...manifest, dependencies } };
}

async function atomicWrite(path, content) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temporary, content, { flag: 'wx' });
  await rename(temporary, path);
}

/** Install the dependency graph from local directory sources and write a deterministic lockfile. */
export async function installPackages(projectDirectory = process.cwd()) {
  const { root, manifest } = await readProject(projectDirectory);
  const records = new Map();
  const safeCacheRoot = join(root, '.vundeka');
  await assertNoSymlinkAncestors(root, safeCacheRoot);
  await mkdir(safeCacheRoot, { recursive: true });
  const cacheRoot = join(safeCacheRoot, 'cache');
  await assertNoSymlinkAncestors(root, cacheRoot);
  await mkdir(cacheRoot, { recursive: true });
  await assertNoSymlinkPath(root, cacheRoot);
  const stageRoot = await mkdtemp(join(root, '.vundeka-stage-'));
  const stageModules = join(stageRoot, MODULES_DIR);
  await mkdir(stageModules, { recursive: true });
  const lockTemp = join(stageRoot, LOCKFILE_NAME);
  const cacheTouched = [];

  async function resolveDependency(packageName, sourceSpec, fromDirectory, chain) {
    validatePackageName(packageName);
    const sourceDirectory = await resolveFileSource(root, fromDirectory, sourceSpec);
    const { manifest: packageManifest, dependencies } = await readPackage(sourceDirectory);
    if (packageManifest.name !== packageName) {
      throw new Error(`Dependency name mismatch: ${sourceSpec} declares ${packageManifest.name}, but the dependency is ${packageName}.`);
    }
    const integrity = await computePackageIntegrity(sourceDirectory);
    const previous = records.get(packageName);
    if (previous) {
      if (previous.version !== packageManifest.version || previous.integrity !== integrity) {
        throw new Error(`Conflicting versions or contents for ${packageName}: ${previous.version} (${previous.integrity}) and ${packageManifest.version} (${integrity}). Version conflicts are not supported by the flat alpha installer.`);
      }
      return;
    }

    const source = sourceFromRoot(root, sourceDirectory);
    records.set(packageName, {
      version: packageManifest.version,
      resolved: source,
      integrity,
      dependencies
    });

    // A content-addressed local cache avoids repeatedly copying unchanged packages.
    const cacheDirectory = join(cacheRoot, integrity.slice('sha256-'.length));
    await assertNoSymlinkAncestors(root, cacheDirectory);
    let cacheValid = false;
    try {
      await assertNoSymlinkPath(root, cacheDirectory);
      cacheValid = (await computePackageIntegrity(cacheDirectory)) === integrity;
    }
    catch { cacheValid = false; }
    if (!cacheValid) {
      await rm(cacheDirectory, { recursive: true, force: true });
      await copyPackageContents(sourceDirectory, cacheDirectory);
      cacheTouched.push(cacheDirectory);
    }
    const target = installPath(stageModules, packageName, '.');
    await copyPackageContents(cacheDirectory, target);

    const nextChain = [...chain, packageName];
    for (const [dependencyName, dependencySource] of Object.entries(dependencies)) {
      if (nextChain.includes(dependencyName)) {
        // Cyclic dependency declarations are retained; the compiler gives the source-cycle diagnostic.
        const existing = records.get(dependencyName);
        if (existing) continue;
      }
      await resolveDependency(dependencyName, dependencySource, sourceDirectory, nextChain);
    }
  }

  try {
    for (const [name, source] of Object.entries(manifest.dependencies)) {
      await resolveDependency(name, source, root, []);
    }
    const packages = Object.fromEntries([...records.entries()].sort(([a], [b]) => a.localeCompare(b)));
    const lock = {
      lockfileVersion: LOCKFILE_VERSION,
      project: { name: manifest.name, version: manifest.version },
      dependencies: sortedObject(manifest.dependencies),
      packages
    };
    await writeFile(lockTemp, `${JSON.stringify(lock, null, 2)}
`);

    const modulesDirectory = join(root, MODULES_DIR);
    const lockPath = join(root, LOCKFILE_NAME);
    const backupModules = join(stageRoot, 'previous-modules');
    let hadModules = false;
    try {
      try { await rename(modulesDirectory, backupModules); hadModules = true; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      await rename(stageModules, modulesDirectory);
      await rename(lockTemp, lockPath);
    } catch (error) {
      await rm(modulesDirectory, { recursive: true, force: true });
      if (hadModules) await rename(backupModules, modulesDirectory);
      throw error;
    }
    if (hadModules) await rm(backupModules, { recursive: true, force: true });
    return { installed: records.size, packages: Object.keys(packages), lockfile: lockPath, cacheEntriesUpdated: cacheTouched.length };
  } finally {
    await rm(stageRoot, { recursive: true, force: true });
  }
}

/** Verify that installed package bytes and dependency declarations match the lockfile. */
export async function verifyPackages(projectDirectory = process.cwd()) {
  const { root, manifest } = await readProject(projectDirectory);
  let lock;
  try { lock = JSON.parse(await readFile(join(root, LOCKFILE_NAME), 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') throw new Error(`Missing ${LOCKFILE_NAME}. Run vundeka install first.`);
    if (error instanceof SyntaxError) throw new Error(`${LOCKFILE_NAME} is not valid JSON: ${error.message}`);
    throw error;
  }
  if (lock.lockfileVersion !== LOCKFILE_VERSION || !lock.packages || typeof lock.packages !== 'object' || Array.isArray(lock.packages)) {
    throw new Error(`Unsupported or invalid ${LOCKFILE_NAME}; expected lockfileVersion ${LOCKFILE_VERSION}.`);
  }
  if (lock.project?.name !== manifest.name || lock.project?.version !== manifest.version) {
    throw new Error(`${LOCKFILE_NAME} project identity does not match vundeka.json. Run vundeka install.`);
  }
  if (JSON.stringify(sortedObject(lock.dependencies)) !== JSON.stringify(sortedObject(manifest.dependencies))) {
    throw new Error(`${LOCKFILE_NAME} does not match vundeka.json dependencies. Run vundeka install.`);
  }
  const reachable = new Set();
  function visitDependencies(dependencies, owner) {
    for (const name of Object.keys(dependencies || {})) {
      if (reachable.has(name)) continue;
      const record = lock.packages[name];
      if (!record) throw new Error(`${LOCKFILE_NAME} is missing transitive dependency ${name} required by ${owner}. Run vundeka install.`);
      reachable.add(name);
      visitDependencies(record.dependencies, name);
    }
  }
  visitDependencies(manifest.dependencies, 'the project');
  const unreachable = Object.keys(lock.packages).filter(name => !reachable.has(name));
  if (unreachable.length) throw new Error(`${LOCKFILE_NAME} contains packages that are not reachable from project dependencies: ${unreachable.sort().join(', ')}. Run vundeka install.`);

  const verified = [];
  for (const [name, record] of Object.entries(lock.packages).sort(([a], [b]) => a.localeCompare(b))) {
    validatePackageName(name);
    if (!record || typeof record !== 'object' || !/^sha256-[a-f0-9]{64}$/.test(record.integrity || '')) throw new Error(`Invalid lock record for ${name}.`);
    validateDependencyMap(record.dependencies, `${name} locked dependencies`);
    if (typeof record.resolved !== 'string' || !record.resolved.startsWith('file:')) throw new Error(`Invalid resolved source for ${name} in ${LOCKFILE_NAME}.`);
    const sourceDirectory = await resolveFileSource(root, root, record.resolved);
    const sourcePackage = await readPackage(sourceDirectory);
    if (sourcePackage.manifest.name !== name || sourcePackage.manifest.version !== record.version) throw new Error(`Locked source package metadata mismatch for ${name}; run vundeka install.`);
    const directory = installPath(root, name);
    await assertNoSymlinkPath(root, directory);
    let actual;
    try { actual = await realpath(directory); }
    catch (error) { if (error.code === 'ENOENT') throw new Error(`Installed package ${name} is missing. Run vundeka install.`); throw error; }
    const modulesRoot = await realpath(join(root, MODULES_DIR));
    if (!inside(modulesRoot, actual)) throw new Error(`Installed package ${name} resolves outside ${MODULES_DIR}.`);
    const integrity = await computePackageIntegrity(actual);
    if (integrity !== record.integrity) throw new Error(`Integrity mismatch for ${name}. The installed package has changed; run vundeka install to restore the locked copy.`);
    const { manifest: packageManifest, dependencies } = await readPackage(actual);
    if (packageManifest.name !== name || packageManifest.version !== record.version) {
      throw new Error(`Locked package metadata mismatch for ${name}.`);
    }
    if (JSON.stringify(sortedObject(dependencies)) !== JSON.stringify(sortedObject(record.dependencies))) {
      throw new Error(`Dependency declaration mismatch for ${name}.`);
    }
    verified.push(name);
  }
  return { verified: verified.length, packages: verified, lockfile: join(root, LOCKFILE_NAME) };
}

export async function listPackages(projectDirectory = process.cwd()) {
  const { root, manifest } = await readProject(projectDirectory);
  let lock;
  try { lock = JSON.parse(await readFile(join(root, LOCKFILE_NAME), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') throw new Error(`Missing ${LOCKFILE_NAME}. Run vundeka install first.`); throw error; }
  return Object.entries(lock.packages || {}).sort(([a], [b]) => a.localeCompare(b)).map(([name, record]) => ({
    name,
    version: record.version,
    direct: Object.hasOwn(manifest.dependencies, name),
    integrity: record.integrity
  }));
}

export async function addLocalPackage(projectDirectory, packagePath) {
  const { root, manifest } = await readProject(projectDirectory);
  if (typeof packagePath !== 'string' || !packagePath.trim() || packagePath.startsWith('file:') || isAbsolute(packagePath) || packagePath.includes('\\') || /[?#\0]/.test(packagePath)) {
    throw new Error('vundeka add expects a project-relative local package directory, for example: vundeka add ./packages/ui-kit');
  }
  const candidate = resolve(root, packagePath);
  if (!inside(root, candidate)) throw new Error('Local packages must be inside the current project directory.');
  await assertNoSymlinkPath(root, candidate);
  const source = await realpath(candidate);
  if (!inside(root, source)) throw new Error('Local packages must be inside the current project directory.');
  if (!(await stat(source)).isDirectory()) throw new Error('The package source must be a directory.');
  const { manifest: packageManifest } = await readPackage(source);
  const dependencies = { ...manifest.dependencies, [packageManifest.name]: sourceFromRoot(root, source) };
  const oldManifest = await readFile(join(root, MANIFEST_FILE), 'utf8');
  await atomicWrite(join(root, MANIFEST_FILE), `${JSON.stringify({ ...manifest, dependencies: sortedObject(dependencies) }, null, 2)}
`);
  try { return await installPackages(root); }
  catch (error) { await atomicWrite(join(root, MANIFEST_FILE), oldManifest); throw error; }
}

export async function removePackage(projectDirectory, packageName) {
  const { root, manifest } = await readProject(projectDirectory);
  validatePackageName(packageName);
  if (!Object.hasOwn(manifest.dependencies, packageName)) throw new Error(`${packageName} is not a direct dependency of this project.`);
  const dependencies = { ...manifest.dependencies };
  delete dependencies[packageName];
  const oldManifest = await readFile(join(root, MANIFEST_FILE), 'utf8');
  await atomicWrite(join(root, MANIFEST_FILE), `${JSON.stringify({ ...manifest, dependencies: sortedObject(dependencies) }, null, 2)}
`);
  try { return await installPackages(root); }
  catch (error) { await atomicWrite(join(root, MANIFEST_FILE), oldManifest); throw error; }
}

export async function createVundekaPackage(projectDirectory, packageName, packagePath = null) {
  const { root } = await readProject(projectDirectory);
  validatePackageName(packageName);
  const folderName = packageName.split('/').at(-1);
  const relativePath = packagePath || `vundeka-packages/${packageName}`;
  if (isAbsolute(relativePath) || relativePath.includes('\\') || /[?#\0]/.test(relativePath) || relativePath.split('/').includes('..')) {
    throw new Error('Package output path must stay inside the project and cannot contain parent-directory segments.');
  }
  const target = resolve(root, relativePath);
  if (!inside(root, target)) throw new Error('Package output path escapes the project root.');
  await assertNoSymlinkAncestors(root, target);
  await mkdir(dirname(target), { recursive: true });
  await mkdir(target, { recursive: false });
  const words = folderName.split(/[-_.]+/).filter(Boolean);
  const componentName = words.map(part => part[0].toUpperCase() + part.slice(1)).join('') || 'ExampleCard';
  const packageManifest = {
    name: packageName,
    version: '0.1.0',
    description: `Reusable Vundeka source package ${packageName}.`,
    vundeka: { format: 1, type: 'source', exports: { '.': './src/index.vdk' } }
  };
  await mkdir(join(target, 'src'), { recursive: true });
  await writeFile(join(target, 'package.json'), `${JSON.stringify(packageManifest, null, 2)}
`);
  await writeFile(join(target, 'src', 'index.vdk'), `export component ${componentName}(title, description) {
  card {
    heading(title, level: 2)
    text(description)
  }
}
`);
  const installCommand = `vundeka add ./${relative(root, target).split(sep).join('/')}`;
  await writeFile(join(target, 'README.md'), [`# ${packageName}`, '', 'A reusable Vundeka source package.', '', `Install in a project with: ${installCommand}`, ''].join('\n'));
  return { name: packageName, path: relative(root, target).split(sep).join('/'), version: packageManifest.version };
}

export function parseVundekaPackageSpecifier(specifier) {
  if (typeof specifier !== 'string' || !specifier || specifier.startsWith('.') || specifier.startsWith('/') || specifier.endsWith('/') || specifier.includes('\\') || /[?#\0]/.test(specifier)) return null;
  let name;
  let subpath;
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/');
    if (parts.length < 2) return null;
    name = `${parts[0]}/${parts[1]}`;
    subpath = parts.slice(2).join('/');
  } else {
    const parts = specifier.split('/');
    name = parts[0];
    subpath = parts.slice(1).join('/');
  }
  if (!PACKAGE_NAME.test(name) || (subpath && subpath.split('/').some(part => !part || part === '.' || part === '..'))) return null;
  return { name, exportKey: subpath ? `./${subpath}` : '.' };
}

/** Resolve an installed package export, respecting both the lockfile and package export map. */
export async function resolveInstalledPackage(projectRoot, packageName, exportKey) {
  const root = await realpath(projectRoot);
  let lock;
  try { lock = JSON.parse(await readFile(join(root, LOCKFILE_NAME), 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') throw new Error(`Package ${packageName} is not available: ${LOCKFILE_NAME} is missing. Run vundeka install.`);
    throw error;
  }
  const record = lock.packages?.[packageName];
  if (!record) throw new Error(`Package ${packageName} is not installed or locked. Add it with vundeka add and run vundeka install.`);
  if (!/^sha256-[a-f0-9]{64}$/.test(record.integrity || '')) throw new Error(`Invalid SHA-256 integrity record for ${packageName}.`);
  const lockedDependencies = validateDependencyMap(record.dependencies, `${packageName} locked dependencies`);
  const modulesPath = join(root, MODULES_DIR);
  await assertNoSymlinkPath(root, modulesPath);
  const modulesRoot = await realpath(modulesPath);
  const installedPath = installPath(root, packageName);
  await assertNoSymlinkPath(root, installedPath);
  const packageDirectory = await realpath(installedPath);
  if (!inside(modulesRoot, packageDirectory)) throw new Error(`Installed package ${packageName} resolves outside ${MODULES_DIR}.`);
  const integrity = await computePackageIntegrity(packageDirectory);
  if (integrity !== record.integrity) throw new Error(`Integrity check failed for ${packageName}; run vundeka install to restore the lockfile version.`);
  const { manifest, dependencies } = await readPackage(packageDirectory);
  if (manifest.name !== packageName || manifest.version !== record.version) throw new Error(`Installed package metadata does not match ${LOCKFILE_NAME} for ${packageName}.`);
  if (JSON.stringify(sortedObject(dependencies)) !== JSON.stringify(sortedObject(lockedDependencies))) throw new Error(`Locked dependencies do not match package.json for ${packageName}.`);
  const target = manifest.vundeka.exports[exportKey];
  if (!target) throw new Error(`Package ${packageName} does not export ${JSON.stringify(exportKey)}.`);
  const targetPath = resolve(packageDirectory, target);
  if (!inside(packageDirectory, targetPath)) throw new Error(`Package export ${exportKey} escapes package ${packageName}.`);
  const actual = await realpath(targetPath);
  if (!inside(packageDirectory, actual) || !(await stat(actual)).isFile()) throw new Error(`Package export ${exportKey} is not a regular source file inside ${packageName}.`);
  const ext = actual.slice(actual.lastIndexOf('.')).toLowerCase();
  if (!['.vdk', '.paxi'].includes(ext)) throw new Error(`Package export ${exportKey} must resolve to .vdk or .paxi source.`);
  return { file: actual, packageDirectory, manifest, record };
}

export function packageStoragePath(projectRoot, packageName) {
  return installPath(projectRoot, packageName);
}
