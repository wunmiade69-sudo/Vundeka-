import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { buildProject, validateRuntimeCompatibility } from '../packages/cli/build.js';

const sampleSource = [
  'import UI from "vundeka/ui"',
  'import { formatCurrency, clamp } from "@vundeka/std/number"',
  'import { slugify } from "@vundeka/std/string"',
  '',
  'app ProductionBuildDemo {',
  '  state price = 125000',
  '  page Home("/") {',
  '    column {',
  '      heading("Production build", level: 1)',
  '      text(formatCurrency(clamp(price, 0, 1000000), "NGN"))',
  '      text(slugify("Build with Vundeka"))',
  '    }',
  '  }',
  '}',
  ''
].join('\n');

async function createProject() {
  const cwd = await mkdtemp(resolve(tmpdir(), 'vundeka-build-test-'));
  await mkdir(resolve(cwd, 'src'), { recursive: true });
  await writeFile(resolve(cwd, 'vundeka.json'), JSON.stringify({
    name: 'build-demo',
    version: '0.1.0',
    language: 'vundeka',
    entry: 'src/main.vdk'
  }, null, 2) + '\n');
  await writeFile(resolve(cwd, 'src/main.vdk'), sampleSource);
  return cwd;
}

test('production build emits a deployable ESM directory with local runtime modules', async () => {
  const cwd = await createProject();
  try {
    await mkdir(resolve(cwd, 'public/assets'), { recursive: true });
    await writeFile(resolve(cwd, 'public/assets/mark.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n');
    await writeFile(resolve(cwd, 'index.html'),
      '<!doctype html><html><head><title>My product</title></head><body><main id="app"></main></body></html>\n');

    const result = await buildProject({ cwd, input: 'src/main.vdk', manifest: JSON.parse(await readFile(resolve(cwd, 'vundeka.json'), 'utf8')) });
    assert.equal(result.success, true);
    assert.equal(result.runtimeTarget, 'frontend');
    assert.ok(result.files >= 8);

    const output = resolve(cwd, 'dist');
    const html = await readFile(resolve(output, 'index.html'), 'utf8');
    const code = await readFile(resolve(output, 'src/main.js'), 'utf8');
    assert.match(html, /My product/);
    assert.match(html, /\.\/src\/main\.js/);
    assert.match(html, /\.\/packages\/frontend\/src\/ui\.css/);
    assert.match(code, /\.\.\/packages\/frontend\/src\/index\.js/);
    assert.match(code, /\.\.\/packages\/std\/number\.js/);
    assert.match(code, /\.\.\/packages\/state\/index\.js/);
    assert.doesNotMatch(code, /@vundeka\/frontend/);
    assert.ok((await readFile(resolve(output, 'packages/frontend/src/ui.css'), 'utf8')).length > 0);
    assert.ok((await readFile(resolve(output, 'packages/std/number.js'), 'utf8')).length > 0);
    assert.ok((await readFile(resolve(output, 'packages/state/index.js'), 'utf8')).length > 0);
    assert.match(await readFile(resolve(output, 'public/assets/mark.svg'), 'utf8'), /<svg/);
    assert.deepEqual(JSON.parse(await readFile(resolve(output, '.vundeka-build.json'), 'utf8')).generatedFiles.includes('src/main.js'), true);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('repeated builds produce the same generated files and metadata', async () => {
  const cwd = await createProject();
  try {
    const manifest = JSON.parse(await readFile(resolve(cwd, 'vundeka.json'), 'utf8'));
    await buildProject({ cwd, input: 'src/main.vdk', manifest });
    const firstCode = await readFile(resolve(cwd, 'dist/src/main.js'), 'utf8');
    const firstMarker = await readFile(resolve(cwd, 'dist/.vundeka-build.json'), 'utf8');
    await buildProject({ cwd, input: 'src/main.vdk', manifest });
    assert.equal(await readFile(resolve(cwd, 'dist/src/main.js'), 'utf8'), firstCode);
    assert.equal(await readFile(resolve(cwd, 'dist/.vundeka-build.json'), 'utf8'), firstMarker);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('build refuses to overwrite an unowned non-empty output directory', async () => {
  const cwd = await createProject();
  try {
    await mkdir(resolve(cwd, 'dist'), { recursive: true });
    await writeFile(resolve(cwd, 'dist/keep.txt'), 'keep this file\n');
    const manifest = JSON.parse(await readFile(resolve(cwd, 'vundeka.json'), 'utf8'));
    await assert.rejects(
      buildProject({ cwd, input: 'src/main.vdk', manifest }),
      /without a valid \.vundeka-build\.json ownership marker/
    );
    assert.equal(await readFile(resolve(cwd, 'dist/keep.txt'), 'utf8'), 'keep this file\n');
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('runtime compatibility validation rejects compiler or frontend version drift', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'vundeka-compat-test-'));
  try {
    await mkdir(resolve(root, 'packages/compiler'), { recursive: true });
    await mkdir(resolve(root, 'frontend/src'), { recursive: true });
    await writeFile(resolve(root, 'package.json'), JSON.stringify({ version: '0.10.1-alpha.13' }));
    await writeFile(resolve(root, 'packages/compiler/package.json'), JSON.stringify({ version: '0.10.1-alpha.13' }));
    await writeFile(resolve(root, 'packages/compiler/runtime-compatibility.json'), JSON.stringify({
      schemaVersion: 1,
      compilerVersion: '0.10.1-alpha.13',
      targets: {
        frontend: {
          package: '@vundeka/frontend',
          version: '0.10.1-alpha.6',
          manifest: 'frontend/package.json',
          entry: 'src/index.js',
          stylesheet: 'src/ui.css'
        }
      }
    }));
    await writeFile(resolve(root, 'frontend/package.json'), JSON.stringify({ name: '@vundeka/frontend', version: '0.10.1-alpha.6' }));
    await writeFile(resolve(root, 'frontend/src/index.js'), 'export {};\n');
    await writeFile(resolve(root, 'frontend/src/ui.css'), '');
    const result = await validateRuntimeCompatibility(root, 'frontend');
    assert.equal(result.compilerVersion, '0.10.1-alpha.13');
    assert.equal(result.runtime.version, '0.10.1-alpha.6');

    await writeFile(resolve(root, 'frontend/package.json'), JSON.stringify({ name: '@vundeka/frontend', version: '0.10.1-alpha.7' }));
    await assert.rejects(validateRuntimeCompatibility(root, 'frontend'), /Unsupported frontend runtime version/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('runtime compatibility validation rejects mismatched compiler metadata', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'vundeka-version-test-'));
  try {
    await mkdir(resolve(root, 'packages/compiler'), { recursive: true });
    await writeFile(resolve(root, 'package.json'), JSON.stringify({ version: '0.10.1-alpha.13' }));
    await writeFile(resolve(root, 'packages/compiler/package.json'), JSON.stringify({ version: '0.10.1-alpha.12' }));
    await writeFile(resolve(root, 'packages/compiler/runtime-compatibility.json'), JSON.stringify({
      schemaVersion: 1,
      compilerVersion: '0.10.1-alpha.13',
      targets: { legacy: { package: '@vundeka/ui', version: 'source-managed' } }
    }));
    await assert.rejects(validateRuntimeCompatibility(root, 'legacy'), /compiler version mismatch/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
