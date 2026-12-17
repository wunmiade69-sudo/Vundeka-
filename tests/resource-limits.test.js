import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { compileProject } from '../packages/compiler/node.js';
import { validateManifest } from '../packages/core/src/manifest.js';

const entry = `import UI from "vundeka/ui"
app ResourceDemo { page Home { text("bounded project") } }
`;

async function createProject(t, source = entry, modules = {}, resourceLimits = undefined) {
  const root = await mkdtemp(resolve(tmpdir(), 'vundeka-resource-limits-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(resolve(root, 'src/components'), { recursive: true });
  const manifest = {
    name: 'resource-demo',
    version: '0.1.0',
    language: 'vundeka',
    entry: 'src/main.vdk',
    ...(resourceLimits ? { resourceLimits } : {})
  };
  await writeFile(resolve(root, 'vundeka.json'), JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(resolve(root, 'src/main.vdk'), source);
  for (const [file, content] of Object.entries(modules)) {
    const target = resolve(root, file);
    await mkdir(resolve(target, '..'), { recursive: true });
    await writeFile(target, content);
  }
  return root;
}

function resourceDiagnostic(result, limitName) {
  assert.equal(result.success, false);
  const item = result.diagnostics.find(diagnostic => diagnostic.diagnosticCode === 'VDKC0013');
  assert.ok(item, JSON.stringify(result.diagnostics));
  assert.match(item.message, new RegExp(limitName));
  assert.equal(result.code, null);
  return item;
}

test('rejects an individual Vundeka source file above maxSourceBytes before parsing', async t => {
  const root = await createProject(t);
  const result = await compileProject(resolve(root, 'src/main.vdk'), {
    rootDir: root,
    resourceLimits: {
      maxSourceBytes: 32,
      maxProjectSourceBytes: 1024
    }
  });
  const item = resourceDiagnostic(result, 'maxSourceBytes');
  assert.equal(item.file, 'src/main.vdk');
});

test('enforces aggregate project source bytes across the unique local module graph', async t => {
  const main = `import UI from "vundeka/ui"
import { Card } from "./components/card.vdk"
app ResourceDemo { page Home { Card() } }
`;
  const card = 'export component Card() { card { text("a shared module") } }\n';
  const root = await createProject(t, main, { 'src/components/card.vdk': card });
  const total = Buffer.byteLength(main, 'utf8') + Buffer.byteLength(card, 'utf8');
  const result = await compileProject(resolve(root, 'src/main.vdk'), {
    rootDir: root,
    resourceLimits: {
      maxSourceBytes: 1024,
      maxProjectSourceBytes: total - 1
    }
  });
  const item = resourceDiagnostic(result, 'maxProjectSourceBytes');
  assert.equal(item.file, 'src/components/card.vdk');
});

test('limits the number of unique project modules, including the entry file', async t => {
  const main = `import UI from "vundeka/ui"
import { First } from "./components/first.vdk"
app ResourceDemo { page Home { First() } }
`;
  const first = `import { Second } from "./second.vdk"
export component First() { Second() }
`;
  const second = 'export component Second() { text("second") }\n';
  const root = await createProject(t, main, {
    'src/components/first.vdk': first,
    'src/components/second.vdk': second
  });
  const result = await compileProject(resolve(root, 'src/main.vdk'), {
    rootDir: root,
    resourceLimits: { maxProjectModules: 2 }
  });
  const item = resourceDiagnostic(result, 'maxProjectModules');
  assert.equal(item.file, 'src/components/second.vdk');
});

test('limits dependency depth independently from total module count', async t => {
  const main = `import UI from "vundeka/ui"
import { First } from "./components/first.vdk"
app ResourceDemo { page Home { First() } }
`;
  const first = `import { Second } from "./second.vdk"
export component First() { Second() }
`;
  const second = 'export component Second() { text("second") }\n';
  const root = await createProject(t, main, {
    'src/components/first.vdk': first,
    'src/components/second.vdk': second
  });
  const result = await compileProject(resolve(root, 'src/main.vdk'), {
    rootDir: root,
    resourceLimits: { maxProjectModules: 8, maxDependencyDepth: 1 }
  });
  const item = resourceDiagnostic(result, 'maxDependencyDepth');
  assert.equal(item.file, 'src/components/second.vdk');
});

test('reads resource budgets from vundeka.json and validates their hard ceilings', async t => {
  const main = `import UI from "vundeka/ui"
import { Card } from "./components/card.vdk"
app ResourceDemo { page Home { Card() } }
`;
  const card = 'export component Card() { text("card") }\n';
  const root = await createProject(t, main, { 'src/components/card.vdk': card }, { maxProjectModules: 1 });
  const result = await compileProject(resolve(root, 'src/main.vdk'), { rootDir: root });
  resourceDiagnostic(result, 'maxProjectModules');

  const valid = validateManifest({
    name: 'resource-demo',
    version: '0.1.0',
    language: 'vundeka',
    entry: 'src/main.vdk',
    resourceLimits: {
      maxSourceBytes: 2_097_152,
      maxProjectSourceBytes: 20_971_520,
      maxProjectModules: 512,
      maxDependencyDepth: 96
    }
  });
  assert.equal(valid.valid, true, valid.errors.join('; '));

  const invalid = validateManifest({
    name: 'resource-demo',
    version: '0.1.0',
    language: 'vundeka',
    entry: 'src/main.vdk',
    resourceLimits: { maxProjectModules: 999_999, unexpectedLimit: 1 }
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.some(message => message.includes('maxProjectModules')));
  assert.ok(invalid.errors.some(message => message.includes('unexpectedLimit')));
});

test('rejects project source totals smaller than the per-file source limit', () => {
  const result = validateManifest({
    name: 'resource-demo',
    version: '0.1.0',
    language: 'vundeka',
    entry: 'src/main.vdk',
    resourceLimits: { maxSourceBytes: 2_000_000, maxProjectSourceBytes: 1_000_000 }
  });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(message => message.includes('must be greater than or equal to')));
});

test('rejects runtime resource overrides above the compiler hard ceiling', async t => {
  const root = await createProject(t);
  const result = await compileProject(resolve(root, 'src/main.vdk'), {
    rootDir: root,
    resourceLimits: { maxProjectModules: 9000 }
  });
  resourceDiagnostic(result, 'maxProjectModules');
  assert.match(result.diagnostics.find(item => item.diagnosticCode === 'VDKC0013').message, /between 1 and 4096/);
});
