import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile, parseWithDiagnostics, tokenize, tokenizeWithDiagnostics } from '../packages/compiler/index.js';
import { compileProject } from '../packages/compiler/node.js';

const cli = resolve(dirname(fileURLToPath(import.meta.url)), '../packages/cli/index.mjs');

async function project(t) {
  const root = await mkdtemp(join(tmpdir(), 'vundeka-diagnostics-'));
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

const validImport = 'import UI from "vundeka/ui"';

test('lexer errors include a stable VDKC code, legacy code and exact source span', () => {
  const source = `${validImport}
app Broken { page Home { text("before") @ } }`;
  const result = compile(source, { fileName: 'src/main.vdk' });
  assert.equal(result.success, false);

  const item = result.diagnostics[0];
  assert.equal(item.code, 'PAXI1001');
  assert.equal(item.legacyCode, 'PAXI1001');
  assert.equal(item.diagnosticCode, 'VDKC0001');
  assert.equal(item.diagnostic.code, 'VDKC0001');
  assert.equal(item.diagnostic.source.name, 'src/main.vdk');
  assert.equal(source.slice(item.diagnostic.range.start, item.diagnostic.range.end), '@');
  assert.deepEqual(item.diagnostic.location.start, {
    offset: source.indexOf('@'),
    line: 2,
    column: source.split('\n')[1].indexOf('@') + 1
  });
});

test('parser errors use the expected-token diagnostic and preserve legacy syntax codes', () => {
  const source = `${validImport}
app Broken { page Home { text("unfinished") }`;
  const result = compile(source, { fileName: 'src/parser-error.vdk' });
  assert.equal(result.success, false);

  const item = result.diagnostics[0];
  assert.equal(item.code, 'PAXI1002');
  assert.equal(item.diagnosticCode, 'VDKC0002');
  assert.equal(item.diagnostic.code, 'VDKC0002');
  assert.equal(item.file, 'src/parser-error.vdk');
  assert.equal(item.diagnostic.source.name, 'src/parser-error.vdk');
  assert.ok(item.diagnostic.range.start <= source.length);
  assert.ok(item.diagnostic.range.end <= source.length);
});

test('semantic unknown-identifier diagnostics point at the unknown identifier', () => {
  const source = `${validImport}
app Broken { page Home { text(customerNmae) } }`;
  const result = compile(source, { fileName: 'src/semantic-error.vdk' });
  assert.equal(result.success, false);

  const item = result.diagnostics.find(diagnostic => diagnostic.legacyCode === 'PAXI2028');
  assert.ok(item, JSON.stringify(result.diagnostics));
  assert.equal(item.code, 'PAXI2028');
  assert.equal(item.diagnosticCode, 'VDKC0004');
  assert.equal(item.diagnostic.code, 'VDKC0004');
  assert.equal(item.file, 'src/semantic-error.vdk');
  assert.equal(source.slice(item.diagnostic.range.start, item.diagnostic.range.end), 'customerNmae');
  assert.equal(item.diagnostic.location.start.line, 2);
});

test('duplicate declaration diagnostics map to VDKC0005', () => {
  const source = `${validImport}
app Duplicate {
  state count = 0
  state count = 1
  page Home { text("duplicate state") }
}`;
  const result = compile(source, { fileName: 'src/duplicate.vdk' });
  const item = result.diagnostics.find(diagnostic => diagnostic.legacyCode === 'PAXI2026');
  assert.ok(item, JSON.stringify(result.diagnostics));
  assert.equal(item.diagnosticCode, 'VDKC0005');
  assert.equal(item.diagnostic.code, 'VDKC0005');
  assert.equal(item.diagnostic.source.name, 'src/duplicate.vdk');
});

test('module resolution and missing export failures use dedicated stable diagnostic codes', async t => {
  const root = await project(t);
  const missingModule = await write(root, 'src/main.vdk', `${validImport}
import { Card } from "./components/missing.vdk"
app MissingModule { page Home { text("missing") } }
`);
  const missingModuleResult = await compileProject(missingModule, { rootDir: root });
  const unresolved = missingModuleResult.diagnostics[0];
  assert.equal(unresolved.code, 'PAXI3005');
  assert.equal(unresolved.diagnosticCode, 'VDKC0006');
  assert.equal(unresolved.diagnostic.code, 'VDKC0006');
  assert.equal(unresolved.file, 'src/main.vdk');
  assert.equal(unresolved.diagnostic.source.name, 'src/main.vdk');

  await write(root, 'src/components/private.vdk', 'component Card() { card { text("private") } }');
  const missingExport = await write(root, 'src/missing-export.vdk', `${validImport}
import { Card } from "./components/private.vdk"
app MissingExport { page Home { text("missing export") } }
`);
  const missingExportResult = await compileProject(missingExport, { rootDir: root });
  const missing = missingExportResult.diagnostics[0];
  assert.equal(missing.code, 'PAXI3011');
  assert.equal(missing.diagnosticCode, 'VDKC0007');
  assert.equal(missing.diagnostic.code, 'VDKC0007');
  assert.equal(missing.file, 'src/missing-export.vdk');
  assert.equal(missing.diagnostic.source.name, 'src/missing-export.vdk');
});

test('CLI renders stable VDKC codes, source excerpts, carets and legacy codes', async t => {
  const root = await project(t);
  await write(root, 'src/main.vdk', `${validImport}
app Broken { page Home { text(missingValue) } }
`);
  const result = spawnSync(process.execPath, [cli, 'check', 'src/main.vdk'], {
    cwd: root,
    encoding: 'utf8'
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /error\[VDKC0004\]/);
  assert.match(result.stderr, /src\/main\.vdk:2:/);
  assert.match(result.stderr, /text\(missingValue\)/);
  assert.match(result.stderr, /\^/);
  assert.match(result.stderr, /legacy code: PAXI2028/);
});


test('parser recovery reports multiple syntax errors and retains later valid pages', () => {
  const source = `import UI from "vundeka/ui"
app Recoverable {
  page BrokenOne { text(, "first syntax error") }
  page BrokenTwo { text(, "second syntax error") }
  page Good { text(missingFromGoodPage) }
}`;
  const parsed = parseWithDiagnostics(source, { fileName: 'src/recoverable.vdk' });

  assert.equal(parsed.success, false);
  assert.equal(parsed.diagnostics.length, 2);
  assert.ok(parsed.diagnostics.every(item => item.diagnosticCode === 'VDKC0003'));
  assert.ok(parsed.diagnostics.every(item => item.file === 'src/recoverable.vdk'));
  assert.deepEqual(parsed.ast.app.pages.map(page => page.name), ['BrokenOne', 'BrokenTwo', 'Good']);

  const result = compile(source, { fileName: 'src/recoverable.vdk' });
  assert.equal(result.success, false);
  assert.equal(result.code, null);
  assert.equal(result.diagnostics.filter(item => item.diagnosticCode === 'VDKC0003').length, 2);
  assert.ok(result.diagnostics.some(item =>
    item.diagnosticCode === 'VDKC0004' && item.message.includes('missingFromGoodPage')
  ), JSON.stringify(result.diagnostics));
  assert.deepEqual(result.ast.app.pages.map(page => page.name), ['BrokenOne', 'BrokenTwo', 'Good']);
});

test('project compiler recovers the entry source and CLI prints every recovered diagnostic', async t => {
  const root = await project(t);
  await write(root, 'src/main.vdk', `import UI from "vundeka/ui"
app RecoverableProject {
  page BrokenOne { text(, "first") }
  page BrokenTwo { text(, "second") }
  page Good { text(missingFromProjectPage) }
}`);
  const entry = join(root, 'src/main.vdk');
  const result = await compileProject(entry, { rootDir: root });

  assert.equal(result.success, false);
  assert.equal(result.code, null);
  assert.deepEqual(result.ast.app.pages.map(page => page.name), ['BrokenOne', 'BrokenTwo', 'Good']);
  assert.equal(result.diagnostics.filter(item => item.diagnosticCode === 'VDKC0003').length, 2);
  assert.ok(result.diagnostics.some(item => item.diagnosticCode === 'VDKC0004'));

  const cliResult = spawnSync(process.execPath, [cli, 'check', 'src/main.vdk'], {
    cwd: root,
    encoding: 'utf8'
  });
  assert.notEqual(cliResult.status, 0);
  assert.equal((cliResult.stderr.match(/error\[VDKC0003\]/g) || []).length, 2);
  assert.match(cliResult.stderr, /error\[VDKC0004\]/);
});

test('project compiler preserves valid exported module declarations after malformed declarations', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', `import UI from "vundeka/ui"
import { GoodCard } from "./components/cards.vdk"
app RecoveredModule {
  page Home { GoodCard("survived") }
}`);
  await write(root, 'src/components/cards.vdk', `export component BrokenCard( { text("bad declaration") }
export component GoodCard(label) { card { text(label) } }`);

  const result = await compileProject(entry, { rootDir: root });
  assert.equal(result.success, false);
  assert.equal(result.code, null);
  assert.ok(result.diagnostics.some(item => item.diagnosticCode === 'VDKC0002'));
  assert.deepEqual(result.modules, ['src/components/cards.vdk']);
  assert.ok(result.ast.components.some(item => item.name.endsWith('GoodCard')));
});


test('nested component recovery preserves the enclosing UI tree and later siblings', () => {
  const source = [
    'import UI from "vundeka/ui"',
    'app NestedRecovery {',
    '  page Home {',
    '    column {',
    '      text(, "broken nested node")',
    '      button("Retained sibling")',
    '      card {',
    '        text(, "another broken nested node")',
    '        text(missingFromNestedTree)',
    '      }',
    '    }',
    '  }',
    '}'
  ].join('\n');
  const result = compile(source, { fileName: 'src/nested-recovery.vdk' });

  assert.equal(result.success, false);
  assert.equal(result.code, null);
  assert.equal(result.ast.app.pages.length, 1);
  const column = result.ast.app.pages[0].children[0];
  assert.equal(column.name, 'column');
  assert.deepEqual(column.children.map(child => child.name), ['button', 'card']);
  assert.deepEqual(column.children[1].children.map(child => child.name), ['text']);
  assert.equal(result.diagnostics.filter(item => item.diagnosticCode === 'VDKC0003').length, 2);
  assert.ok(result.diagnostics.some(item =>
    item.diagnosticCode === 'VDKC0004' && item.message.includes('missingFromNestedTree')
  ), JSON.stringify(result.diagnostics));
});

test('invalid event handler recovery keeps later children of the same component', () => {
  const source = [
    'import UI from "vundeka/ui"',
    'app EventRecovery {',
    '  state count = 0',
    '  page Home {',
    '    button("Outer") {',
    '      onClick { set(count, , 1) }',
    '      text("This child must survive")',
    '    }',
    '  }',
    '}'
  ].join('\n');
  const result = compile(source, { fileName: 'src/event-recovery.vdk' });

  assert.equal(result.success, false);
  assert.equal(result.ast.app.pages[0].children[0].name, 'button');
  assert.deepEqual(result.ast.app.pages[0].children[0].children.map(child => child.name), ['text']);
  assert.equal(result.diagnostics.length, 1);
  assert.equal(result.diagnostics[0].diagnosticCode, 'VDKC0003');
});

test('tolerant lexer reports bad characters but keeps parsing and semantic analysis going', () => {
  const source = [
    'import UI from "vundeka/ui"',
    'app LexicalRecovery {',
    '  page Home {',
    '    column {',
    '      text("before") @',
    '      button("after")',
    '      text(missingAfterLexicalError)',
    '    }',
    '  }',
    '}'
  ].join('\n');
  const lexed = tokenizeWithDiagnostics(source);
  assert.equal(lexed.diagnostics.length, 1);
  assert.equal(lexed.diagnostics[0].diagnosticCode, 'VDKC0001');
  assert.ok(lexed.tokens.some(token => token.value === 'button'));

  const result = compile(source, { fileName: 'src/lexical-recovery.vdk' });
  assert.equal(result.success, false);
  assert.equal(result.code, null);
  assert.deepEqual(result.ast.app.pages[0].children[0].children.map(child => child.name), ['text', 'button', 'text']);
  assert.equal(result.diagnostics.filter(item => item.diagnosticCode === 'VDKC0001').length, 1);
  const lexicalDiagnostic = result.diagnostics.find(item => item.diagnosticCode === 'VDKC0001');
  assert.equal(lexicalDiagnostic.file, 'src/lexical-recovery.vdk');
  assert.equal(lexicalDiagnostic.diagnostic.source.name, 'src/lexical-recovery.vdk');
  assert.ok(result.diagnostics.some(item =>
    item.diagnosticCode === 'VDKC0004' && item.message.includes('missingAfterLexicalError')
  ), JSON.stringify(result.diagnostics));
  assert.throws(() => tokenize('name @ value'), /Unexpected character/);
});

test('invalid Unicode escapes are diagnosed without discarding following components', () => {
  const source = [
    'import UI from "vundeka/ui"',
    'app UnicodeRecovery {',
    '  page Home {',
    '    text("bad: \\u12Z4")',
    '    button("still parsed")',
    '  }',
    '}'
  ].join('\n');
  const lexed = tokenizeWithDiagnostics(source);
  assert.equal(lexed.diagnostics.length, 1);
  assert.equal(lexed.diagnostics[0].diagnosticCode, 'VDKC0001');
  assert.match(lexed.diagnostics[0].message, /Invalid Unicode escape/);

  const result = compile(source);
  assert.equal(result.success, false);
  assert.equal(result.ast.app.pages[0].children.length, 2);
  assert.equal(result.ast.app.pages[0].children[1].name, 'button');
});

test('parser suggestions identify common keyword typos and missing delimiters', () => {
  const keywordSource = [
    'import UI form "vundeka/ui"',
    'app Suggested { page Home { text("x") } }'
  ].join('\n');
  const keyword = compile(keywordSource);
  assert.ok(keyword.diagnostics[0].help?.includes('Did you mean'));

  const delimiterSource = [
    'import UI from "vundeka/ui"',
    'app Delimiter { page Home { text("unfinished")'
  ].join('\n');
  const delimiter = compile(delimiterSource);
  assert.ok(delimiter.diagnostics.some(item => item.help?.includes('Add the missing')));
});


test('tolerant lexer enforces a configurable diagnostic budget and signals truncation', () => {
  const result = tokenizeWithDiagnostics('@ @ @ @', { maxDiagnostics: 2 });

  assert.equal(result.diagnostics.length, 2);
  assert.equal(result.diagnosticsTruncated, true);
  assert.equal(result.tokens.at(-1).type, 'eof');
  assert.throws(() => tokenizeWithDiagnostics('@', { maxDiagnostics: 0 }), /maxDiagnostics/);
  assert.throws(() => tokenizeWithDiagnostics('@', { maxDiagnostics: 10001 }), /maxDiagnostics/);
});

test('parser shares one diagnostic budget across lexical and syntax recovery', () => {
  const source = `@@
${validImport}
app BoundedDiagnostics {
  page Broken { text(, "syntax error") }
  page Good { text("still recovered") }
}`;
  const parsed = parseWithDiagnostics(source, { fileName: 'src/bounded.vdk', maxDiagnostics: 2 });

  assert.equal(parsed.success, false);
  assert.deepEqual(parsed.ast.app.pages.map(page => page.name), ['Broken', 'Good']);
  assert.equal(parsed.diagnostics.filter(item => item.severity === 'error').length, 2);
  const summary = parsed.diagnostics.filter(item => item.diagnosticCode === 'VDKC0011');
  assert.equal(summary.length, 1);
  assert.equal(summary[0].severity, 'warning');
  assert.match(summary[0].message, /maxDiagnostics \(2\)/);
  assert.equal(parsed.diagnostics.length, 3);
});

test('project compilation forwards the diagnostic budget to the entry source', async t => {
  const root = await project(t);
  await write(root, 'src/main.vdk', `@
${validImport}
app ProjectBudget {
  page Broken { text(, "syntax error") }
  page Good { text("retained") }
}`);
  const entry = join(root, 'src/main.vdk');
  const result = await compileProject(entry, { rootDir: root, maxDiagnostics: 1 });

  assert.equal(result.success, false);
  assert.equal(result.code, null);
  assert.deepEqual(result.ast.app.pages.map(page => page.name), ['Broken', 'Good']);
  assert.equal(result.diagnostics.filter(item => item.severity === 'error').length, 1);
  assert.equal(result.diagnostics.filter(item => item.diagnosticCode === 'VDKC0011').length, 1);
});

test('diagnostic budgets do not add a truncation warning when all errors fit', () => {
  const source = `${validImport}
app WithinBudget { page Home { text(, "one error") } }`;
  const parsed = parseWithDiagnostics(source, { maxDiagnostics: 2 });

  assert.equal(parsed.success, false);
  assert.equal(parsed.diagnostics.filter(item => item.severity === 'error').length, 1);
  assert.equal(parsed.diagnostics.some(item => item.diagnosticCode === 'VDKC0011'), false);
});


test('project diagnostic budget aggregates errors across imported source modules', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', `import UI from "vundeka/ui"
import { CardA } from "./components/a.vdk"
import { CardB } from "./components/b.vdk"
import { CardC } from "./components/c.vdk"
app ProjectWideBudget {
  page Home {
    CardA("A")
    CardB("B")
    CardC("C")
  }
}`);

  await write(root, 'src/components/a.vdk', `export component BrokenA( { text("bad A") }
export component CardA(label) { card { text(label) } }`);
  await write(root, 'src/components/b.vdk', `export component BrokenB( { text("bad B") }
export component CardB(label) { card { text(label) } }`);
  await write(root, 'src/components/c.vdk', `export component BrokenC( { text("bad C") }
export component CardC(label) { card { text(label) } }`);

  const result = await compileProject(entry, {
    rootDir: root,
    maxDiagnostics: 20,
    maxProjectDiagnostics: 2
  });

  assert.equal(result.success, false);
  assert.equal(result.code, null);
  assert.deepEqual(result.modules, [
    'src/components/a.vdk',
    'src/components/b.vdk',
    'src/components/c.vdk'
  ]);
  assert.ok(result.ast.components.some(item => item.name.endsWith('CardA')));
  assert.ok(result.ast.components.some(item => item.name.endsWith('CardB')));
  assert.ok(result.ast.components.some(item => item.name.endsWith('CardC')));
  assert.equal(result.diagnostics.filter(item => item.severity === 'error').length, 2);

  const summary = result.diagnostics.filter(item => item.diagnosticCode === 'VDKC0012');
  assert.equal(summary.length, 1);
  assert.equal(summary[0].severity, 'warning');
  assert.match(summary[0].message, /maxProjectDiagnostics \(2\)/);
  assert.match(summary[0].message, /1 item\(s\) omitted, including 1 error/);
});

test('project diagnostic budget also constrains semantic diagnostics from the entry AST', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', `import UI from "vundeka/ui"
app SemanticBudget {
  page Home {
    text(missingOne)
    text(missingTwo)
    text(missingThree)
  }
}`);

  const result = await compileProject(entry, { rootDir: root, maxProjectDiagnostics: 2 });

  assert.equal(result.success, false);
  assert.equal(result.code, null);
  assert.equal(result.diagnostics.filter(item => item.severity === 'error').length, 2);
  assert.equal(result.diagnostics.filter(item => item.diagnosticCode === 'VDKC0012').length, 1);
});

test('project diagnostic limit validates its accepted range', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', `import UI from "vundeka/ui"
app ValidLimit { page Home { text("ok") } }`);

  await assert.rejects(
    compileProject(entry, { rootDir: root, maxProjectDiagnostics: 0 }),
    /maxProjectDiagnostics/
  );
  await assert.rejects(
    compileProject(entry, { rootDir: root, maxProjectDiagnostics: 50001 }),
    /maxProjectDiagnostics/
  );
});

test('project diagnostic budget does not add a summary when all diagnostics fit', async t => {
  const root = await project(t);
  const entry = await write(root, 'src/main.vdk', `import UI from "vundeka/ui"
app WithinProjectBudget { page Home { text(missingValue) } }`);

  const result = await compileProject(entry, { rootDir: root, maxProjectDiagnostics: 5 });

  assert.equal(result.success, false);
  assert.equal(result.diagnostics.filter(item => item.severity === 'error').length, 1);
  assert.equal(result.diagnostics.some(item => item.diagnosticCode === 'VDKC0012'), false);
});
