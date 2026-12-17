#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { compileProject } from '../compiler/node.js';
import { formatCompilerDiagnostic } from '../compiler/index.js';
import { validateManifest } from '../core/src/manifest.js';
import { createPublicConfigModule, isUnsafePublicEnvName, readProjectEnvFile } from '../config/env-file.js';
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
  build [file.vdk|file.paxi] [--out path]       Compile the project module graph
        [--vundeka-env-file path]               Load allow-listed public build values

The alpha package manager installs only local file: Vundeka source packages.
It does not download npm packages, run lifecycle scripts, or execute package code.
Commit vundeka.lock.json; do not commit vundeka_modules or .vundeka/cache.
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
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (value === '--out') {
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
  if (commandName === 'check' && (output || envFile)) throw new Error('check does not accept --out or --vundeka-env-file');
  return { input, output, envFile };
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

  if (command === 'check' || command === 'build') {
    const options = parseOptions(args, command);
    const manifest = await loadManifest(cwd);
    let input = options.input;
    if (!input) {
      if (!manifest) throw new Error(`Usage: vundeka ${command} <file.vdk|file.paxi>${command === 'build' ? ' [--out path] [--vundeka-env-file path]' : ''} (or provide vundeka.json with an entry)`);
      input = manifest.entry;
    }
    const sourcePath = resolve(cwd, input);
    const result = await compileProject(sourcePath, { rootDir: cwd });
    if (!result.success) { printDiagnostics(result.diagnostics, input); process.exitCode = 1; return; }
    if (command === 'check') { console.log(`Vundeka check passed: ${input}`); return; }

    const output = resolve(options.output || input.replace(/\.(?:vdk|paxi)$/i, '.js'));
    await mkdir(dirname(output), { recursive: true });
    let code = result.code;
    const publicEnv = manifest?.publicEnv || {};
    if (Object.keys(publicEnv).length) {
      const envFile = options.envFile ? await readProjectEnvFile(cwd, options.envFile) : Object.create(null);
      const environment = Object.create(null);
      for (const variable of new Set(Object.values(publicEnv))) {
        if (isUnsafePublicEnvName(variable)) throw new Error(`Refusing to expose secret-looking environment variable ${variable}`);
        environment[variable] = typeof process.env[variable] === 'string' ? process.env[variable] : envFile[variable];
      }
      const configPath = resolve(dirname(output), 'vundeka.config.js');
      await writeFile(configPath, createPublicConfigModule(publicEnv, environment));
      code = `import "./vundeka.config.js";\n${code}`;
      console.log(`Emitted ${Object.keys(publicEnv).length} allow-listed public config value(s) -> ${configPath}`);
    } else if (options.envFile) {
      throw new Error('--vundeka-env-file was supplied but vundeka.json has no publicEnv allow-list');
    }
    await writeFile(output, code);
    console.log(`Compiled ${input} -> ${output}`);
    return;
  }

  if (command === '--help' || command === 'help' || !command) { console.log(usage); return; }
  throw new Error(`Unknown command: ${command}\n\n${usage}`);
}

main().catch(error => { console.error(`Vundeka CLI: ${error.message}`); process.exitCode = 1; });
