import test from 'node:test';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { compileProject } from '../packages/compiler/node.js';
import { parse } from '../packages/compiler/index.js';

async function project(t) {
  const root = await mkdtemp(join(tmpdir(), 'vundeka-modules-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'src/components'), { recursive: true });
  return root;
}

async function write(root, file, content) {
  const target = join(root, file);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content);
  return target;
}

const appSource = (imports, body = 'ProductCard("Vundeka", "Build clearly")') => `import UI from "vundeka/ui"\n${imports}\napp ModuleDemo { page Home { ${body} } }\n`;

test('parser supports named imports with aliases while preserving legacy default imports', () => {
  const ast = parse(`import UI from "vundeka/ui"\nimport { ProductCard, PriceTag as Tag } from "./catalog.vdk"\napp Demo { page Home { text("ok") } }`);
  assert.equal(ast.imports[0].local, 'UI');
  assert.deepEqual(ast.imports[1].specifiers, [
    { imported: 'ProductCard', local: 'ProductCard' },
    { imported: 'PriceTag', local: 'Tag' }
  ]);
  assert.equal(ast.imports[1].source, './catalog.vdk');

  const combined = parse(`import UI from "vundeka/ui"
import tools, { format as formatValue } from "tiny-format"
app Demo { page Home { text("ok") } }`);
  assert.deepEqual(combined.imports[1].specifiers, [
    { imported: 'default', local: 'tools' },
    { imported: 'format', local: 'formatValue' }
  ]);
});

test('compiler resolves and flattens reusable exported components from local modules', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', appSource('import { ProductCard, PriceTag as Tag } from "./components/catalog"', 'ProductCard("Vundeka", "Build clearly") Tag("Ready")'));
  await write(root, 'src/components/catalog.vdk', `export component ProductCard(title, detail) { card { heading(title) text(detail) PriceTag("Featured") } }\nexport component PriceTag(label) { badge(label) }`);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.modules, ['src/components/catalog.vdk']);
  assert.match(result.code, /function Vdk[a-f0-9]{8}ProductCard/);
  assert.match(result.code, /function Vdk[a-f0-9]{8}PriceTag/);
  assert.match(result.code, /h\(Vdk[a-f0-9]{8}ProductCard/);
  assert.match(result.code, /h\(Vdk[a-f0-9]{8}PriceTag/);
});

test('project compiler uses in-memory source overrides for unsaved root and imported modules', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', appSource('import { ProductCard } from "./components/catalog"', 'ProductCard("Saved", "Old content")'));
  const component = await write(root, 'src/components/catalog.vdk', 'export component ProductCard(title, detail) { card { heading(title) text(detail) } }');
  await write(root, 'vundeka.json', JSON.stringify({
    name: 'module-demo',
    version: '0.1.0',
    language: 'vundeka',
    entry: 'src/main.vdk'
  }));

  const unsavedEntry = appSource('import { ProductCard } from "./components/catalog"', 'ProductCard("Unsaved", "Editor buffer content")');
  const unsavedComponent = 'export component ProductCard(title, detail) { card { heading(title) text(detail) badge("Unsaved module") } }';
  const result = await compileProject(entry, {
    rootDir: root,
    sourceOverrides: new Map([
      [entry, unsavedEntry],
      [component, unsavedComponent]
    ])
  });

  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /Unsaved/);
  assert.match(result.code, /Editor buffer content/);
  assert.match(result.code, /Unsaved module/);
  assert.doesNotMatch(result.code, /Old content/);
});

test('project compiler rejects invalid and out-of-root source override paths', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', appSource('', 'text("hello")'));
  const outsideRoot = await mkdtemp(join(tmpdir(), 'vundeka-outside-'));
  t.after(() => rm(outsideRoot, { recursive: true, force: true }));
  const outsideFile = await write(outsideRoot, 'outside.vdk', 'component Outside() { text("no") }');

  const relative = await compileProject(entry, {
    rootDir: root,
    sourceOverrides: new Map([['src/main.vdk', appSource('', 'text("unsafe")')]])
  });
  assert.equal(relative.success, false);
  assert.match(relative.diagnostics[0].message, /absolute file paths/);

  const outside = await compileProject(entry, {
    rootDir: root,
    sourceOverrides: new Map([[outsideFile, 'component Outside() { text("unsafe") }']])
  });
  assert.equal(outside.success, false);
  assert.match(outside.diagnostics[0].message, /inside the configured project root/);

  const missing = await compileProject(entry, {
    rootDir: root,
    sourceOverrides: new Map([[join(root, 'src/missing.vdk'), 'component Missing() { text("unsafe") }']])
  });
  assert.equal(missing.success, false);
  assert.match(missing.diagnostics[0].message, /existing project source file/);
});

test('compiler resolves nested module dependencies and aliases across the graph', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', appSource('import { Panel as ProductCard } from "./components/panel.vdk"', 'ProductCard("Nested example")'));
  await write(root, 'src/components/panel.vdk', `import { Tag } from "./tag"\nexport component Panel(title) { card { heading(title) Tag("Nested module") } }`);
  await write(root, 'src/components/tag.vdk', `export component Tag(label) { badge(label) }`);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(new Set(result.modules), new Set(['src/components/panel.vdk', 'src/components/tag.vdk']));
  assert.deepEqual(result.moduleGraph, {
    'src/components/panel.vdk': ['src/components/tag.vdk'],
    'src/components/tag.vdk': [],
    'src/main.vdk': ['src/components/panel.vdk']
  });
  assert.match(result.code, /function Vdk[a-f0-9]{8}Panel/);
  assert.match(result.code, /function Vdk[a-f0-9]{8}Tag/);
});

test('compiler reports unresolved modules and missing exports with stable diagnostics', async t => {
  const root = await project(t);
  const missingFile = await write(root, 'src/missing.vdk', appSource('import { Card } from "./components/not-found"'));
  const missingFileResult = await compileProject(missingFile, { rootDir: root });
  assert.equal(missingFileResult.success, false);
  assert.equal(missingFileResult.diagnostics[0].code, 'PAXI3005');

  const missingExport = await write(root, 'src/not-exported.vdk', appSource('import { Card } from "./components/catalog"'));
  await write(root, 'src/components/catalog.vdk', `component Card() { card { text("private") } }`);
  const missingExportResult = await compileProject(missingExport, { rootDir: root });
  assert.equal(missingExportResult.success, false);
  assert.equal(missingExportResult.diagnostics[0].code, 'PAXI3011');
});

test('compiler detects circular module dependencies', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', appSource('import { First } from "./components/first.vdk"'));
  await write(root, 'src/components/first.vdk', `import { Second } from "./second.vdk"\nexport component First() { Second() }`);
  await write(root, 'src/components/second.vdk', `import { First } from "./first.vdk"\nexport component Second() { First() }`);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, false);
  assert.equal(result.diagnostics[0].code, 'PAXI3006');
  assert.match(result.diagnostics[0].message, /Circular module dependency/);
});

test('compiler rejects imports that escape the configured project root', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', appSource('import { Outside } from "../../outside.vdk"'));
  await write(join(root, '..'), 'outside.vdk', `export component Outside() { text("outside") }`);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, false);
  assert.equal(result.diagnostics[0].code, 'PAXI3004');
});

test('compiler rejects default imports from Vundeka source modules', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', appSource('import Catalog from "./components/catalog.vdk"'));
  await write(root, 'src/components/catalog.vdk', `export component Card() { card { text("x") } }`);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, false);
  assert.equal(result.diagnostics[0].code, 'PAXI3009');
});


test('compiler reports semantic errors against the imported source file', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', appSource('import { BrokenCard } from "./components/broken.vdk"'));
  await write(root, 'src/components/broken.vdk', `export component BrokenCard() { unknownWidget() }`);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item => item.code === 'PAXI2007' && item.file === 'src/components/broken.vdk'));
});

test('compiler rejects lowercase aliases and collisions with local component names', async t => {
  const root = await project(t);
  await write(root, 'src/components/catalog.vdk', `export component Card() { card { text("x") } }`);
  const badAlias = await write(root, 'src/alias.vdk', appSource('import { Card as card } from "./components/catalog.vdk"'));
  const aliasResult = await compileProject(badAlias, { rootDir: root });
  assert.equal(aliasResult.diagnostics[0].code, 'PAXI3013');

  const collision = await write(root, 'src/collision.vdk', `import UI from "vundeka/ui"
import { Card } from "./components/catalog.vdk"
component Card() { text("local") }
app Demo { page Home { Card() } }`);
  const collisionResult = await compileProject(collision, { rootDir: root });
  assert.equal(collisionResult.diagnostics[0].code, 'PAXI3010');
});

test('compiler keeps legacy .paxi source modules working', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', appSource('import { LegacyCard } from "./components/legacy.paxi"', 'LegacyCard()'));
  await write(root, 'src/components/legacy.paxi', `export component LegacyCard() { card { text("Legacy source remains supported") } }`);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.modules, ['src/components/legacy.paxi']);
});

test('compiler identifies a dependency back to the application entry as a cycle', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', appSource('import { Panel } from "./components/panel.vdk"'));
  await write(root, 'src/components/panel.vdk', `import { MainPage } from "../main.vdk"
export component Panel() { MainPage() }`);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, false);
  assert.equal(result.diagnostics[0].code, 'PAXI3006');
});

test('compiler rejects non-relative and non-source imports', async t => {
  const root = await project(t);
  const packageImport = await write(root, 'src/package-import.vdk', appSource('import { Card } from "@vendor/catalog"'));
  const packageResult = await compileProject(packageImport, { rootDir: root });
  assert.equal(packageResult.diagnostics[0].code, 'PAXI3017');

  const jsImport = await write(root, 'src/javascript-import.vdk', appSource('import { Card } from "./components/catalog.js"'));
  const jsResult = await compileProject(jsImport, { rootDir: root });
  assert.equal(jsResult.diagnostics[0].code, 'PAXI3003');
});


test('CLI reads the vundeka.json entry when check is run without a source argument', async t => {
  const root = await project(t);
  await write(root, 'vundeka.json', JSON.stringify({ name: 'module-demo', version: '0.1.0', language: 'vundeka', entry: 'src/main.vdk' }));
  await write(root, 'src/main.vdk', appSource('import { Card } from "./components/card.vdk"', 'Card()'));
  await write(root, 'src/components/card.vdk', `export component Card() { card { text("Manifest entry works") } }`);
  const cli = resolve(dirname(new URL(import.meta.url).pathname), '../packages/cli/index.mjs');
  const result = spawnSync(process.execPath, [cli, 'check'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Vundeka check passed: src\/main.vdk/);

  const build = spawnSync(process.execPath, [cli, 'build', '--out', 'dist'], { cwd: root, encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  const syntax = spawnSync(process.execPath, ['--check', join(root, 'dist/app.js')], { encoding: 'utf8' });
  assert.equal(syntax.status, 0, syntax.stderr);
});

test('compiler resolves declared npm default and named JavaScript imports', async t => {
  const root = await project(t);
  await write(root, 'package.json', JSON.stringify({
    name: 'npm-import-demo',
    dependencies: { 'tiny-format': '1.0.0', '@demo/math': '1.0.0' }
  }));
  await write(root, 'node_modules/tiny-format/package.json', JSON.stringify({
    name: 'tiny-format',
    version: '1.0.0',
    type: 'module',
    exports: './index.js'
  }));
  await write(root, 'node_modules/tiny-format/index.js', [
    'const tools = { formatMoney(value) { return String(value); } };',
    'export default tools;',
    'export function formatCurrency(value) { return String(value); }'
  ].join('\n'));
  await write(root, 'node_modules/@demo/math/package.json', JSON.stringify({
    name: '@demo/math',
    version: '1.0.0',
    type: 'module',
    exports: './index.js'
  }));
  await write(root, 'node_modules/@demo/math/index.js', 'export function double(value) { return value * 2; }');
  const entrySource = [
    'import UI from "vundeka/ui"',
    'import formatMoney, { formatCurrency as formatAmount } from "tiny-format"',
    'import { double } from "@demo/math"',
    'app NpmImportDemo { page Home { text(formatMoney.formatMoney(12)) text(formatAmount(34)) text(double(5)) } }'
  ].join('\n');
  const entry = await write(root, 'src/main.vdk', entrySource);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /import VdkRootformatMoney from "tiny-format"/);
  assert.match(result.code, /import \{ formatCurrency as VdkRootformatAmount \} from "tiny-format"/);
  assert.match(result.code, /VdkRootformatMoney\?\.formatMoney\(12\)/);
  assert.match(result.code, /VdkRootformatAmount\(34\)/);
  assert.match(result.code, /from "@demo\/math"/);
  assert.match(result.code, /VdkRootdouble\(5\)/);
});

test('compiler rejects Node built-ins in browser-targeted npm imports', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', `import UI from "vundeka/ui"
import { readFileSync } from "node:fs"
app BrowserBuiltinDemo { page Home { text(readFileSync("secret.txt")) } }`);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item => item.code === 'PAXI3021' && /Node.js built-in/.test(item.message)));
});

test('compiler rejects undeclared npm imports with an actionable diagnostic', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', `import formatMoney from "not-installed"
import UI from "vundeka/ui"
app MissingNpmDemo { page Home { text(formatMoney(12)) } }`);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item => item.code === 'PAXI3020' && /package.json/.test(item.message)));
});

test('compiler output is deterministic across repeated module graph builds', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', appSource('import { Card } from "./components/card.vdk"', 'Card("Deterministic")'));
  await write(root, 'src/components/card.vdk', 'export component Card(label) { card { heading(label) } }');
  const first = await compileProject(entry, { rootDir: root });
  const second = await compileProject(entry, { rootDir: root });
  assert.equal(first.success, true, JSON.stringify(first.diagnostics));
  assert.equal(second.success, true, JSON.stringify(second.diagnostics));
  assert.equal(first.code, second.code);
});

test('compiler rejects symlinked modules that resolve outside the project root', async t => {
  const root = await project(t);
  const outside = await mkdtemp(join(tmpdir(), 'vundeka-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const outsideModule = await write(outside, 'secret.vdk', 'export component Secret() { text("outside") }');
  await symlink(outsideModule, join(root, 'src/components/escape.vdk'));
  const entry = await write(root, 'src/main.vdk', appSource('import { Secret } from "./components/escape.vdk"', 'Secret()'));
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, false);
  assert.equal(result.diagnostics[0].code, 'PAXI3004');
});

test('compiler imports standard-library functions from stable submodule paths and supports calls', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', appSource(
    'import { formatCurrency, clamp } from "@vundeka/std/number"',
    'text(formatCurrency(clamp(price, 0, 5000), "NGN"))'
  ).replace('app ModuleDemo', 'app ModuleDemo').replace('page Home {', 'state price = 1200 page Home {'));
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /import \{ formatCurrency as VdkRootformatCurrency \} from "\/packages\/std\/number\.js"/);
  assert.match(result.code, /import \{ clamp as VdkRootclamp \} from "\/packages\/std\/number\.js"/);
  assert.match(result.code, /VdkRootformatCurrency\(VdkRootclamp\(__vdkState/);
});

test('compiler imports standard-library namespace exports from the package root', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', appSource(
    'import { number, string } from "@vundeka/std"',
    'text(string.capitalize(number.formatCurrency(1250, "NGN")))'
  ));
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /import \{ number as VdkRootnumber \} from "\/packages\/std\/index\.js"/);
  assert.match(result.code, /VdkRootstring\?\.capitalize\(VdkRootnumber\?\.formatCurrency\(1250, "NGN"\)\)/);
});

test('compiler resolves local exported functions and constants including nested standard-library imports', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', appSource(
    'import { formatPrice, DEFAULT_CURRENCY } from "./lib/money.vdk"',
    'text(formatPrice(price, DEFAULT_CURRENCY))'
  ).replace('page Home {', 'state price = 1200 page Home {'));
  await write(root, 'src/lib/money.vdk', `import { formatCurrency } from "@vundeka/std/number"\nexport const DEFAULT_CURRENCY = "NGN"\nexport function formatPrice(value, currency) { return formatCurrency(value, currency) }`);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.modules, ['src/lib/money.vdk']);
  assert.match(result.code, /const Vdk[a-f0-9]{8}DEFAULT_CURRENCY = "NGN"/);
  assert.match(result.code, /function Vdk[a-f0-9]{8}formatPrice\(value, currency\)/);
  assert.match(result.code, /formatCurrency/);
  assert.match(result.code, /Vdk[a-f0-9]{8}formatPrice\(__vdkState/);
});

test('compiler rejects private local value exports, unknown std subpaths and calling non-functions', async t => {
  const root = await project(t);
  await write(root, 'src/lib/private.vdk', `const secret = "hidden"\nexport const visible = "shown"`);
  const privateEntry = await write(root, 'src/private.vdk', appSource('import { secret } from "./lib/private.vdk"'));
  const privateResult = await compileProject(privateEntry, { rootDir: root });
  assert.equal(privateResult.diagnostics[0].code, 'PAXI3011');

  const badStdEntry = await write(root, 'src/bad-std.vdk', appSource('import { nope } from "@vundeka/std/not-real"'));
  const badStdResult = await compileProject(badStdEntry, { rootDir: root });
  assert.equal(badStdResult.diagnostics[0].code, 'PAXI3015');

  const nonCallableEntry = await write(root, 'src/not-callable.vdk', appSource('import { number } from "@vundeka/std"', 'text(number(10))'));
  const nonCallableResult = await compileProject(nonCallableEntry, { rootDir: root });
  assert.ok(nonCallableResult.diagnostics.some(item => item.code === 'PAXI2086'));
});

test('compiler rejects malformed and duplicate function/value declarations', async t => {
  const root = await project(t);
  const duplicateEntry = await write(root, 'src/main.vdk', appSource('import { formatter } from "./lib/values.vdk"'));
  await write(root, 'src/lib/values.vdk', `export function formatter(value) { return value }\nexport const formatter = "duplicate"`);
  const duplicateResult = await compileProject(duplicateEntry, { rootDir: root });
  assert.equal(duplicateResult.success, false);
  assert.equal(duplicateResult.diagnostics[0].code, 'PAXI3007');

  const malformedEntry = await write(root, 'src/malformed.vdk', `import UI from "vundeka/ui"\nexport function broken(value) { value }\napp Bad { page Home { text("bad") } }`);
  const malformedResult = await compileProject(malformedEntry, { rootDir: root });
  assert.equal(malformedResult.success, false);
  assert.ok(malformedResult.diagnostics.some(item => item.code === 'PAXI1002'));
});


test('compiler validates standard-library namespace members and argument counts', async t => {
  const root = await project(t);
  const unknownMember = await write(root, 'src/unknown-member.vdk', appSource('import { number } from "@vundeka/std"', 'text(number.notARealFunction(10))'));
  const unknownMemberResult = await compileProject(unknownMember, { rootDir: root });
  assert.ok(unknownMemberResult.diagnostics.some(item => item.code === 'PAXI2088'));

  const wrongArity = await write(root, 'src/wrong-arity.vdk', appSource('import { clamp } from "@vundeka/std/number"', 'text(clamp(10, 0))'));
  const wrongArityResult = await compileProject(wrongArity, { rootDir: root });
  assert.ok(wrongArityResult.diagnostics.some(item => item.code === 'PAXI2089'));
});


test('compiler links functions and constants imported through nested local modules', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', appSource(
    'import { displayMessage, DEFAULT_MESSAGE } from "./lib/presentation.vdk"',
    'text(displayMessage(DEFAULT_MESSAGE))'
  ));
  await write(root, 'src/lib/presentation.vdk', `import { decorate, PREFIX } from "./shared.vdk"\nexport const DEFAULT_MESSAGE = PREFIX\nexport function displayMessage(value) { return decorate(value) }`);
  await write(root, 'src/lib/shared.vdk', `import { capitalize } from "@vundeka/std/string"\nexport const PREFIX = "Vundeka"\nexport function decorate(value) { return capitalize(value) }`);

  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(new Set(result.modules), new Set(['src/lib/presentation.vdk', 'src/lib/shared.vdk']));
  assert.match(result.code, /function Vdk[a-f0-9]{8}decorate\(value\) \{ return Vdk[a-f0-9]{8}Importcapitalize\(value\); \}/);
  assert.match(result.code, /function Vdk[a-f0-9]{8}displayMessage\(value\) \{ return Vdk[a-f0-9]{8}decorate\(value\); \}/);
  assert.doesNotMatch(result.code, /Importdecorate|ImportPREFIX/);
});

test('compiler preserves lexical parameters that shadow imported function names', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', appSource(
    'import { echo, Label } from "./lib/presentation.vdk"',
    'text(echo("local")) Label("component parameter")'
  ));
  await write(root, 'src/lib/presentation.vdk', `import { capitalize as label } from "@vundeka/std/string"\nexport function echo(label) { return label }\nexport component Label(label) { text(label) }`);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  const fn = result.code.match(/function Vdk[a-f0-9]{8}echo\(label\) \{ return label; \}/);
  assert.ok(fn, result.code);
  assert.match(result.code, /function Vdk[a-f0-9]{8}Label\(\{ label, children = \[\] \} = \{\}\) \{ return UI\.fragment\(UI\.text\(label\)/);
});


test('compiler rejects constant initializers that reference later constants', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', `import UI from "vundeka/ui"\nconst FIRST = SECOND\nconst SECOND = "ready"\napp Constants { page Home { text(FIRST) } }`);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item => item.code === 'PAXI2090'));
});

test('compiler imports curated Auth, Data, Supabase and Config APIs and supports async invoke handlers', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', `import UI from "vundeka/ui"
import { createAuthClient } from "@vundeka/auth"
import { createDataClient } from "@vundeka/data"
import { createSupabaseAuthProvider, createSupabaseAdapter } from "@vundeka/supabase"
import { getAuthProvider, getDataAdapter, getPublicEnv } from "@vundeka/config"
const auth = createAuthClient(getAuthProvider())
const data = createDataClient(getDataAdapter())
const products = data.table("products")
const apiUrl = getPublicEnv("API_BASE_URL")
app AuthDataDemo {
  state session = null
  state productsResult = null
  state authError = ""
  state dataError = ""
  page Home {
    column {
      heading("Auth and data", level: 1)
      text(apiUrl)
      button("Load session") { onClick { invoke(session, auth.getSession(), authError) } }
      button("Load products") { onClick { invoke(productsResult, products.select(), dataError) } }
      text(authError)
      text(dataError)
    }
  }
}`);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /from "\/packages\/auth\/index\.js"/);
  assert.match(result.code, /from "\/packages\/data\/index\.js"/);
  assert.match(result.code, /from "\/packages\/supabase\/index\.js"/);
  assert.match(result.code, /from "\/packages\/config\/index\.js"/);
  assert.match(result.code, /await auth\?\.getSession\(\)/);
  assert.match(result.code, /await products\?\.select\(\)/);
  assert.match(result.code, /productsResult/);
});

test('compiler rejects unknown methods on imported Auth and Data objects', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', `import UI from "vundeka/ui"
import { createAuthClient } from "@vundeka/auth"
import { getAuthProvider } from "@vundeka/config"
const auth = createAuthClient(getAuthProvider())
app InvalidApi { page Home { button("Bad") { onClick { invoke(result, auth.deleteAll()) } } } state result = null }`);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item => item.code === 'PAXI2088'));
});

test('invoke requires a declared result state and a callable imported operation', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', `import UI from "vundeka/ui"
import { getPublicEnv } from "@vundeka/config"
app InvokeInvalid { page Home { button("Bad") { onClick { invoke(missing, getPublicEnv("API_URL")) } } } }`);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item => ['PAXI2057', 'PAXI2028'].includes(item.code)));
});


test('CLI build loads a project-local env file and emits only manifest allow-listed values', async t => {
  const root = await project(t);
  await write(root, 'vundeka.json', JSON.stringify({
    name: 'module-demo', version: '0.7.1-alpha.1', language: 'vundeka', entry: 'src/main.vdk',
    publicEnv: { API_BASE_URL: 'VUNDEKA_API_BASE_URL', SUPABASE_PUBLISHABLE_KEY: 'SUPABASE_PUBLISHABLE_KEY' }
  }));
  await write(root, 'src/main.vdk', `import UI from "vundeka/ui"
import { getPublicEnv } from "@vundeka/config"
const apiUrl = getPublicEnv("API_BASE_URL")
app ConfigDemo { page Home { text(apiUrl) } }`);
  await write(root, '.env.production', 'VUNDEKA_API_BASE_URL=https://api.example.test\nSUPABASE_PUBLISHABLE_KEY=sb_publishable_example\nDATABASE_PASSWORD=never-emit-this\n');
  const cli = resolve(dirname(new URL(import.meta.url).pathname), '../packages/cli/index.mjs');
  const build = spawnSync(process.execPath, [cli, 'build', '--out', 'dist', '--vundeka-env-file', '.env.production'], { cwd: root, encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  assert.match(build.stdout, /allow-listed public config value/);
  const { readFile } = await import('node:fs/promises');
  const output = await readFile(join(root, 'dist/app.js'), 'utf8');
  assert.match(output, /https:\/\/api\.example\.test/);
  assert.match(output, /sb_publishable_example/);
  assert.doesNotMatch(output, /from\s+["'](?:\.\.\/packages\/|@vundeka\/)/);
  assert.doesNotMatch(output, /never-emit-this|DATABASE_PASSWORD/);
  const syntax = spawnSync(process.execPath, ['--check', join(root, 'dist/app.js')], { encoding: 'utf8' });
  assert.equal(syntax.status, 0, syntax.stderr);
});

test('CLI refuses env files outside the project and missing public values', async t => {
  const root = await project(t);
  await write(root, 'vundeka.json', JSON.stringify({
    name: 'module-demo', version: '0.7.1-alpha.1', language: 'vundeka', entry: 'src/main.vdk',
    publicEnv: { API_BASE_URL: 'VUNDEKA_API_BASE_URL' }
  }));
  await write(root, 'src/main.vdk', `import UI from "vundeka/ui"
app ConfigDemo { page Home { text("Config") } }`);
  const cli = resolve(dirname(new URL(import.meta.url).pathname), '../packages/cli/index.mjs');
  const outside = spawnSync(process.execPath, [cli, 'build', '--vundeka-env-file', '../outside.env'], { cwd: root, encoding: 'utf8' });
  assert.notEqual(outside.status, 0);
  assert.match(outside.stderr, /project-relative/);
  const missing = spawnSync(process.execPath, [cli, 'build'], { cwd: root, encoding: 'utf8', env: { ...process.env, VUNDEKA_API_BASE_URL: '' } });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /not set/);
});

test('new .vdk projects compile against the source-first frontend renderer by default', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', `import UI from "vundeka/ui"
app FrontendIntegration {
  state count = 0
  page Home("/") {
    column {
      text(count)
      button("Add") { onClick { increment(count) } }
    }
  }
}`);
  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.equal(result.runtimeTarget, 'frontend');
  assert.match(result.code, /import \{ createCompilerRuntime, createDOMRenderer, h \} from "@vundeka\/frontend"/);
  assert.match(result.code, /const \{ UI \} = createCompilerRuntime\(\)/);
  assert.match(result.code, /__paxiRenderer\.mount\(\{ component: __paxiRoot, root: __paxiTarget \}\)/);
  assert.match(result.code, /__paxiView\.update\(\{\}\)/);
  assert.match(result.code, /__paxiView\?\.dispose\(\)/);
  assert.doesNotMatch(result.code, /import \{ UI, h, render \}/);
});

test('legacy .paxi applications keep the historical UI runtime while .vdk projects can explicitly opt out', async t => {
  const root = await project(t);
  const legacyEntry = await write(root, 'src/legacy.paxi', `import UI from "paxi/ui"\napp Legacy { page Home { text("Compatible") } }`);
  const legacy = await compileProject(legacyEntry, { rootDir: root });
  assert.equal(legacy.success, true, JSON.stringify(legacy.diagnostics));
  assert.equal(legacy.runtimeTarget, 'legacy');
  assert.match(legacy.code, /import \{ UI, h, render \} from "\/packages\/ui\/index\.js"/);

  const modernEntry = await write(root, 'src/override.vdk', `import UI from "vundeka/ui"\napp Override { page Home { text("Legacy target") } }`);
  await writeFile(join(root, 'vundeka.json'), JSON.stringify({
    name: 'runtime-override', version: '0.1.0', language: 'vundeka',
    entry: 'src/override.vdk', dependencies: {},
    runtime: { target: 'legacy', import: '/packages/ui/index.js' }
  }, null, 2));
  const override = await compileProject(modernEntry, { rootDir: root });
  assert.equal(override.success, true, JSON.stringify(override.diagnostics));
  assert.equal(override.runtimeTarget, 'legacy');
  assert.match(override.code, /import \{ UI, h, render \} from "\/packages\/ui\/index\.js"/);
});
