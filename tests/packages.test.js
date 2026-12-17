import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { addLocalPackage, computePackageIntegrity, createVundekaPackage, installPackages, listPackages, removePackage, verifyPackages } from '../packages/manager/index.js';
import { compileProject } from '../packages/compiler/node.js';

const cli = resolve('packages/cli/index.mjs');

async function project(t, dependencies = {}) {
  const root = await mkdtemp(join(tmpdir(), 'vundeka-packages-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'vundeka.json'), JSON.stringify({
    name: 'package-demo', version: '0.1.0', language: 'vundeka', entry: 'src/main.vdk', dependencies
  }, null, 2));
  await mkdir(join(root, 'src'), { recursive: true });
  return root;
}

async function write(root, file, content) {
  const target = join(root, file);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content);
  return target;
}

async function createPackage(root, name, version, source, options = {}) {
  const folder = join(root, options.path || `packages-local/${name}`);
  await mkdir(join(folder, 'src'), { recursive: true });
  const manifest = {
    name,
    version,
    vundeka: {
      format: 1,
      type: 'source',
      exports: options.exports || { '.': './src/index.vdk' }
    },
    ...(options.dependencies ? { dependencies: options.dependencies } : {})
  };
  await writeFile(join(folder, 'package.json'), JSON.stringify(manifest, null, 2));
  await writeFile(join(folder, 'src/index.vdk'), source);
  return folder;
}

test('package manager installs a local source dependency and writes a deterministic lockfile', async t => {
  const root = await project(t, { '@studio/ui-kit': 'file:packages-local/@studio/ui-kit' });
  const source = await createPackage(root, '@studio/ui-kit', '1.2.0', 'export component ProductCard(title) { card { heading(title) } }');
  const first = await installPackages(root);
  assert.equal(first.installed, 1);
  assert.deepEqual(first.packages, ['@studio/ui-kit']);
  const lock1 = await readFile(join(root, 'vundeka.lock.json'), 'utf8');
  const second = await installPackages(root);
  const lock2 = await readFile(join(root, 'vundeka.lock.json'), 'utf8');
  assert.equal(second.installed, 1);
  assert.equal(lock1, lock2);
  assert.equal((await computePackageIntegrity(source)), JSON.parse(lock1).packages['@studio/ui-kit'].integrity);
  assert.equal((await verifyPackages(root)).verified, 1);
});

test('compiler resolves installed package exports and transitive package imports', async t => {
  const root = await project(t, { '@studio/ui-kit': 'file:packages-local/@studio/ui-kit' });
  await createPackage(root, '@studio/tokens', '1.0.0', 'export component BrandTag(label) { badge(label) }', { path: 'packages-local/@studio/tokens' });
  await createPackage(root, '@studio/ui-kit', '1.2.0', `import { BrandTag } from "@studio/tokens"\nexport component ProductCard(title) { card { heading(title) BrandTag("Vundeka") } }`, {
    dependencies: { '@studio/tokens': 'file:../tokens' },
    exports: { '.': './src/index.vdk', './card': './src/index.vdk' }
  });
  await write(root, 'src/main.vdk', `import UI from "vundeka/ui"\nimport { ProductCard as Card } from "@studio/ui-kit"\napp Demo { page Home { Card("Package resolved") } }`);
  await installPackages(root);
  const result = await compileProject(join(root, 'src/main.vdk'), { rootDir: root });
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.ok(result.modules.some(file => file.includes('vundeka_modules/@studio/ui-kit/src/index.vdk')));
  assert.ok(result.modules.some(file => file.includes('vundeka_modules/@studio/tokens/src/index.vdk')));
  assert.match(result.code, /function Vdk[a-f0-9]{8}ProductCard/);
  assert.match(result.code, /function Vdk[a-f0-9]{8}BrandTag/);
});

test('compiler supports explicitly exported package subpaths and rejects undeclared package imports', async t => {
  const root = await project(t, { '@studio/ui-kit': 'file:packages-local/@studio/ui-kit' });
  await createPackage(root, '@studio/ui-kit', '1.2.0', 'export component RootCard() { card { text("root") } }', {
    exports: { '.': './src/index.vdk', './card': './src/card.vdk' }
  });
  await write(root, 'packages-local/@studio/ui-kit/src/card.vdk', 'export component ProductCard() { card { text("subpath") } }');
  await write(root, 'src/main.vdk', `import UI from "vundeka/ui"\nimport { ProductCard } from "@studio/ui-kit/card"\napp Demo { page Home { ProductCard() } }`);
  await installPackages(root);
  const result = await compileProject(join(root, 'src/main.vdk'), { rootDir: root });
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  const undeclared = await write(root, 'src/undeclared.vdk', `import UI from "vundeka/ui"\nimport { RootCard } from "@studio/other"\napp Demo { page Home { RootCard() } }`);
  const failed = await compileProject(undeclared, { rootDir: root });
  assert.equal(failed.success, false);
  assert.equal(failed.diagnostics[0].code, 'PAXI3017');
});

test('package verification and compiler reject tampered installed package contents', async t => {
  const root = await project(t, { '@studio/ui-kit': 'file:packages-local/@studio/ui-kit' });
  await createPackage(root, '@studio/ui-kit', '1.2.0', 'export component ProductCard() { card { text("before") } }');
  await installPackages(root);
  await write(root, 'vundeka_modules/@studio/ui-kit/src/index.vdk', 'export component ProductCard() { card { text("tampered") } }');
  await assert.rejects(() => verifyPackages(root), /Integrity mismatch/);
  await write(root, 'src/main.vdk', `import UI from "vundeka/ui"\nimport { ProductCard } from "@studio/ui-kit"\napp Demo { page Home { ProductCard() } }`);
  const result = await compileProject(join(root, 'src/main.vdk'), { rootDir: root });
  assert.equal(result.success, false);
  assert.equal(result.diagnostics[0].code, 'PAXI3018');
});

test('package manager rejects registry sources, absolute paths and paths escaping the project', async t => {
  const root = await project(t, { '@studio/ui-kit': 'https://registry.example/ui-kit.tgz' });
  await assert.rejects(() => installPackages(root), /local file:/);
  const outsideRoot = await project(t);
  await createPackage(outsideRoot, '@studio/ui-kit', '1.0.0', 'export component Card() { text("x") }');
  const manifestPath = join(outsideRoot, 'vundeka.json');
  const value = JSON.parse(await readFile(manifestPath, 'utf8'));
  value.dependencies['@studio/ui-kit'] = 'file:../../outside';
  await writeFile(manifestPath, JSON.stringify(value));
  await assert.rejects(() => installPackages(outsideRoot), /inside the project root/);
});

test('local packages reject symlinks and secret environment files', async t => {
  const root = await project(t, { '@studio/ui-kit': 'file:packages-local/@studio/ui-kit' });
  const folder = await createPackage(root, '@studio/ui-kit', '1.0.0', 'export component Card() { text("x") }');
  await symlink(join(folder, 'src/index.vdk'), join(folder, 'src/alias.vdk'));
  await assert.rejects(() => installPackages(root), /Symbolic links are not allowed/);
  await rm(join(folder, 'src/alias.vdk'));
  await writeFile(join(folder, '.env.production'), 'PRIVATE_KEY=do-not-package\n');
  await assert.rejects(() => installPackages(root), /Refusing to package environment file/);
});

test('package manager detects flat install version conflicts', async t => {
  const root = await project(t, { '@studio/one': 'file:packages-local/one', '@studio/two': 'file:packages-local/two' });
  await createPackage(root, '@studio/one', '1.0.0', 'export component One() { text("1") }', { path: 'packages-local/one', dependencies: { '@shared/ui': 'file:../shared-v1' } });
  await createPackage(root, '@studio/two', '1.0.0', 'export component Two() { text("2") }', { path: 'packages-local/two', dependencies: { '@shared/ui': 'file:../shared-v2' } });
  await createPackage(root, '@shared/ui', '1.0.0', 'export component Shared() { text("one") }', { path: 'packages-local/shared-v1' });
  await createPackage(root, '@shared/ui', '2.0.0', 'export component Shared() { text("two") }', { path: 'packages-local/shared-v2' });
  await assert.rejects(() => installPackages(root), /Conflicting versions or contents/);
});

test('add, list and remove package commands update the project manifest and prune transitive packages', async t => {
  const root = await project(t);
  await createPackage(root, '@studio/ui-kit', '1.0.0', 'export component Card() { text("x") }');
  const added = await addLocalPackage(root, './packages-local/@studio/ui-kit');
  assert.equal(added.installed, 1);
  assert.equal((await listPackages(root))[0].direct, true);
  const removed = await removePackage(root, '@studio/ui-kit');
  assert.equal(removed.installed, 0);
  assert.deepEqual(await listPackages(root), []);
  const manifest = JSON.parse(await readFile(join(root, 'vundeka.json'), 'utf8'));
  assert.deepEqual(manifest.dependencies, {});
});

test('package create scaffolds a reusable package and CLI install/check commands work', async t => {
  const root = await project(t);
  const created = await createVundekaPackage(root, '@studio/card-kit');
  assert.equal(created.name, '@studio/card-kit');
  const add = spawnSync(process.execPath, [cli, 'add', `./${created.path}`], { cwd: root, encoding: 'utf8' });
  assert.equal(add.status, 0, add.stderr);
  await write(root, 'src/main.vdk', `import UI from "vundeka/ui"\nimport { CardKit } from "@studio/card-kit"\napp Demo { page Home { CardKit("Package", "Created by the CLI") } }`);
  const check = spawnSync(process.execPath, [cli, 'check'], { cwd: root, encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
  const verify = spawnSync(process.execPath, [cli, 'verify'], { cwd: root, encoding: 'utf8' });
  assert.equal(verify.status, 0, verify.stderr);
});

test('package manager rejects symlinked local dependency directories even when the target stays inside the project', async t => {
  const root = await project(t, { '@studio/ui-kit': 'file:packages-link' });
  const folder = await createPackage(root, '@studio/ui-kit', '1.0.0', 'export component Card() { text("x") }');
  await symlink(folder, join(root, 'packages-link'), 'dir');
  await assert.rejects(() => installPackages(root), /Symbolic links are not allowed/);
});

test('package manager refuses a symlinked cache directory before writing package files', async t => {
  const root = await project(t, { '@studio/ui-kit': 'file:packages-local/@studio/ui-kit' });
  await createPackage(root, '@studio/ui-kit', '1.0.0', 'export component Card() { text("x") }');
  const outside = await mkdtemp(join(tmpdir(), 'vundeka-cache-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await mkdir(join(root, '.vundeka'), { recursive: true });
  await symlink(outside, join(root, '.vundeka', 'cache'), 'dir');
  await assert.rejects(() => installPackages(root), /Symbolic links are not allowed/);
  assert.deepEqual(await (await import('node:fs/promises')).readdir(outside), []);
});

test('package create rejects symlinked output ancestors', async t => {
  const root = await project(t);
  const outside = await mkdtemp(join(tmpdir(), 'vundeka-package-create-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await symlink(outside, join(root, 'linked'), 'dir');
  await assert.rejects(() => createVundekaPackage(root, '@studio/unsafe-kit', 'linked/unsafe-kit'), /Symbolic links are not allowed/);
  assert.deepEqual(await (await import('node:fs/promises')).readdir(outside), []);
});

test('package verification rejects missing or unreachable lockfile dependency records', async t => {
  const root = await project(t, { '@studio/ui-kit': 'file:packages-local/@studio/ui-kit' });
  await createPackage(root, '@studio/tokens', '1.0.0', 'export component BrandTag() { text("V") }', { path: 'packages-local/@studio/tokens' });
  await createPackage(root, '@studio/ui-kit', '1.0.0', 'export component Card() { text("x") }', {
    dependencies: { '@studio/tokens': 'file:../tokens' }
  });
  await installPackages(root);
  const lockPath = join(root, 'vundeka.lock.json');
  const lock = JSON.parse(await readFile(lockPath, 'utf8'));
  delete lock.packages['@studio/tokens'];
  await writeFile(lockPath, JSON.stringify(lock, null, 2));
  await assert.rejects(() => verifyPackages(root), /missing transitive dependency/);
  await installPackages(root);
  const restored = JSON.parse(await readFile(lockPath, 'utf8'));
  restored.packages['@studio/orphan'] = { version: '1.0.0', resolved: 'file:packages-local/orphan', integrity: `sha256-${'a'.repeat(64)}`, dependencies: {} };
  await writeFile(lockPath, JSON.stringify(restored, null, 2));
  await assert.rejects(() => verifyPackages(root), /not reachable from project dependencies/);
});
