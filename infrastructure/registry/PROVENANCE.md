# Vundeka registry provenance — alpha implementation

The registry infrastructure provides an Ed25519 signing and verification primitive for build attestations.

## Attestation contract

An attestation binds the package name, version and SHA-256 artifact digest to a stable builder identity, build invocation ID, UTC start/finish timestamps and named SHA-256 build materials such as the source commit and dependency artifacts.

The signed envelope records the Ed25519 algorithm, a key ID derived from the DER-encoded public key and the canonicalized attestation. Canonical serialization sorts object keys and rejects accessors, sparse arrays, cycles, non-finite numbers and unsupported object prototypes.

## Trust model

The signing public key must be provisioned in the registry operator's trusted-key store independently of the artifact. Verification never trusts a public key embedded in the envelope. A registry must compare the attestation subject against the exact artifact digest and package coordinates it is publishing or serving.

The verifyProvenance API can enforce expected subject equality, maximum attestation age and clock-skew policy. Revoked keys must be removed from the trusted-key set or explicitly denied by the operator's key-management layer.

## API

\`\`\`js
import { signProvenance, verifyProvenance } from './provenance.mjs';

const envelope = signProvenance(attestation, privateKey);
const result = verifyProvenance(envelope, {
  trustedKeys,
  expectedSubject: { name, version, sha256 },
  maxAgeMs: 24 * 60 * 60 * 1000
});
\`\`\`

The private key must remain in a protected CI/KMS signer. It must never be shipped in a package, browser bundle or public registry response.

## Operational boundary

This is a cryptographic primitive, not a complete registry signing service. The current registry publish and download flows must still be wired to:
1. Obtain a verified source/build identity from trusted CI.
2. Sign only after the artifact digest has been independently computed.
3. Persist the envelope with immutable package-version metadata.
4. Verify it on publish completion and package download.
5. Enforce key rotation/revocation, audit logging and required-signature policy.

The registry must remain alpha and must not be publicly exposed until those integrations and end-to-end tests are complete.
