import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getAuthProvider, getDataAdapter, getPublicConfig, getPublicEnv, hasPublicEnv } from '../packages/config/index.js';
import { createPublicConfigModule, isUnsafePublicEnvName, parseEnvFile, readProjectEnvFile } from '../packages/config/env-file.js';

function withConfig(value, run) {
  const previous = globalThis.VUNDEKA_CONFIG;
  globalThis.VUNDEKA_CONFIG = value;
  try { return run(); }
  finally {
    if (previous === undefined) delete globalThis.VUNDEKA_CONFIG;
    else globalThis.VUNDEKA_CONFIG = previous;
  }
}

test('public config only exposes injected, allow-listed browser values', () => {
  withConfig({ publicEnv: { API_BASE_URL: 'https://api.example.test', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_demo' }, secret: 'must-not-appear' }, () => {
    assert.equal(getPublicEnv('API_BASE_URL'), 'https://api.example.test');
    assert.equal(getPublicEnv('SUPABASE_PUBLISHABLE_KEY'), 'sb_publishable_demo');
    assert.equal(getPublicEnv('NOT_DEFINED'), undefined);
    assert.equal(hasPublicEnv('API_BASE_URL'), true);
    assert.equal(hasPublicEnv('NOT_DEFINED'), false);
    assert.deepEqual({ ...getPublicConfig() }, { API_BASE_URL: 'https://api.example.test', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_demo' });
    assert.equal(Object.isFrozen(getPublicConfig()), true);
    assert.throws(() => getPublicEnv('private-name'), /uppercase identifiers/);
  });
});

test('config requires explicitly installed auth and data adapters', () => {
  withConfig({}, () => {
    assert.throws(() => getAuthProvider(), /No valid Vundeka authProvider/);
    assert.throws(() => getDataAdapter(), /No valid Vundeka dataAdapter/);
  });
  const provider = { getSession: async () => null, signIn: async () => null, signOut: async () => {} };
  const incompleteAdapter = { data: { select: async () => ({}), insert: async () => ({}) } };
  withConfig({ authProvider: provider, dataAdapter: incompleteAdapter }, () => {
    assert.equal(getAuthProvider(), provider);
    assert.throws(() => getDataAdapter(), /No valid Vundeka dataAdapter/);
  });
  const adapter = { data: Object.fromEntries(['select', 'insert', 'update', 'remove', 'upsert'].map(method => [method, async () => ({})])) };
  withConfig({ authProvider: provider, dataAdapter: adapter }, () => {
    assert.equal(getDataAdapter(), adapter);
  });
});

test('dotenv parser handles quoted values, comments and export without shell expansion', () => {
  const parsed = parseEnvFile('\uFEFF# config\nexport API_BASE_URL=https://api.example.test # comment\nSUPABASE_PUBLISHABLE_KEY="public\\nkey"\nLABEL=\'A # label\'\n');
  assert.equal(parsed.API_BASE_URL, 'https://api.example.test');
  assert.equal(parsed.SUPABASE_PUBLISHABLE_KEY, 'public\nkey');
  assert.equal(parsed.LABEL, 'A # label');
  assert.throws(() => parseEnvFile('API_URL=one\nAPI_URL=two'), /Duplicate environment variable/);
  assert.throws(() => parseEnvFile('not an assignment'), /Invalid environment assignment/);
  assert.throws(() => parseEnvFile('RUN=`curl https://example.test`'), /Command-style values/);
});

test('env files must resolve inside the project, including through symlinks', async t => {
  const root = await mkdtemp(join(tmpdir(), 'vundeka-env-root-'));
  const outside = await mkdtemp(join(tmpdir(), 'vundeka-env-outside-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }); });
  await mkdir(join(root, 'config'));
  await writeFile(join(root, 'config', '.env'), 'API_BASE_URL=https://local.example.test\n');
  assert.equal((await readProjectEnvFile(root, 'config/.env')).API_BASE_URL, 'https://local.example.test');
  await writeFile(join(outside, '.env'), 'SECRET=x\n');
  await symlink(join(outside, '.env'), join(root, 'outside.env'));
  await assert.rejects(readProjectEnvFile(root, '../outside/.env'), /project-relative/);
  await assert.rejects(readProjectEnvFile(root, 'outside.env'), /inside the project root/);
});

test('public config module merges with host providers and only serializes selected values', () => {
  const provider = { signIn() {}, signOut() {} };
  const code = createPublicConfigModule({ API_BASE_URL: 'VUNDEKA_API_BASE_URL' }, { VUNDEKA_API_BASE_URL: 'https://api.example.test' });
  assert.match(code, /globalThis\.VUNDEKA_CONFIG/);
  assert.match(code, /API_BASE_URL/);
  assert.ok(code.includes('https://api.example.test'));
  assert.doesNotMatch(code, /SUPABASE_SERVICE_ROLE|DATABASE_URL|PASSWORD/);
  withConfig({ authProvider: provider }, () => {
    // The generated module must spread the previous global object, not replace it.
    assert.match(code, /\.\.\.current/);
  });
  assert.throws(() => createPublicConfigModule({ API_BASE_URL: 'VUNDEKA_API_BASE_URL' }, {}), /not set/);
});

test('secret-looking names are rejected unless the name explicitly identifies a public key', () => {
  assert.equal(isUnsafePublicEnvName('DATABASE_URL'), true);
  assert.equal(isUnsafePublicEnvName('SUPABASE_SERVICE_ROLE_KEY'), true);
  assert.equal(isUnsafePublicEnvName('SUPABASE_PUBLISHABLE_KEY'), false);
  assert.equal(isUnsafePublicEnvName('PUBLIC_API_KEY'), false);
  assert.equal(isUnsafePublicEnvName('PUBLIC_DATABASE_URL'), true);
  assert.equal(isUnsafePublicEnvName('API_SECRET_PUBLIC'), true);
  assert.throws(() => createPublicConfigModule({ PUBLIC_DATABASE_URL: 'PUBLIC_DATABASE_URL' }, { PUBLIC_DATABASE_URL: 'postgres://private' }), /secret-looking/);
});
