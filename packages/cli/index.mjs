#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { compileProject } from '../compiler/node.js';
import { formatCompilerDiagnostic } from '../compiler/index.js';
import { validateManifest } from '../core/src/manifest.js';
import { runIsolatedBuild } from './isolate.js';
import { startDevServer } from './dev-server.js';
import { addLocalPackage, createVundekaPackage, installPackages, listPackages, removePackage, verifyPackages } from '../manager/index.js';

const [command, ...args] = process.argv.slice(2);
const usage = `Vundeka CLI alpha

Commands:
  create <project-name>                         Create a starter application
  package create <@scope/name> [--path path]    Scaffold a reusable Vundeka source package
  add <local-package-directory>                 Add and install a local Vundeka source package
  install                                       Resolve vundeka.json dependencies and write vundeka.lock.json
  remove <@scope/name>                           Remove a direct package dependency
  list                                          List locked direct and transitive packages
  verify                                        Verify installed package integrity against the lockfile
  check [file.vdk|file.paxi]                    Validate source and package imports
  build [file.vdk|file.paxi] [--out directory]  Create a minified single-entry production bundle
        [--vundeka-env-file path] [--sandbox]     Isolate the build with Linux bubblewrap
        [--require-kernel-limits]                  Require Linux kernel rlimits (Linux/prlimit)
  dev [file.vdk|file.paxi] [--port number]        Start the loopback development server with HMR
  language-server                                Start the Vundeka Language Server Protocol server on stdio
       [--host 127.0.0.1] [--sandbox]              Enable CSS and frontend app-module HMR
       [--require-kernel-limits]                  Require Linux kernel rlimits (Linux/prlimit)

The Vundeka source package manager installs only local file: Vundeka packages.
Declare browser-compatible JavaScript dependencies in package.json and install them with npm before building.
The compiler does not run package lifecycle scripts or execute package code during dependency installation.
`;

function printDiagnostics(diagnostics, file) {
  for (const item of diagnostics) {
    if (item?.diagnostic || item?.diagnosticCode) console.error(formatCompilerDiagnostic(item));
    else console.error(`${item.file || file}:${item.line}:${item.column} ${item.code} ${item.message}`);
  }
}

function parseOptions(values, commandName) {
  let input = null;
  let output = null;
  let envFile = null;
  let sandbox = false;
  let kernelLimitsMode = 'auto';
  let port = null;
  let host = null;
  let pollIntervalMs = null;
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (value === '--sandbox') {
      sandbox = true;
    } else if (value === '--require-kernel-limits') {
      kernelLimitsMode = 'required';
    } else if (value === '--no-kernel-limits') {
      kernelLimitsMode = 'off';
    } else if (value === '--port' || value === '--poll-interval') {
      if (!values[index + 1] || values[index + 1].startsWith('--')) throw new Error(`${value} requires a number`);
      const number = Number(values[++index]);
      if (!Number.isSafeInteger(number)) throw new Error(`${value} must be an integer`);
      if (value === '--port') port = number;
      else pollIntervalMs = number;
    } else if (value === '--host') {
      if (!values[index + 1] || values[index + 1].startsWith('--')) throw new Error('--host requires a hostname');
      host = values[++index];
    } else if (value === '--out') {
      if (!values[index + 1] || values[index + 1].startsWith('--')) throw new Error('--out requires a path');
      output = values[++index];
    } else if (value === '--vundeka-env-file') {
      if (!values[index + 1] || values[index + 1].startsWith('--')) throw new Error('--vundeka-env-file requires a project-relative path');
      envFile = values[++index];
    } else if (value.startsWith('--')) {
      throw new Error(`Unknown option: ${value}`);
    } else if (!input) input = value;
    else throw new Error(`Unexpected argument: ${value}`);
  }
  if (commandName === 'check' && (output || envFile || sandbox || kernelLimitsMode !== 'auto' || port !== null || host || pollIntervalMs !== null)) {
    throw new Error('check does not accept build or dev server options');
  }
  if (commandName === 'build' && (port !== null || host || pollIntervalMs !== null)) {
    throw new Error('build does not accept dev server options');
  }
  if (commandName === 'dev' && (output || envFile)) {
    throw new Error('dev does not accept --out or --vundeka-env-file');
  }
  return { input, output, envFile, sandbox, kernelLimitsMode, port, host, pollIntervalMs };
}

async function loadManifest(cwd) {
  try {
    const manifest = JSON.parse(await readFile(resolve(cwd, 'vundeka.json'), 'utf8'));
    const validation = validateManifest(manifest);
    if (!validation.valid || validation.format !== 'vundeka') {
      throw new Error(`Invalid vundeka.json: ${validation.errors.join('; ') || 'expected a Vundeka language manifest'}`);
    }
    return manifest;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    if (error instanceof SyntaxError) throw new Error(`vundeka.json is not valid JSON: ${error.message}`);
    throw error;
  }
}

async function main() {
  const cwd = process.cwd();
  if (command === 'language-server') {
    if (args.length) throw new Error('Usage: vundeka language-server');
    const { startLanguageServer } = await import('../language-server/index.js');
    startLanguageServer();
    return;
  }

  if (command === 'install') {
    if (args.length) throw new Error('Usage: vundeka install');
    const result = await installPackages(cwd);
    console.log(`Installed ${result.installed} Vundeka package(s); lockfile updated at ${result.lockfile}.`);
    if (result.packages.length) console.log(result.packages.map(name => `  ${name}`).join('\n'));
    return;
  }

  if (command === 'add') {
    if (args.length !== 1) throw new Error('Usage: vundeka add <local-package-directory>');
    const result = await addLocalPackage(cwd, args[0]);
    console.log(`Added and installed ${result.installed} Vundeka package(s).`);
    return;
  }

  if (command === 'remove') {
    if (args.length !== 1) throw new Error('Usage: vundeka remove <@scope/name>');
    const result = await removePackage(cwd, args[0]);
    console.log(`Removed direct dependency ${args[0]}; ${result.installed} package(s) remain installed.`);
    return;
  }

  if (command === 'list') {
    if (args.length) throw new Error('Usage: vundeka list');
    const packages = await listPackages(cwd);
    if (!packages.length) { console.log('No Vundeka packages are installed.'); return; }
    for (const item of packages) console.log(`${item.direct ? 'direct' : 'transitive'}  ${item.name}@${item.version}  ${item.integrity}`);
    return;
  }

  if (command === 'verify') {
    if (args.length) throw new Error('Usage: vundeka verify');
    const result = await verifyPackages(cwd);
    console.log(`Package integrity verified: ${result.verified} package(s).`);
    return;
  }

  if (command === 'package') {
    if (args[0] !== 'create' || !args[1]) throw new Error('Usage: vundeka package create <@scope/name> [--path path]');
    let outputPath = null;
    for (let index = 2; index < args.length; index += 1) {
      if (args[index] === '--path' && args[index + 1] && !args[index + 1].startsWith('--')) outputPath = args[++index];
      else throw new Error(`Unknown package option: ${args[index]}`);
    }
    const result = await createVundekaPackage(cwd, args[1], outputPath);
    console.log(`Created Vundeka source package ${result.name}@${result.version} at ${result.path}.`);
    console.log(`Install it into this project with: vundeka add ./${result.path}`);
    return;
  }

  if (command === 'create') {
    const name = args[0];
    if (!name || !/^[a-z][a-z0-9-]{1,48}$/.test(name)) throw new Error('Usage: vundeka create <project-name> (2-49 lowercase letters, numbers or hyphens)');
    const root = resolve(process.cwd(), name);
    await mkdir(root, { recursive: false });
    await mkdir(resolve(root, 'src'), { recursive: true });
    await writeFile(resolve(root, 'vundeka.json'), JSON.stringify({ name, version: '0.1.0', language: 'vundeka', entry: 'src/main.vdk', dependencies: {} }, null, 2) + '\n');
    await writeFile(resolve(root, 'src/main.vdk'), `import UI from "vundeka/ui"\n\napp ${name.replace(/-([a-z])/g, (_, c) => c.toUpperCase()).replace(/^[a-z]/, c => c.toUpperCase())} {\n  page Home {\n    column {\n      heading("Hello from Vundeka", level: 1)\n      text("Your first Vundeka application is ready.")\n      button("Test interaction") {\n        onClick { log("Hello from Vundeka") }\n      }\n    }\n  }\n}\n`);
    await writeFile(resolve(root, 'index.html'), '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/packages/style/index.css"><title>Vundeka app</title></head><body><div id="app"></div><script type="module" src="/src/main.js"></script></body></html>\n');
    console.log(`Created ${name}. Run vundeka check src/main.vdk to validate its source.`);
    return;
  }

  if (command === 'dev') {
    const options = parseOptions(args, 'dev');
    const manifest = await loadManifest(cwd);
    const input = options.input || manifest?.entry;
    if (!input) throw new Error('Usage: vundeka dev [file.vdk|file.paxi] (or provide vundeka.json with an entry)');
    const server = await startDevServer({
      cwd,
      input,
      manifest,
      host: options.host || '127.0.0.1',
      port: options.port ?? 5173,
      pollIntervalMs: options.pollIntervalMs ?? 500,
      sandbox: options.sandbox,
      kernelLimitsMode: options.kernelLimitsMode
    });
    console.log(`Vundeka dev server running at ${server.url}`);
    if (server.resourceControls?.kernelLimitsApplied) {
      console.log('Build process protection: Linux kernel rlimits enforced through prlimit.');
    } else {
      console.warn(`Build process protection: runtime limits only (${server.resourceControls?.reason || 'capability unavailable'}).`);
    }
    const shutdown = async () => {
      await server.close();
      process.exitCode = 0;
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    return;
  }

  if (command === 'check' || command === 'build') {
    const options = parseOptions(args, command);
    const manifest = await loadManifest(cwd);
    let input = options.input;
    if (!input) {
      if (!manifest) throw new Error(`Usage: vundeka ${command} <file.vdk|file.paxi>${command === 'build' ? ' [--out path] [--vundeka-env-file path]' : ''} (or provide vundeka.json with an entry)`);
      input = manifest.entry;
    }
    if (command === 'check') {
      const sourcePath = resolve(cwd, input);
      const result = await compileProject(sourcePath, { rootDir: cwd });
      if (!result.success) { printDiagnostics(result.diagnostics, input); process.exitCode = 1; return; }
      console.log(`Vundeka check passed: ${input}`);
      return;
    }

    const result = await runIsolatedBuild({
      cwd,
      input,
      outputDir: options.output || 'dist',
      envFile: options.envFile,
      manifest,
      sandbox: options.sandbox,
      kernelLimitsMode: options.kernelLimitsMode
    });
    if (!result.success) {
      printDiagnostics(result.diagnostics, input);
      process.exitCode = 1;
      return;
    }
    if (result.publicConfigCount) {
      console.log(`Included ${result.publicConfigCount} allow-listed public config value(s) in ${result.outputDir}/app.js`);
    }
    console.log(`Built ${input} -> ${result.outputDir} (${result.bundle.javascript}, minified ESM${result.bundle.stylesheet ? ', ' + result.bundle.stylesheet : ''}, ${result.files} files).`);
    if (result.resourceControls?.kernelLimitsApplied) {
      console.log('Build process protection: Linux kernel rlimits enforced through prlimit.');
    } else {
      console.warn(`Build process protection: runtime limits only (${result.resourceControls?.reason || 'capability unavailable'}).`);
    }
    return;
  }

  if (command === '--help' || command === 'help' || !command) { console.log(usage); return; }
  throw new Error(`Unknown command: ${command}\n\n${usage}`);
}

main().catch(error => { console.error(`Vundeka CLI: ${error.message}`); process.exitCode = 1; });
