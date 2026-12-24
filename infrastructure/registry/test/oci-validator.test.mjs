import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOciArtifactValidator } from '../oci-validator.mjs';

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
