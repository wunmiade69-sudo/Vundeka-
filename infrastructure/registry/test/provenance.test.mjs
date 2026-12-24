import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { canonicalizeProvenance, signProvenance, verifyProvenance } from '../provenance.mjs';

const pair = generateKeyPairSync('ed25519');
const payload = () => ({
  format: 'vundeka.provenance.v1',
  subject: { name: '@studio/ui', version: '1.2.3', sha256: 'a'.repeat(64) },
  builder: { id: 'https://ci.example/vundeka-builder/v1' },
  invocation: {
    id: 'build-2026-12-24-001',
    startedAt: '2026-12-24T10:00:00.000Z',
    finishedAt: '2026-12-24T10:01:00.000Z'
  },
  materials: [{ name: 'source-commit', sha256: 'b'.repeat(64) }]
});

test('canonical provenance serialization is key-order independent', () => {
  assert.equal(
    canonicalizeProvenance({ b: 2, a: { y: true, x: 1 } }),
    canonicalizeProvenance({ a: { x: 1, y: true }, b: 2 })
  );
});

test('signs and verifies Ed25519 provenance against an operator-trusted key', () => {
  const attestation = payload();
  const envelope = signProvenance(attestation, pair.privateKey);
  const result = verifyProvenance(envelope, {
    trustedKeys: new Map([[envelope.keyId, pair.publicKey]]),
    expectedSubject: attestation.subject,
    now: Date.parse('2026-12-24T10:02:00.000Z'),
    maxAgeMs: 10 * 60 * 1000
  });
  assert.equal(result.valid, true);
  assert.equal(result.reason, 'verified');
  assert.equal(result.builderId, 'https://ci.example/vundeka-builder/v1');
});

test('rejects tampered attestation content and untrusted signing keys', () => {
  const envelope = signProvenance(payload(), pair.privateKey);
  const tampered = { ...envelope, attestation: { ...envelope.attestation, builder: { id: 'attacker' } } };
  const trusted = new Map([[envelope.keyId, pair.publicKey]]);
  assert.equal(verifyProvenance(tampered, { trustedKeys: trusted }).reason, 'invalid_signature');
  assert.equal(verifyProvenance(envelope, { trustedKeys: new Map() }).reason, 'untrusted_signing_key');
});

test('rejects wrong artifact subjects, stale attestations and non-Ed25519 keys', () => {
  const attestation = payload();
  const envelope = signProvenance(attestation, pair.privateKey);
  const trusted = new Map([[envelope.keyId, pair.publicKey]]);
  const mismatch = verifyProvenance(envelope, {
    trustedKeys: trusted,
    expectedSubject: { ...attestation.subject, sha256: 'c'.repeat(64) }
  });
  assert.equal(mismatch.reason, 'subject_mismatch');
  const stale = verifyProvenance(envelope, {
    trustedKeys: trusted,
    now: Date.parse('2027-01-01T00:00:00.000Z'),
    maxAgeMs: 60000
  });
  assert.equal(stale.reason, 'attestation_expired');
  assert.throws(() => signProvenance(attestation, generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey), /Ed25519/);
});

test('rejects accessors, cycles, duplicate materials and invalid timestamps', () => {
  const getter = {};
  Object.defineProperty(getter, 'format', { enumerable: true, get() { throw new Error('must not run'); } });
  assert.throws(() => signProvenance(getter, pair.privateKey), /attestation format/);
  const cycle = {}; cycle.self = cycle;
  assert.throws(() => canonicalizeProvenance(cycle), /cycles/);
  assert.throws(() => signProvenance(payloadWithDuplicateMaterials(), pair.privateKey), /unique/);
  assert.throws(() => signProvenance(payloadWithInvalidTime(), pair.privateKey), /canonical ISO-8601/);
});

function payloadWithDuplicateMaterials() {
  return { ...payload(), materials: [
    { name: 'same', sha256: 'a'.repeat(64) },
    { name: 'same', sha256: 'b'.repeat(64) }
  ] };
}
function payloadWithInvalidTime() {
  return { ...payload(), invocation: {
    id: 'x', startedAt: 'not-a-date', finishedAt: '2026-12-24T10:01:00.000Z'
  } };
}
