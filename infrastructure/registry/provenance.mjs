import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

const FORMAT = 'vundeka.provenance.v1';
const ENVELOPE_FORMAT = 'vundeka.provenance.signature.v1';
const SHA256 = /^[a-f0-9]{64}$/;

function isPlainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  try {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return false;
    return Reflect.ownKeys(value).every(key => {
      if (typeof key !== 'string') return false;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return Boolean(descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value'));
    });
  } catch { return false; }
}

function isDenseArray(value) {
  if (!Array.isArray(value)) return false;
  try {
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) return false;
    }
    return Reflect.ownKeys(value).every(key =>
      key === 'length' || (typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key) && Number(key) < value.length)
    );
  } catch { return false; }
}

function canonicalValue(value, seen = new Set(), depth = 0) {
  if (depth > 32) throw new TypeError('Provenance payload exceeds maximum nesting depth.');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) {
    if (!isDenseArray(value)) throw new TypeError('Provenance arrays must be dense data arrays.');
    if (seen.has(value)) throw new TypeError('Provenance payload cannot contain cycles.');
    seen.add(value);
    const result = value.map(item => canonicalValue(item, seen, depth + 1));
    seen.delete(value);
    return result;
  }
  if (!isPlainRecord(value)) throw new TypeError('Provenance objects must contain only own data properties.');
  if (seen.has(value)) throw new TypeError('Provenance payload cannot contain cycles.');
  seen.add(value);
  const result = Object.create(null);
  for (const key of Object.keys(value).sort()) {
    result[key] = canonicalValue(Object.getOwnPropertyDescriptor(value, key).value, seen, depth + 1);
  }
  seen.delete(value);
  return result;
}

export function canonicalizeProvenance(value) {
  return JSON.stringify(canonicalValue(value));
}

function requireText(value, label) {
  if (typeof value !== 'string' || !value || value.trim() !== value || value.length > 512) {
    throw new TypeError(label + ' must be a non-empty bounded string.');
  }
}

function requireTimestamp(value, label) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString() !== value) {
    throw new TypeError(label + ' must be a canonical ISO-8601 UTC timestamp.');
  }
  return value;
}

function validateAttestation(attestation) {
  if (!isPlainRecord(attestation) || attestation.format !== FORMAT) {
    throw new TypeError('Unsupported Vundeka provenance attestation format.');
  }
  const subject = attestation.subject;
  const builder = attestation.builder;
  const invocation = attestation.invocation;
  if (!isPlainRecord(subject) || !isPlainRecord(builder) || !isPlainRecord(invocation) ||
      !isDenseArray(attestation.materials)) {
    throw new TypeError('Provenance subject, builder, invocation and materials are required.');
  }
  requireText(subject.name, 'subject.name');
  requireText(subject.version, 'subject.version');
  if (typeof subject.sha256 !== 'string' || !SHA256.test(subject.sha256)) {
    throw new TypeError('subject.sha256 must be a lowercase SHA-256 digest.');
  }
  requireText(builder.id, 'builder.id');
  requireText(invocation.id, 'invocation.id');
  const startedAt = requireTimestamp(invocation.startedAt, 'invocation.startedAt');
  const finishedAt = requireTimestamp(invocation.finishedAt, 'invocation.finishedAt');
  if (Date.parse(finishedAt) < Date.parse(startedAt)) throw new TypeError('Invocation finish precedes start.');
  if (attestation.materials.length > 2048) throw new TypeError('Too many provenance materials.');
  const seen = new Set();
  for (const material of attestation.materials) {
    if (!isPlainRecord(material)) throw new TypeError('Each provenance material must be a data record.');
    requireText(material.name, 'material.name');
    if (typeof material.sha256 !== 'string' || !SHA256.test(material.sha256)) {
      throw new TypeError('material.sha256 must be a lowercase SHA-256 digest.');
    }
    if (seen.has(material.name)) throw new TypeError('Provenance material names must be unique.');
    seen.add(material.name);
  }
  canonicalizeProvenance(attestation);
  return attestation;
}

function publicKeyId(publicKey) {
  return createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
}

export function signProvenance(attestation, privateKeyInput) {
  validateAttestation(attestation);
  const privateKey = privateKeyInput?.type === 'private' ? privateKeyInput : createPrivateKey(privateKeyInput);
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new TypeError('Vundeka provenance signatures require an Ed25519 private key.');
  }
  const keyId = publicKeyId(createPublicKey(privateKey));
  const signature = sign(null, Buffer.from(canonicalizeProvenance(attestation)), privateKey);
  return Object.freeze({
    format: ENVELOPE_FORMAT,
    algorithm: 'ed25519',
    keyId,
    attestation: canonicalValue(attestation),
    signature: signature.toString('base64')
  });
}

export function verifyProvenance(envelope, options = {}) {
  try {
    const { trustedKeys, expectedSubject, now = Date.now(), maxAgeMs = null, allowedClockSkewMs = 300000 } = options;
    if (!isPlainRecord(envelope) || envelope.format !== ENVELOPE_FORMAT ||
        envelope.algorithm !== 'ed25519' || typeof envelope.keyId !== 'string' ||
        !/^[a-f0-9]{64}$/.test(envelope.keyId) || typeof envelope.signature !== 'string' ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(envelope.signature)) {
      return { valid: false, reason: 'invalid_envelope' };
    }
    const encodedKey = trustedKeys instanceof Map ? trustedKeys.get(envelope.keyId) :
      (isPlainRecord(trustedKeys) ? trustedKeys[envelope.keyId] : undefined);
    if (!encodedKey) return { valid: false, reason: 'untrusted_signing_key' };
    const publicKey = encodedKey?.type === 'public' ? encodedKey : createPublicKey(encodedKey);
    if (publicKey.asymmetricKeyType !== 'ed25519' || publicKeyId(publicKey) !== envelope.keyId) {
      return { valid: false, reason: 'trusted_key_mismatch' };
    }
    const attestation = validateAttestation(envelope.attestation);
    const signature = Buffer.from(envelope.signature, 'base64');
    if (signature.toString('base64') !== envelope.signature ||
        !verify(null, Buffer.from(canonicalizeProvenance(attestation)), publicKey, signature)) {
      return { valid: false, reason: 'invalid_signature' };
    }
    if (expectedSubject && (!isPlainRecord(expectedSubject) ||
        expectedSubject.name !== attestation.subject.name ||
        expectedSubject.version !== attestation.subject.version ||
        expectedSubject.sha256 !== attestation.subject.sha256)) {
      return { valid: false, reason: 'subject_mismatch' };
    }
    if (!Number.isFinite(now) || !Number.isFinite(allowedClockSkewMs) || allowedClockSkewMs < 0 ||
        (maxAgeMs !== null && (!Number.isFinite(maxAgeMs) || maxAgeMs < 0))) {
      return { valid: false, reason: 'invalid_verification_policy' };
    }
    const finished = Date.parse(attestation.invocation.finishedAt);
    if (finished > now + allowedClockSkewMs) return { valid: false, reason: 'attestation_from_future' };
    if (maxAgeMs !== null && now - finished > maxAgeMs) return { valid: false, reason: 'attestation_expired' };
    return {
      valid: true,
      reason: 'verified',
      keyId: envelope.keyId,
      subject: Object.freeze({ ...attestation.subject }),
      builderId: attestation.builder.id
    };
  } catch {
    return { valid: false, reason: 'invalid_provenance' };
  }
}
