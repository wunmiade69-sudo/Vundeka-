import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOciArtifactValidator, createOciSourceSnapshotUnpacker, sourceSnapshotterArgs, validatorArgs } from '../oci-validator.mjs';

test('OCI artifact validator writes bounded archive bytes into an isolated temporary mount and cleans up', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vundeka-validator-test-'));
  const observed = [];
  try {
    const validate = createOciArtifactValidator({
      image: 'registry.example/validator@sha256:' + 'a'.repeat(64),
      quarantineRoot: root,
      runValidator: async options => {
        const archive = await readFile(join(options.inputDir, 'package.tar'));
        observed.push({ options, archive });
      }
    });
    const result = await validate(new Uint8Array([1, 2, 3, 4]));
    assert.equal(result.valid, true);
    assert.deepEqual([...observed[0].archive], [1, 2, 3, 4]);
    assert.equal(observed[0].options.memory, '256m');
    assert.deepEqual(await readdir(root), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('OCI artifact validator rejects invalid archive sizes and symlink quarantine roots', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vundeka-validator-test-'));
  const link = root + '-link';
  const { symlink } = await import('node:fs/promises');
  try {
    await symlink(root, link);
    const validate = createOciArtifactValidator({
      image: 'registry.example/validator@sha256:' + 'a'.repeat(64),
      quarantineRoot: link,
      runValidator: async () => {}
    });
    await assert.rejects(() => validate(new Uint8Array([1])), /real directory/);
    const other = createOciArtifactValidator({
      image: 'registry.example/validator@sha256:' + 'a'.repeat(64),
      quarantineRoot: root,
      runValidator: async () => {}
    });
    await assert.rejects(() => other(new Uint8Array()), /bounded non-empty/);
  } finally {
    await rm(link, { force: true });
    await rm(root, { recursive: true, force: true });
  }
});


test('OCI validator enforces a bounded concurrent execution limit and releases slots', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vundeka-validator-test-'));
  let release;
  let started;
  const startedPromise = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  try {
    const validate = createOciArtifactValidator({
      image: 'registry.example/validator@sha256:' + 'a'.repeat(64),
      quarantineRoot: root,
      maxConcurrent: 1,
      runValidator: async () => { started(); await gate; }
    });
    const first = validate(new Uint8Array([1]));
    await startedPromise;
    await assert.rejects(() => validate(new Uint8Array([2])), error => error.validatorCode === 'VALIDATOR_BUSY');
    release();
    await first;
    assert.equal((await validate(new Uint8Array([3]))).valid, true);
  } finally {
    release?.();
    await rm(root, { recursive: true, force: true });
  }
});


const snapshotImage = 'registry.example/snapshotter@sha256:' + 'b'.repeat(64);
const snapshotManifest = {
  format: 'vundeka.package.source-snapshot.v1',
  files: [
    {
      path: 'package.json',
      content: JSON.stringify({
        name: '@studio/ui-kit',
        version: '1.2.3',
        vundeka: { format: 1, type: 'source', exports: { '.': './src/index.vdk' } }
      })
    },
    { path: 'src/index.vdk', content: 'export component Card(title) { text(title) }' }
  ]
};

test('sourceSnapshotterArgs uses a digest-pinned no-network container and a scoped output bind mount', () => {
  const args = sourceSnapshotterArgs({
    image: snapshotImage,
    inputDir: '/quarantine/input',
    outputDir: '/quarantine/output',
    maxFiles: 32,
    maxFileBytes: 4096,
    maxTotalBytes: 16384,
    maxSnapshotJsonBytes: 65536
  });
  assert.ok(args.includes('--network=none'));
  assert.ok(args.includes('--read-only'));
  assert.ok(args.includes('--cap-drop=ALL'));
  assert.ok(args.includes('--security-opt=no-new-privileges'));
  assert.ok(args.includes('--pids-limit'));
  assert.ok(args.includes('type=bind,src=/quarantine/input,dst=/input,readonly'));
  assert.ok(args.includes('--name'));
  assert.ok(args.some(arg => arg.startsWith('/output:rw,noexec,nosuid,nodev,size=')));
  assert.equal(args.some(arg => arg.includes('src=/quarantine/output')), false);
  assert.ok(args.includes('vundeka-package-snapshotter'));
  assert.ok(args.includes('/output/snapshot.json'));
  assert.ok(args.includes('--max-files'));
  assert.ok(args.includes('--max-json-bytes'));
  assert.throws(() => sourceSnapshotterArgs({
    image: 'registry.example/snapshotter:latest',
    inputDir: '/input',
    outputDir: '/output'
  }), /pinned by sha256 digest/);
  assert.throws(() => sourceSnapshotterArgs({
    image: snapshotImage,
    inputDir: '/input',
    outputDir: '/output',
    maxFiles: 0
  }), /snapshot limits/);
  assert.throws(() => sourceSnapshotterArgs({
    image: snapshotImage,
    inputDir: '/input,readonly=false',
    outputDir: '/output'
  }), /Docker mount delimiters/);
  assert.throws(() => validatorArgs({
    image: snapshotImage,
    inputDir: '/input',
    outputDir: '/output,readonly=false'
  }), /Docker mount delimiters/);
});

test('OCI source snapshot unpacker reads a bounded isolated manifest and cleans its private output directory', async t => {
  const root = await mkdtemp(join(tmpdir(), 'vundeka-snapshotter-test-'));
  const observed = [];
  try {
    const unpack = createOciSourceSnapshotUnpacker({
      image: snapshotImage,
      quarantineRoot: root,
      runSnapshotter: async options => {
        observed.push(options);
        assert.deepEqual([...await readdir(options.inputDir)], ['package.tar']);
        assert.deepEqual([...(await readFile(join(options.inputDir, 'package.tar')))], [1, 2, 3, 4]);
        await writeFile(join(options.outputDir, 'snapshot.json'), JSON.stringify(snapshotManifest), { flag: 'wx' });
      }
    });
    const files = await unpack(new Uint8Array([1, 2, 3, 4]), {
      packageName: '@studio/ui-kit',
      version: '1.2.3',
      maxFiles: 10,
      maxFileBytes: 4096,
      maxTotalBytes: 16384
    });
    assert.equal(files instanceof Map, true);
    assert.equal(files.get('package.json'), snapshotManifest.files[0].content);
    assert.equal(files.get('src/index.vdk'), snapshotManifest.files[1].content);
    assert.equal(observed.length, 1);
    assert.equal(observed[0].image, snapshotImage);
    assert.equal(observed[0].maxFiles, 10);
    assert.deepEqual(await readdir(root), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('OCI source snapshot unpacker rejects symlink, extra output files, traversal and file/directory collisions', async t => {
  const root = await mkdtemp(join(tmpdir(), 'vundeka-snapshotter-test-'));
  try {
    const symlinkOutput = createOciSourceSnapshotUnpacker({
      image: snapshotImage,
      quarantineRoot: join(root, 'symlink'),
      runSnapshotter: async options => {
        const target = join(root, 'outside.json');
        await writeFile(target, JSON.stringify(snapshotManifest));
        await symlink(target, join(options.outputDir, 'snapshot.json'));
      }
    });
    await assert.rejects(() => symlinkOutput(new Uint8Array([1])), /only one regular snapshot.json/);

    const extraOutput = createOciSourceSnapshotUnpacker({
      image: snapshotImage,
      quarantineRoot: join(root, 'extra'),
      runSnapshotter: async options => {
        await writeFile(join(options.outputDir, 'snapshot.json'), JSON.stringify(snapshotManifest));
        await writeFile(join(options.outputDir, 'unexpected.txt'), 'unexpected');
      }
    });
    await assert.rejects(() => extraOutput(new Uint8Array([1])), /only one regular snapshot.json/);

    for (const files of [
      [{ path: '../escape.vdk', content: 'bad' }],
      [{ path: 'src', content: 'file' }, { path: 'src/index.vdk', content: 'child' }]
    ]) {
      const invalidSnapshot = { format: 'vundeka.package.source-snapshot.v1', files: [
        ...snapshotManifest.files,
        ...files
      ] };
      const unpack = createOciSourceSnapshotUnpacker({
        image: snapshotImage,
        quarantineRoot: join(root, 'invalid-' + files.length + '-' + files[0].path),
        runSnapshotter: async options => {
          await writeFile(join(options.outputDir, 'snapshot.json'), JSON.stringify(invalidSnapshot));
        }
      });
      await assert.rejects(() => unpack(new Uint8Array([1])), /invalid relative file path|empty, dot or parent-directory segments|file\/directory-colliding path/);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('OCI source snapshot unpacker enforces file and aggregate limits before returning source', async t => {
  const root = await mkdtemp(join(tmpdir(), 'vundeka-snapshotter-test-'));
  try {
    const tooLarge = {
      format: 'vundeka.package.source-snapshot.v1',
      files: [
        { path: 'package.json', content: '{}'},
        { path: 'src/large.vdk', content: 'x'.repeat(100) }
      ]
    };
    const unpack = createOciSourceSnapshotUnpacker({
      image: snapshotImage,
      quarantineRoot: root,
      maxFiles: 4,
      maxFileBytes: 32,
      maxTotalBytes: 64,
      runSnapshotter: async options => {
        await writeFile(join(options.outputDir, 'snapshot.json'), JSON.stringify(tooLarge));
      }
    });
    await assert.rejects(() => unpack(new Uint8Array([1])), /maxFileBytes/);
    assert.deepEqual(await readdir(root), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('OCI source snapshot unpacker bounds concurrent extraction and releases its slot on errors', async t => {
  const root = await mkdtemp(join(tmpdir(), 'vundeka-snapshotter-test-'));
  let release;
  let started;
  const startedPromise = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  try {
    const unpack = createOciSourceSnapshotUnpacker({
      image: snapshotImage,
      quarantineRoot: root,
      maxConcurrent: 1,
      runSnapshotter: async options => {
        started();
        await gate;
        await writeFile(join(options.outputDir, 'snapshot.json'), JSON.stringify(snapshotManifest));
      }
    });
    const first = unpack(new Uint8Array([1]));
    await startedPromise;
    await assert.rejects(() => unpack(new Uint8Array([2])), error => error.validatorCode === 'VALIDATOR_BUSY');
    release();
    await first;
    const second = await unpack(new Uint8Array([3]));
    assert.equal(second.get('src/index.vdk'), snapshotManifest.files[1].content);
    assert.deepEqual(await readdir(root), []);
  } finally {
    release?.();
    await rm(root, { recursive: true, force: true });
  }
});
