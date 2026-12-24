import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile, readdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { buildProject, validateRuntimeCompatibility } from '../packages/cli/build.js';

const sampleSource = [
  'import UI from "vundeka/ui"',
  'import { formatCurrency, clamp } from "@vundeka/std/number"',
  'import { slugify } from "@vundeka/std/string"',
  'import formatMoney from "tiny-format"',
  'import { double } from "@demo/math"',
  '',
  'app ProductionBuildDemo {',
  '  state price = 125000',
  '  page Home("/") {',
  '    column {',
  '      heading("Production build", level: 1)',
  '      text(formatCurrency(clamp(price, 0, 1000000), "NGN"))',
  '      text(slugify("Build with Vundeka"))',
  '      text(formatMoney(price))',
  '      text(double(price))',
  '    }',
  '  }',
  '}',
  ''
].join('\n');

async function createProject() {
  const cwd = await mkdtemp(resolve(tmpdir(), 'vundeka-build-test-'));
  await mkdir(resolve(cwd, 'src'), { recursive: true });
  await mkdir(resolve(cwd, 'node_modules/tiny-format'), { recursive: true });
  await writeFile(resolve(cwd, 'vundeka.json'), JSON.stringify({
    name: 'build-demo',
    version: '0.1.0',
    language: 'vundeka',
    entry: 'src/main.vdk'
  }, null, 2) + '\n');
  await writeFile(resolve(cwd, 'package.json'), JSON.stringify({
    name: 'build-demo',
    private: true,
    type: 'module',
    dependencies: { 'tiny-format': '1.0.0', '@demo/math': '1.0.0' }
  }, null, 2) + '\n');
  await writeFile(resolve(cwd, 'node_modules/tiny-format/package.json'), JSON.stringify({
    name: 'tiny-format',
    version: '1.0.0',
    type: 'module',
    exports: './index.js'
  }, null, 2) + '\n');
  await writeFile(resolve(cwd, 'node_modules/tiny-format/index.js'),
    'import "./styles.css";\nexport default function formatMoney(value) { return "NGN " + Number(value).toFixed(2); }\n');
  await writeFile(resolve(cwd, 'node_modules/tiny-format/styles.css'),
    '@import "./theme.css";\n.tiny-format { user-select: none; background-image: url("./mark.svg"); }\n');
  await writeFile(resolve(cwd, 'node_modules/tiny-format/theme.css'),
    '.tiny-theme { color: #123456; }\n');
  await writeFile(resolve(cwd, 'node_modules/tiny-format/mark.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><path d="M0 0h2v2H0z"/></svg>\n');
  await mkdir(resolve(cwd, 'node_modules/@demo/math'), { recursive: true });
  await writeFile(resolve(cwd, 'node_modules/@demo/math/package.json'), JSON.stringify({
    name: '@demo/math',
    version: '1.0.0',
    type: 'module',
    exports: './index.js'
  }, null, 2) + '\n');
  await writeFile(resolve(cwd, 'node_modules/@demo/math/index.js'), 'export function double(value) { return Number(value) * 2; }\n');
  await writeFile(resolve(cwd, 'src/main.vdk'), sampleSource);
  return cwd;
}

const manifestAt = async cwd => JSON.parse(await readFile(resolve(cwd, 'vundeka.json'), 'utf8'));

test('production build emits a minified single-file ESM bundle and processed CSS', async () => {
  const cwd = await createProject();
  try {
    await mkdir(resolve(cwd, 'public/assets'), { recursive: true });
    await writeFile(resolve(cwd, 'public/assets/mark.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n');
    await writeFile(resolve(cwd, 'index.html'),
      '<!doctype html><html><head><title>My product</title></head><body><main id="app"></main></body></html>\n');

    const result = await buildProject({ cwd, input: 'src/main.vdk', manifest: await manifestAt(cwd) });
    assert.equal(result.success, true);
    assert.equal(result.runtimeTarget, 'frontend');
    assert.equal(result.bundle.singleFile, true);
    assert.equal(result.bundle.minified, true);
    assert.equal(result.bundle.javascript, 'app.js');
    assert.equal(result.bundle.stylesheet, 'app.css');

    const output = resolve(cwd, 'dist');
    const html = await readFile(resolve(output, 'index.html'), 'utf8');
    const code = await readFile(resolve(output, 'app.js'), 'utf8');
    const css = await readFile(resolve(output, 'app.css'), 'utf8');
    assert.match(html, /My product/);
    assert.match(html, /\.\/app\.js/);
    assert.match(html, /\.\/app\.css/);
    assert.match(code, /NGN /);
    assert.doesNotMatch(code, /from\s*["'](?:tiny-format|@vundeka\/frontend|\.\.\/packages\/)/);
    assert.doesNotMatch(code, /function formatMoney\s*\(/);
    assert.match(css, /\.vdk-button/);
    assert.match(css, /\.tiny-format/);
    assert.match(css, /\.tiny-theme/);
    assert.doesNotMatch(css, /@import/);
    assert.match(css, /user-select/);
    assert.ok(result.bundle.files.includes('app.js'));
    assert.ok(result.bundle.files.includes('app.js.map'));
    const sourceMap = JSON.parse(await readFile(resolve(output, 'app.js.map'), 'utf8'));
    assert.equal(sourceMap.version, 3);
    assert.ok(Array.isArray(sourceMap.sources) && sourceMap.sources.length > 0);
    assert.ok(typeof sourceMap.mappings === 'string' && sourceMap.mappings.length > 0);
    assert.ok(result.bundle.files.includes('app.css'));
    assert.ok(result.bundle.files.some(path => path.startsWith('assets/') && path.endsWith('.svg')));
    assert.ok((await readFile(resolve(output, 'public/assets/mark.svg'), 'utf8')).includes('<svg'));
    assert.ok(!await readdir(output).then(entries => entries.includes('packages')));
    assert.deepEqual(JSON.parse(await readFile(resolve(output, '.vundeka-build.json'), 'utf8')).bundle.singleFile, true);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('repeated builds produce identical JavaScript, CSS and build metadata', async () => {
  const cwd = await createProject();
  try {
    const manifest = await manifestAt(cwd);
    await buildProject({ cwd, input: 'src/main.vdk', manifest });
    const firstCode = await readFile(resolve(cwd, 'dist/app.js'), 'utf8');
    const firstCss = await readFile(resolve(cwd, 'dist/app.css'), 'utf8');
    const firstMarker = await readFile(resolve(cwd, 'dist/.vundeka-build.json'), 'utf8');
    await buildProject({ cwd, input: 'src/main.vdk', manifest });
    assert.equal(await readFile(resolve(cwd, 'dist/app.js'), 'utf8'), firstCode);
    assert.equal(await readFile(resolve(cwd, 'dist/app.css'), 'utf8'), firstCss);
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
    const manifest = await manifestAt(cwd);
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
    await writeFile(resolve(root, 'package.json'), JSON.stringify({ version: '0.10.1-alpha.14' }));
    await writeFile(resolve(root, 'packages/compiler/package.json'), JSON.stringify({ version: '0.10.1-alpha.14' }));
    await writeFile(resolve(root, 'packages/compiler/runtime-compatibility.json'), JSON.stringify({
      schemaVersion: 1,
      compilerVersion: '0.10.1-alpha.14',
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
    assert.equal(result.compilerVersion, '0.10.1-alpha.14');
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
    await writeFile(resolve(root, 'package.json'), JSON.stringify({ version: '0.10.1-alpha.14' }));
    await writeFile(resolve(root, 'packages/compiler/package.json'), JSON.stringify({ version: '0.10.1-alpha.13' }));
    await writeFile(resolve(root, 'packages/compiler/runtime-compatibility.json'), JSON.stringify({
      schemaVersion: 1,
      compilerVersion: '0.10.1-alpha.14',
      targets: { legacy: { package: '@vundeka/ui', version: 'source-managed' } }
    }));
    await assert.rejects(validateRuntimeCompatibility(root, 'legacy'), /compiler version mismatch/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test('build refuses symlinked output parent directories', async t => {
  const cwd = await createProject();
  const external = await mkdtemp(resolve(tmpdir(), 'vundeka-external-output-'));
  t.after(async () => {
    await rm(cwd, { recursive: true, force: true });
    await rm(external, { recursive: true, force: true });
  });
  await symlink(external, resolve(cwd, '.vundeka'));
  await assert.rejects(
    buildProject({
      cwd,
      input: 'src/main.vdk',
      outputDir: '.vundeka/dev-dist',
      manifest: await manifestAt(cwd)
    }),
    /Build output parent directories must be regular project directories/
  );
  assert.deepEqual(await readdir(external), []);
});
