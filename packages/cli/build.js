import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileProject } from '../compiler/node.js';
import { bundleApplication } from './bundle.js';
import { createPublicConfigModule, isUnsafePublicEnvName, readProjectEnvFile } from '../config/env-file.js';

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const BUILD_MARKER = '.vundeka-build.json';
const RUNTIME_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.css', '.json', '.svg', '.wasm']);
const STATIC_EXTENSIONS = new Set(['.html', '.css', '.js', '.mjs', '.cjs', '.json', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.wasm', '.txt', '.xml', '.webmanifest', '.map']);
const SKIP_DIRECTORIES = new Set(['.git', 'node_modules', 'test', 'tests', '__tests__']);

function isInside(root, candidate) {
  const path = relative(root, candidate);
  return path === '' || (!path.startsWith('..' + sep) && path !== '..' && !path.startsWith('/'));
}

function assertSafeOutputDirectory(cwd, outputDir, sourcePath) {
  const output = resolve(cwd, outputDir || 'dist');
  if (!isInside(cwd, output) || output === cwd) {
    throw new Error('Build output must be a child directory of the project root.');
  }
  const segments = relative(cwd, output).split(sep);
  if (segments.some(part => part === '.git' || part === 'node_modules')) {
    throw new Error('Build output cannot be placed inside .git or node_modules.');
  }
  if (isInside(output, sourcePath)) {
    throw new Error('Build output cannot contain the source entry file or its parent directory.');
  }
  return output;
}

async function assertSafeOutputParents(projectRoot, outputDirectory) {
  const parentParts = relative(projectRoot, dirname(outputDirectory)).split(sep).filter(Boolean);
  let current = projectRoot;
  for (const part of parentParts) {
    current = resolve(current, part);
    const info = await lstat(current).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
    if (!info) break;
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error('Build output parent directories must be regular project directories; symbolic links are not followed.');
    }
  }
}

async function readJson(path, label) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(label + ' is missing at ' + path);
    if (error instanceof SyntaxError) throw new Error(label + ' is not valid JSON: ' + error.message);
    throw error;
  }
}

/** Validate the compiler/runtime release matrix before producing deployable output. */
export async function validateRuntimeCompatibility(repositoryRoot = REPOSITORY_ROOT, runtimeTarget = 'frontend') {
  const rootPackage = await readJson(resolve(repositoryRoot, 'package.json'), 'Root package metadata');
  const compilerPackage = await readJson(resolve(repositoryRoot, 'packages/compiler/package.json'), 'Compiler package metadata');
  const matrix = await readJson(resolve(repositoryRoot, 'packages/compiler/runtime-compatibility.json'), 'Runtime compatibility matrix');

  if (matrix.schemaVersion !== 1 || typeof matrix.compilerVersion !== 'string') {
    throw new Error('Unsupported Vundeka runtime compatibility matrix format.');
  }
  if (rootPackage.version !== matrix.compilerVersion || compilerPackage.version !== matrix.compilerVersion) {
    throw new Error(
      'Vundeka compiler version mismatch: root=' + rootPackage.version +
      ', compiler=' + compilerPackage.version +
      ', compatibility matrix=' + matrix.compilerVersion +
      '. Update the compiler metadata and compatibility matrix together.'
    );
  }

  const target = matrix.targets && matrix.targets[runtimeTarget];
  if (!target || typeof target.package !== 'string') {
    throw new Error('No runtime compatibility record exists for target ' + runtimeTarget + '.');
  }

  if (runtimeTarget === 'frontend') {
    const frontendPackage = await readJson(resolve(repositoryRoot, target.manifest), 'Frontend runtime package metadata');
    if (frontendPackage.name !== target.package || frontendPackage.version !== target.version) {
      throw new Error(
        'Unsupported frontend runtime version: expected ' + target.package + '@' + target.version +
        ', found ' + frontendPackage.name + '@' + frontendPackage.version +
        '. Update runtime-compatibility.json only after validating the new runtime.'
      );
    }
    for (const relativePath of [target.entry, target.stylesheet]) {
      try {
        await lstat(resolve(repositoryRoot, 'frontend', relativePath));
      } catch {
        throw new Error('Frontend runtime package is incomplete; missing frontend/' + relativePath + '.');
      }
    }
  } else if (runtimeTarget === 'legacy') {
    try {
      await lstat(resolve(repositoryRoot, 'packages/ui/index.js'));
    } catch {
      throw new Error('The legacy UI runtime entry packages/ui/index.js is missing.');
    }
  }

  return {
    compilerVersion: matrix.compilerVersion,
    runtime: { package: target.package, version: target.version, track: target.track || 'source-managed' }
  };
}

async function copyTree(source, destination, extensions, includeAll = false) {
  const sourceInfo = await lstat(source);
  if (!sourceInfo.isDirectory() || sourceInfo.isSymbolicLink()) {
    throw new Error('Runtime/static source must be a regular directory: ' + source);
  }
  await mkdir(destination, { recursive: true });
  const entries = (await readdir(source, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      throw new Error('Build packaging does not follow symbolic links: ' + resolve(source, entry.name));
    }
    const from = resolve(source, entry.name);
    const to = resolve(destination, entry.name);
    if (entry.isDirectory()) {
      if (!includeAll && SKIP_DIRECTORIES.has(entry.name)) continue;
      await copyTree(from, to, extensions, includeAll);
    } else if (entry.isFile()) {
      const extension = extname(entry.name).toLowerCase();
      if (includeAll || extensions.has(extension)) {
        await mkdir(dirname(to), { recursive: true });
        await copyFile(from, to);
      }
    }
  }
}

async function listFiles(root, prefix = '') {
  const result = [];
  const entries = (await readdir(root, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const relativePath = prefix ? prefix + '/' + entry.name : entry.name;
    const absolutePath = resolve(root, entry.name);
    if (entry.isDirectory()) result.push(...await listFiles(absolutePath, relativePath));
    else if (entry.isFile()) result.push(relativePath);
    else if (entry.isSymbolicLink()) throw new Error('Build output contains a symbolic link: ' + relativePath);
  }
  return result;
}

function collectRuntimePackages(code) {
  const packages = new Set();
  const pattern = /from\s+["']\.\.\/packages\/([a-zA-Z0-9_-]+)\/[^"']+["']/g;
  for (const match of code.matchAll(pattern)) packages.add(match[1]);
  return [...packages].sort();
}

async function packageRuntimeModule(packageName, stageRoot) {
  const source = packageName === 'frontend'
    ? resolve(REPOSITORY_ROOT, 'frontend/src')
    : resolve(REPOSITORY_ROOT, 'packages', packageName);
  const destination = packageName === 'frontend'
    ? resolve(stageRoot, 'packages/frontend/src')
    : resolve(stageRoot, 'packages', packageName);
  try {
    await copyTree(source, destination, RUNTIME_EXTENSIONS);
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error('The compiled application requires runtime package "' + packageName +
        '", but its source package is not present in this Vundeka checkout.');
    }
    throw error;
  }
}

function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function createIndexHtml(cwd, stageRoot, runtimeTarget, useBundledFrontend, projectName, stylesheetFile = null) {
  let html;
  try {
    html = await readFile(resolve(cwd, 'index.html'), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    html = '<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>' + escapeHtml(projectName) + '</title>\n</head>\n<body>\n  <div id="app"></div>\n</body>\n</html>\n';
  }

  html = html.replace(/<link\b[^>]*href=(["'])\/packages\/style\/index\.css\1[^>]*>/gi, '');
  const mainScript = /<script\b[^>]*\bsrc\s*=\s*(["'])(?:\/|\.\/)?(?:src\/main\.(?:js|mjs|vdk|paxi)|app\.js)\1[^>]*>\s*<\/script>/i;
  const scriptTag = '<script type="module" src="./app.js"></script>';
  if (mainScript.test(html)) html = html.replace(mainScript, scriptTag);
  else if (/<\/body>/i.test(html)) html = html.replace(/<\/body>/i, '  ' + scriptTag + '\n</body>');
  else html += '\n' + scriptTag + '\n';

  if (stylesheetFile && !/app\.css(?:[?#"\s]|$)/i.test(html)) {
    const styleTag = '<link rel="stylesheet" href="./' + stylesheetFile + '">';
    if (/<\/head>/i.test(html)) html = html.replace(/<\/head>/i, '  ' + styleTag + '\n</head>');
    else html = styleTag + '\n' + html;
  }
  await writeFile(resolve(stageRoot, 'index.html'), html);
}

async function publishStage(stageRoot, outputDir) {
  const outputInfo = await lstat(outputDir).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (outputInfo) {
    if (outputInfo.isSymbolicLink() || !outputInfo.isDirectory()) {
      throw new Error('Build output path exists but is not a regular directory: ' + outputDir);
    }
    const contents = await readdir(outputDir);
    if (contents.length) {
      let marker;
      try {
        marker = JSON.parse(await readFile(resolve(outputDir, BUILD_MARKER), 'utf8'));
      } catch {
        throw new Error('Refusing to replace non-empty output directory without a valid ' + BUILD_MARKER + ' ownership marker.');
      }
      if (marker.format !== 'vundeka-build' || marker.schemaVersion !== 1 || !Array.isArray(marker.generatedFiles)) {
        throw new Error('Refusing to replace an output directory not created by this Vundeka build format.');
      }
      const managed = new Set(marker.generatedFiles);
      for (const path of managed) {
        if (typeof path !== 'string' || path.startsWith('/') || path.split('/').includes('..') || path.includes('\\\\')) {
          throw new Error('The existing Vundeka build marker contains an unsafe generated path.');
        }
      }
      const existingFiles = (await listFiles(outputDir)).filter(path => path !== BUILD_MARKER);
      const unmanaged = existingFiles.filter(path => !managed.has(path));
      if (unmanaged.length) {
        throw new Error('Refusing to replace output containing files not owned by the previous build: ' + unmanaged.slice(0, 5).join(', '));
      }
    }
  }

  const backupDir = outputDir + '.vundeka-backup-' + process.pid;
  await rm(backupDir, { recursive: true, force: true });
  if (outputInfo && (await readdir(outputDir)).length) {
    await rename(outputDir, backupDir);
    try {
      await rename(stageRoot, outputDir);
    } catch (error) {
      await rename(backupDir, outputDir).catch(() => {});
      throw error;
    }
    await rm(backupDir, { recursive: true, force: true });
  } else {
    if (outputInfo) await rm(outputDir, { recursive: true, force: true });
    await rename(stageRoot, outputDir);
  }
}

/**
 * Compile and package a Vundeka project into a deterministic, static-host-ready
 * ESM directory. This is a module package, not a single-file/minified bundle.
 */
export async function buildProject({ cwd = process.cwd(), input, outputDir = 'dist', envFile = null, manifest = null } = {}) {
  if (!input) throw new Error('A Vundeka entry source file is required for a production build.');
  const projectRoot = resolve(cwd);
  const sourcePath = resolve(projectRoot, input);
  const output = assertSafeOutputDirectory(projectRoot, outputDir, sourcePath);
  await assertSafeOutputParents(projectRoot, output);
  const outputParent = dirname(output);
  await mkdir(outputParent, { recursive: true });
  await assertSafeOutputParents(projectRoot, output);

  const runtimeTarget = manifest?.runtime?.target ||
    (extname(sourcePath).toLowerCase() === '.vdk' ? 'frontend' : 'legacy');
  const compatibility = await validateRuntimeCompatibility(REPOSITORY_ROOT, runtimeTarget);
  const bundledFrontend = !manifest?.runtime?.import;

  const compilerOptions = {
    runtimeTarget,
    ...(manifest?.runtime?.import ? { runtimeImport: manifest.runtime.import } : {
      runtimeImport: runtimeTarget === 'frontend'
        ? '../packages/frontend/src/index.js'
        : '../packages/ui/index.js'
    }),
    httpRuntimeImport: '../packages/http/index.js',
    stateRuntimeImport: '../packages/state/index.js',
    stdRuntimeImport: '../packages/std',
    curatedRuntimeBase: '../packages'
  };
  const compiled = await compileProject(sourcePath, { rootDir: projectRoot, cacheDirectory: '.vundeka/cache/compiler', compiler: compilerOptions });
  if (!compiled.success) return { success: false, diagnostics: compiled.diagnostics, outputDir: output };

  const stageRoot = await mkdtemp(resolve(outputParent, '.' + basename(output) + '.vundeka-stage-'));
  try {
    let code = compiled.code;
    if (runtimeTarget === 'frontend' && bundledFrontend) {
      code = 'import "../packages/frontend/src/ui.css";\n' + code;
    }
    const publicEnv = manifest?.publicEnv || {};
    if (Object.keys(publicEnv).length) {
      const fileEnvironment = envFile ? await readProjectEnvFile(projectRoot, envFile) : Object.create(null);
      const environment = Object.create(null);
      for (const variable of new Set(Object.values(publicEnv))) {
        if (isUnsafePublicEnvName(variable)) {
          throw new Error('Refusing to expose secret-looking environment variable ' + variable);
        }
        environment[variable] = typeof process.env[variable] === 'string'
          ? process.env[variable]
          : fileEnvironment[variable];
      }
      await mkdir(resolve(stageRoot, 'src'), { recursive: true });
      await writeFile(resolve(stageRoot, 'src/vundeka.config.js'), createPublicConfigModule(publicEnv, environment));
      code = 'import "./vundeka.config.js";\n' + code;
    } else if (envFile) {
      throw new Error('--vundeka-env-file was supplied but vundeka.json has no publicEnv allow-list.');
    }

    const runtimePackages = collectRuntimePackages(code);
    for (const packageName of runtimePackages) await packageRuntimeModule(packageName, stageRoot);

    await mkdir(resolve(stageRoot, 'src'), { recursive: true });
    await writeFile(resolve(stageRoot, 'src/main.js'), code);

    const bundle = await bundleApplication({
      entryFile: resolve(stageRoot, 'src/main.js'),
      projectRoot,
      outputRoot: stageRoot,
      javascriptFile: 'app.js',
      stylesheetFile: 'app.css'
    });
    await rm(resolve(stageRoot, 'src'), { recursive: true, force: true });
    await rm(resolve(stageRoot, 'packages'), { recursive: true, force: true });
    await writeFile(resolve(stageRoot, 'package.json'), JSON.stringify({ type: 'module' }, null, 2) + '\n');

    const publicDirectory = resolve(projectRoot, 'public');
    const publicInfo = await lstat(publicDirectory).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
    if (publicInfo) {
      if (!publicInfo.isDirectory() || publicInfo.isSymbolicLink()) {
        throw new Error('The project public/ path must be a regular directory.');
      }
      await copyTree(publicDirectory, resolve(stageRoot, 'public'), STATIC_EXTENSIONS, true);
    }

    const projectName = (manifest?.name || basename(projectRoot)).replace(/[-_]+/g, ' ');
    await createIndexHtml(projectRoot, stageRoot, runtimeTarget, bundledFrontend, projectName, bundle.stylesheet);

    const generatedFiles = await listFiles(stageRoot);
    const marker = {
      format: 'vundeka-build',
      schemaVersion: 1,
      compilerVersion: compatibility.compilerVersion,
      runtime: compatibility.runtime,
      runtimeTarget,
      bundle,
      entry: relative(projectRoot, sourcePath).split(sep).join('/'),
      modules: compiled.modules || [],
      moduleGraph: compiled.moduleGraph || {},
      generatedFiles
    };
    await writeFile(resolve(stageRoot, BUILD_MARKER), JSON.stringify(marker, null, 2) + '\n');
    await publishStage(stageRoot, output);

    return {
      success: true,
      outputDir: output,
      entry: marker.entry,
      runtimeTarget,
      files: generatedFiles.length,
      compilerVersion: compatibility.compilerVersion,
      runtime: compatibility.runtime,
      bundle,
      publicConfigCount: Object.keys(publicEnv).length,
      modules: compiled.modules || [],
      moduleGraph: compiled.moduleGraph || {},
      incremental: compiled.incremental || null
    };
  } catch (error) {
    await rm(stageRoot, { recursive: true, force: true });
    throw error;
  }
}
