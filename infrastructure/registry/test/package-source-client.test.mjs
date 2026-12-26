import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { computePackageIntegrity } from '../../../packages/manager/index.js';
import {
  createBrowserPackageInputs,
  createRegistryPackageSourceClient,
  RegistryPackageSourceError
} from '../package-source-client.mjs';
import { signProvenance } from '../provenance.mjs';
import { createOciSourceSnapshotUnpacker } from '../oci-validator.mjs';

const packageName = '@studio/ui';
const packageVersion = '1.2.3';
const archive = Buffer.from('signed Vundeka source package archive fixture');
const artifactDigest = createHash('sha256').update(archive).digest('hex');
const builderId = 'https://ci.example/vundeka-builder/v1';
const keys = generateKeyPairSync('ed25519');
const keyId = createHash('sha256')
  .update(keys.publicKey.export({ type: 'spki', format: 'der' }))
  .digest('hex');

function packageFiles(name = packageName, version = packageVersion, source = 'export component Card(title) { card { heading(title) } }') {
  return new Map([
    ['package.json', JSON.stringify({
      name,
      version,
      dependencies: {},
      vundeka: { format: 1, type: 'source', exports: { '.': './src/index.vdk' } }
    })],
    ['src/index.vdk', source]
  ]);
}

function createMetadata(overrides = {}) {
  const envelope = signProvenance({
    format: 'vundeka.provenance.v1',
    subject: { name: packageName, version: packageVersion, sha256: artifactDigest },
    builder: { id: builderId },
    invocation: {
      id: 'build-registry-123',
      startedAt: '2026-12-25T08:00:00.000Z',
      finishedAt: '2026-12-25T08:01:00.000Z'
    },
    materials: [{ name: 'source-commit', sha256: 'b'.repeat(64) }]
  }, keys.privateKey);
  return {
    name: packageName,
    version: packageVersion,
    format: 1,
    type: 'source',
    exports: { '.': './src/index.vdk' },
    artifact: {
      mediaType: 'application/vnd.vundeka.source-package+tar',
      size: archive.byteLength,
      sha256: artifactDigest,
      integrity: 'sha256-' + createHash('sha256').update(archive).digest('base64')
    },
    provenance: { keyId, builderId, envelope },
    publisher: { id: 'publisher-1', namespace: 'studio' },
    status: 'available',
    publishedAt: '2026-12-25T08:01:05.000Z',
    ...overrides
  };
}

function createClientFixture(t, options = {}) {
  const metadata = options.metadata ?? createMetadata();
  const requested = [];
  let unpackCalls = 0;
  const artifactBytes = options.artifactBytes ?? archive;
  const files = options.files ?? packageFiles();
  const fetchImpl = async (url, init) => {
    const parsed = new URL(url);
    requested.push({ path: parsed.pathname, init });
    if (parsed.pathname === '/v1/packages/studio/ui/versions/1.2.3') {
      return new Response(JSON.stringify(metadata), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (parsed.pathname === '/v1/artifacts/sha256/' + artifactDigest) {
      return new Response(artifactBytes, {
        status: 200,
        headers: {
          'content-type': 'application/vnd.vundeka.source-package+tar',
          'content-length': String(artifactBytes.byteLength),
          etag: '"' + artifactDigest + '"'
        }
      });
    }
    return new Response(JSON.stringify({ code: 'not_found' }), { status: 404 });
  };
  const client = createRegistryPackageSourceClient({
    registryUrl: 'https://registry.example/',
    fetchImpl,
    trustedKeys: new Map([[keyId, keys.publicKey]]),
    unpackArchive: async (bytes, context) => {
      unpackCalls += 1;
      assert.deepEqual(Buffer.from(bytes), archive);
      assert.equal(context.packageName, packageName);
      assert.equal(context.version, packageVersion);
      return files;
    },
    ...options.clientOptions
  });
  t.after(() => {});
  return { client, requested, metadata, get unpackCalls() { return unpackCalls; } };
}

test('registry package source client verifies metadata, provenance, artifact bytes and source exports', async t => {
  const fixture = createClientFixture(t);
  const result = await fixture.client.loadPackage({ name: packageName, version: packageVersion });

  assert.equal(result.name, packageName);
  assert.equal(result.version, packageVersion);
  assert.equal(result.artifact.sha256, artifactDigest);
  assert.match(result.sourceIntegrity, /^sha256-[a-f0-9]{64}$/);
  assert.equal(result.files.get('src/index.vdk'), 'export component Card(title) { card { heading(title) } }');
  assert.deepEqual(result.exports, { '.': './src/index.vdk' });
  assert.equal(result.provenance.keyId, keyId);
  assert.equal(fixture.unpackCalls, 1);
  assert.deepEqual(fixture.requested.map(item => item.path), [
    '/v1/packages/studio/ui/versions/1.2.3',
    '/v1/artifacts/sha256/' + artifactDigest
  ]);
  assert.ok(fixture.requested.every(item => item.init.redirect === 'error' && item.init.cache === 'no-store'));
});

test('verified registry snapshots produce exact browser compiler lock, policy and source inputs', async t => {
  const fixture = createClientFixture(t);
  const snapshot = await fixture.client.loadPackage({ name: packageName, version: packageVersion });
  const inputs = createBrowserPackageInputs({
    project: { name: 'consumer-app', version: '0.1.0' },
    directDependencies: [packageName],
    packages: [snapshot]
  });

  assert.equal(inputs.dependencyLock.lockfileVersion, 1);
  assert.deepEqual(inputs.dependencyLock.dependencies, {
    [packageName]: 'registry:sha256-' + artifactDigest
  });
  assert.equal(inputs.dependencyLock.packages[packageName].resolved, 'registry:sha256-' + artifactDigest);
  assert.equal(inputs.dependencyLock.packages[packageName].integrity, snapshot.sourceIntegrity);
  assert.deepEqual(inputs.packagePolicy[packageName], {
    version: packageVersion,
    integrity: snapshot.sourceIntegrity
  });
  assert.equal(inputs.packageSources[packageName]['src/index.vdk'], snapshot.files.get('src/index.vdk'));
});

test('registry package source client rejects invalid signatures before downloading artifacts', async t => {
  const metadata = createMetadata();
  metadata.provenance = {
    ...metadata.provenance,
    envelope: { ...metadata.provenance.envelope, signature: Buffer.alloc(64, 9).toString('base64') }
  };
  const fixture = createClientFixture(t, { metadata });

  await assert.rejects(
    fixture.client.loadPackage({ name: packageName, version: packageVersion }),
    error => error instanceof RegistryPackageSourceError && error.code === 'provenance_rejected'
  );
  assert.equal(fixture.requested.length, 1);
  assert.equal(fixture.unpackCalls, 0);
});

test('registry package source client rejects tampered artifact bytes before isolated unpacking', async t => {
  const fixture = createClientFixture(t, { artifactBytes: Buffer.from('x'.repeat(archive.byteLength)) });

  await assert.rejects(
    fixture.client.loadPackage({ name: packageName, version: packageVersion }),
    error => error instanceof RegistryPackageSourceError && error.code === 'artifact_integrity_mismatch'
  );
  assert.equal(fixture.unpackCalls, 0);
});

test('registry package source client rejects unavailable, mismatched and untrusted package metadata', async t => {
  const yanked = createClientFixture(t, { metadata: createMetadata({ status: 'yanked' }) });
  await assert.rejects(
    yanked.client.loadPackage({ name: packageName, version: packageVersion }),
    error => error.code === 'package_unavailable'
  );
  assert.equal(yanked.requested.length, 1);

  const mismatch = createClientFixture(t, { metadata: createMetadata({ version: '1.2.4' }) });
  await assert.rejects(
    mismatch.client.loadPackage({ name: packageName, version: packageVersion }),
    error => error.code === 'package_coordinate_mismatch'
  );
  assert.equal(mismatch.requested.length, 1);

  const unknownKey = createRegistryPackageSourceClient({
    registryUrl: 'https://registry.example/',
    fetchImpl: async () => new Response(JSON.stringify(createMetadata()), {
      status: 200, headers: { 'content-type': 'application/json' }
    }),
    trustedKeys: new Map(),
    unpackArchive: async () => packageFiles()
  });
  await assert.rejects(
    unknownKey.loadPackage({ name: packageName, version: packageVersion }),
    error => error.code === 'provenance_rejected'
  );
});

test('registry package source client rejects unsafe unpacker paths and package export mismatches', async t => {
  const unsafe = createClientFixture(t, {
    files: new Map([
      ['package.json', JSON.stringify({
        name: packageName, version: packageVersion,
        vundeka: { format: 1, type: 'source', exports: { '.': './src/index.vdk' } }
      })],
      ['../escaped.vdk', 'export component Bad() {}']
    ])
  });
  await assert.rejects(
    unsafe.client.loadPackage({ name: packageName, version: packageVersion }),
    error => error.code === 'archive_unpack_failed' || error.code === 'invalid_snapshot'
  );

  const mismatched = createClientFixture(t, {
    files: new Map([
      ['package.json', JSON.stringify({
        name: packageName, version: packageVersion,
        vundeka: { format: 1, type: 'source', exports: { '.': './src/not-found.vdk' } }
      })]
    ])
  });
  await assert.rejects(
    mismatched.client.loadPackage({ name: packageName, version: packageVersion }),
    error => error.code === 'package_export_mismatch' || error.code === 'missing_export_target'
  );
});

test('browser compiler bundle builder enforces closed transitive dependency graphs', () => {
  const ui = {
    name: '@studio/ui', version: '1.2.3',
    artifact: { sha256: 'a'.repeat(64) },
    sourceIntegrity: 'sha256-' + '1'.repeat(64),
    dependencies: { '@studio/tokens': 'file:../tokens' },
    files: packageFiles('@studio/ui', '1.2.3')
  };
  const tokens = {
    name: '@studio/tokens', version: '1.0.0',
    artifact: { sha256: 'b'.repeat(64) },
    sourceIntegrity: 'sha256-' + '2'.repeat(64),
    dependencies: {},
    files: packageFiles('@studio/tokens', '1.0.0')
  };
  const inputs = createBrowserPackageInputs({
    project: { name: 'consumer-app', version: '0.1.0' },
    directDependencies: ['@studio/ui'],
    packages: [ui, tokens]
  });
  assert.deepEqual(Object.keys(inputs.dependencyLock.packages).sort(), ['@studio/tokens', '@studio/ui']);
  assert.equal(inputs.dependencyLock.packages['@studio/ui'].dependencies['@studio/tokens'], 'file:../tokens');

  assert.throws(() => createBrowserPackageInputs({
    project: { name: 'consumer-app', version: '0.1.0' },
    directDependencies: ['@studio/ui'],
    packages: [ui]
  }), /missing transitive dependency @studio\/tokens/);
});


test("registry source integrity matches the existing package manager's sorted directory traversal", async t => {
  const files = packageFiles();
  files.set('src-helper.vdk', 'export const registryMarker = "nested-order"');
  const fixture = createClientFixture(t, { files });
  const result = await fixture.client.loadPackage({ name: packageName, version: packageVersion });
  const root = await mkdtemp(join(tmpdir(), 'vundeka-registry-source-integrity-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [path, source] of files) {
    const target = join(root, ...path.split('/'));
    const directory = target.slice(0, target.lastIndexOf('/'));
    await mkdir(directory, { recursive: true });
    await writeFile(target, source);
  }
  assert.equal(result.sourceIntegrity, await computePackageIntegrity(root));
});


test('registry package source client accepts the OCI snapshot adapter output without host-side archive extraction', async t => {
  const root = await mkdtemp(join(tmpdir(), 'vundeka-registry-oci-snapshot-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = packageFiles();
  const snapshotManifest = {
    format: 'vundeka.package.source-snapshot.v1',
    files: [...files.entries()].map(([path, content]) => ({ path, content }))
  };
  const unpackArchive = createOciSourceSnapshotUnpacker({
    image: 'registry.example/snapshotter@sha256:' + 'c'.repeat(64),
    quarantineRoot: root,
    runSnapshotter: async options => {
      await writeFile(join(options.outputDir, 'snapshot.json'), JSON.stringify(snapshotManifest), { flag: 'wx' });
    }
  });
  const fixture = createClientFixture(t, {
    clientOptions: { unpackArchive }
  });
  const result = await fixture.client.loadPackage({ name: packageName, version: packageVersion });
  assert.equal(result.name, packageName);
  assert.equal(result.files.get('src/index.vdk'), files.get('src/index.vdk'));
  assert.equal(result.sourceIntegrity, await computePackageIntegrity(await (async () => {
    const directory = await mkdtemp(join(tmpdir(), 'vundeka-source-integrity-check-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    for (const [path, source] of files) {
      const target = join(directory, ...path.split('/'));
      await mkdir(target.slice(0, target.lastIndexOf('/')), { recursive: true });
      await writeFile(target, source);
    }
    return directory;
  })()));
  assert.deepEqual(await readdir(root), []);
});
