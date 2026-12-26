# Isolated OCI source snapshotter contract

The registry package source client needs extracted UTF-8 Vundeka package files after verifying the signed registry metadata and archive digest. The existing `createOciArtifactValidator()` remains a validation-only callback: it stages the archive in a read-only input mount and returns `{ valid: true }`. It does not export source files.

`createOciSourceSnapshotUnpacker()` adds a separate, opt-in adapter for an OCI image that implements the versioned `vundeka-package-snapshotter` command. It does not alter the registry publish validator or run a tar extraction command on the host.

## Container execution boundary

The adapter requires a digest-pinned image and runs it with:

- No network access, read-only root filesystem, all Linux capabilities dropped, no-new-privileges, non-root UID/GID 65532, and bounded PID, CPU and memory limits.
- A read-only bind mount containing only `/input/package.tar`.
- A size-limited, non-executable, no-suid, no-device `/output` tmpfs. The tmpfs size is set to the configured maximum JSON snapshot size.
- A bounded wall-clock timeout and bounded diagnostic output.
- No Docker socket, host credentials, registry credentials or package-manager cache inside the container.

After the container exits successfully, the host copies only `/output/snapshot.json` from the exited container. It removes the container in a `finally` path. The host verifies that the copied output is one regular file (no symlink or hard link), checks its size, parses strict UTF-8 JSON, validates the manifest shape, rejects unsafe/duplicate/colliding paths, and applies file-count, per-file and aggregate byte limits before returning a `Map<string,string>`.

The returned `Map` is the `unpackArchive` result required by `createRegistryPackageSourceClient()`. The registry client still checks the package manifest, exact coordinates, export declarations, SHA-256 source integrity and source files after unpacking.

## Snapshot manifest

The only accepted output is one UTF-8 JSON object matching [source-snapshot.schema.json](./schemas/source-snapshot.schema.json):

```json
{
  "format": "vundeka.package.source-snapshot.v1",
  "files": [
    {
      "path": "package.json",
      "content": "{\"name\":\"@studio/ui-kit\",\"version\":\"1.2.3\",\"vundeka\":{\"format\":1,\"type\":\"source\",\"exports\":{\".\":\"./src/index.vdk\"}}}"
    },
    {
      "path": "src/index.vdk",
      "content": "export component Card(title) { text(title) }"
    }
  ]
}
```

File entries are an array to make duplicate paths detectable. Contents must be valid UTF-8 strings. The host rejects absolute paths, backslashes, NULs, query/fragment characters, empty segments, dot/parent segments, reserved directories, environment files, duplicate paths and file/directory collisions. The registry client subsequently requires `package.json`, verifies the Vundeka source package manifest and ensures all declared export targets exist.

The snapshotter must itself reject, before writing output, archive entries that are symlinks, hard links, devices, FIFOs, sparse files, absolute paths, traversal paths, duplicate normalized paths, malformed headers, invalid UTF-8, oversized files, too many files or aggregate extraction overages. It may return regular UTF-8 source files only. It must never execute package code, lifecycle scripts, build hooks or package-supplied binaries. It also limits total tar headers, including directory-only entries, independently of the regular-file count.

## Node-side usage

```js
import {
  createOciSourceSnapshotUnpacker
} from "@vundeka/registry-infrastructure/oci-validator";
import {
  createRegistryPackageSourceClient
} from "@vundeka/registry-infrastructure/package-source-client";

const unpackArchive = createOciSourceSnapshotUnpacker({
  // Must be a signed, scanned, digest-pinned image that implements
  // vundeka-package-snapshotter and this snapshot manifest contract.
  image: "registry.example/vundeka-snapshotter@sha256:[64 lowercase hex characters]",
  maxFiles: 2048,
  maxFileBytes: 1_048_576,
  maxTotalBytes: 10_485_760,
  maxSnapshotJsonBytes: 67_108_864
});

const registryClient = createRegistryPackageSourceClient({
  registryUrl: "https://registry.example.com/",
  trustedKeys,
  unpackArchive
});
```

The existing image used by `createOciArtifactValidator()` is not automatically compatible. It currently runs `vundeka-package-validator`, whereas this adapter requires the separately versioned `vundeka-package-snapshotter` entrypoint. Do not point the new adapter at the old validator image or claim source snapshots are available until the snapshotter image is built, scanned, signed, published and pinned by digest.

## Current implementation status

This repository contains the host-side execution adapter, a strict USTAR parser/CLI, a Dockerfile that requires a caller-supplied digest-pinned Node base image, the output schema and hostile-archive tests. It does **not** contain a built or published snapshotter image digest. Source extraction must not be enabled in a production deployment until the image is built reproducibly, tested with hostile archives, vulnerability-scanned, signed and pinned by digest. The existing publish-validation callback remains unchanged and should continue using `createOciArtifactValidator()`.
