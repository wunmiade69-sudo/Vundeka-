# Registry package source client for browser IDE hosts

The registry package source client connects Vundeka's signed package registry metadata and artifact endpoint to the browser compiler's verified-source-package contract. It is a Node.js/IDE-host component; it does not run inside the browser compiler.

## Download and verification flow

`createRegistryPackageSourceClient()` is configured with the registry HTTPS URL, an independently provisioned Ed25519 trusted-key map, and an isolated archive-inspection adapter. `loadPackage({ name, version })` performs the following checks before returning package source files:

1. Fetch the exact package/version metadata route and require matching name, version, source format, available status, bounded artifact size and the expected source-package media type.
2. Verify the signed provenance envelope against the exact package name, version and archive SHA-256 digest. The signing key must exist in the host's trusted-key store; a key included in registry metadata is not trusted on its own.
3. Download the content-addressed artifact with redirects disabled and a strict byte limit. Check the declared size, response media type, ETag (when supplied), SHA-256 digest and SRI integrity value.
4. Pass the verified archive bytes to the injected `unpackArchive` adapter. The callback receives the exact expected package coordinates, export map and file/size budgets.
5. Normalize the returned file snapshot, reject traversal and reserved paths, require UTF-8 source files, validate `package.json`, and compare its name, version and exports with the immutable registry metadata.
6. Compute the deterministic Vundeka source-package integrity digest over sorted relative paths and file bytes. This is distinct from the registry artifact digest: one hashes the published tar archive, the other hashes the extracted source file set consumed by the browser compiler.

The client rejects missing or untrusted provenance, yanked/deprecated packages, coordinate mismatches, archive digest mismatches, invalid package manifests, missing export targets, unsafe snapshot paths and resource-limit violations.

## Example

```js
import {
  createRegistryPackageSourceClient,
  createBrowserPackageInputs
} from "@vundeka/registry-infrastructure/package-source-client";
import { compileProjectForBrowser } from "@vundeka/compiler/browser";

const registryClient = createRegistryPackageSourceClient({
  registryUrl: "https://registry.example.com/",
  trustedKeys: trustedRegistryKeys,
  maxAgeMs: null,
  // This adapter must use a separately isolated package inspection worker.
  // Do not call tar extraction tools directly in the IDE host process.
  unpackArchive: (archiveBytes, limits) =>
    isolatedPackageWorker.unpackSourceFiles(archiveBytes, limits)
});

const uiKit = await registryClient.loadPackage({
  name: "@studio/ui-kit",
  version: "1.2.3"
});

// Load every exact transitive dependency required by the package manifests.
// The browser bundle builder rejects missing and unreachable package records.
const packageInputs = createBrowserPackageInputs({
  project: { name: "storefront", version: "1.0.0" },
  directDependencies: ["@studio/ui-kit"],
  packages: [uiKit, ...verifiedTransitivePackages]
});

const result = await compileProjectForBrowser("src/main.vdk", {
  files: editorFiles,
  ...packageInputs
});
```

`createBrowserPackageInputs()` builds the compiler's `dependencyLock`, trusted `packagePolicy` and `packageSources` values. Its lock records use `registry:sha256-<archive-digest>` references to distinguish registry artifacts from local `file:` package sources. Package dependency declarations must resolve to the complete supplied snapshot graph. The browser compiler rechecks the extracted source integrity against the host-provided policy before linking modules.

## Archive extraction is a separate trust boundary

The client intentionally does not parse or extract tar archives in the host process. The `unpackArchive` callback is required and must be backed by a separately isolated, resource-limited package inspection/extraction service. It must return only a bounded `Map` or plain object of relative file paths to UTF-8 source bytes/text. Never implement this adapter by running a host `tar` command against untrusted registry bytes.

The registry package infrastructure now also exports `createOciSourceSnapshotUnpacker()` from `@vundeka/registry-infrastructure/oci-validator`. It runs a separate `vundeka-package-snapshotter` command in a digest-pinned, no-network container, writes the manifest to a size-limited container tmpfs, then copies only the completed `snapshot.json` back for strict host-side validation. It does not extract files on the host. See [the OCI source snapshotter contract](./OCI-SOURCE-SNAPSHOTTER.md) for the output schema and security requirements.

The strict USTAR snapshotter CLI and Dockerfile are now included under `infrastructure/registry/snapshotter/`. Build it with a caller-supplied digest-pinned Node base image. The existing validator image runs `vundeka-package-validator` and is **not** automatically compatible. End-to-end registry source loading remains incomplete until the new image is built, scanned, signed and published by digest. The host-side adapter and test contract are implemented in this phase, but the Docker path must not be enabled with an image that lacks that command.

The registry infrastructure itself remains alpha. Its security gates in `infrastructure/registry/SECURITY.md` still apply; this client does not make the public registry production-ready or replace the registry's own signature, storage, API and sandbox operational controls.
