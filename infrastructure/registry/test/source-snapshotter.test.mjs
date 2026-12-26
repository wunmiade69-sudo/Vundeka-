import test from "node:test";
import assert from "node:assert/strict";
import {
  createSourceSnapshotFromTar
} from "../snapshotter/cli.mjs";

function writeOctal(header, offset, width, value) {
  const field = value.toString(8).padStart(width - 1, "0") + "\0";
  Buffer.from(field, "ascii").copy(header, offset, 0, width);
}

function makeHeader({ path, size = 0, type = "0" }) {
  const header = Buffer.alloc(512);
  Buffer.from(path, "utf8").copy(header, 0);
  writeOctal(header, 100, 8, type === "5" ? 0o755 : 0o644);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, 0);
  header.fill(0x20, 148, 156);
  header[156] = type.charCodeAt(0);
  Buffer.from("ustar\0", "ascii").copy(header, 257);
  Buffer.from("00", "ascii").copy(header, 263);
  let checksum = 0;
  for (const byte of header) checksum += byte;
  Buffer.from(checksum.toString(8).padStart(6, "0") + "\0 ", "ascii").copy(header, 148);
  return header;
}

function createUstar(entries) {
  const chunks = [];
  for (const entry of entries) {
    const type = entry.type ?? "0";
    const data = type === "0"
      ? (Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content ?? "", "utf8"))
      : Buffer.alloc(0);
    const header = makeHeader({ path: entry.path, size: data.byteLength, type });
    chunks.push(header);
    if (data.byteLength) {
      chunks.push(data);
      const padding = (512 - (data.byteLength % 512)) % 512;
      if (padding) chunks.push(Buffer.alloc(padding));
    }
  }
  chunks.push(Buffer.alloc(1024));
  return new Uint8Array(Buffer.concat(chunks));
}

const packageManifest = JSON.stringify({
  name: "@studio/ui-kit",
  version: "1.2.3",
  vundeka: { format: 1, type: "source", exports: { ".": "./src/index.vdk" } }
});

test("snapshotter parses regular USTAR files and explicit directories without extracting to disk", () => {
  const archive = createUstar([
    { path: "src/", type: "5" },
    { path: "package.json", content: packageManifest },
    { path: "src/index.vdk", content: 'export component Card(title) { text(title) }' }
  ]);
  const result = createSourceSnapshotFromTar(archive, {
    maxFiles: 8,
    maxFileBytes: 4096,
    maxTotalBytes: 8192,
    maxJsonBytes: 16_384
  });
  const snapshot = JSON.parse(result.json);
  assert.equal(snapshot.format, "vundeka.package.source-snapshot.v1");
  assert.equal(result.fileCount, 2);
  assert.equal(result.totalBytes, Buffer.byteLength(packageManifest) + Buffer.byteLength('export component Card(title) { text(title) }'));
  assert.deepEqual(snapshot.files.map(item => item.path), ["package.json", "src/index.vdk"]);
  assert.equal(snapshot.files[1].content, 'export component Card(title) { text(title) }');
});

test("snapshotter rejects symlink, hardlink, device, FIFO, PAX and GNU extension entries", () => {
  for (const type of ["1", "2", "3", "4", "6", "L", "K", "x", "g"]) {
    const archive = createUstar([
      { path: "package.json", content: packageManifest },
      { path: "unsafe-entry", type }
    ]);
    assert.throws(() => createSourceSnapshotFromTar(archive), /entry type/);
  }
});

test("snapshotter rejects traversal, absolute, duplicate and file/directory-colliding paths", () => {
  for (const path of ["../outside.vdk", "/absolute.vdk", "src/./index.vdk", "src//index.vdk", ".env"]) {
    const archive = createUstar([
      { path: "package.json", content: packageManifest },
      { path, content: "bad" }
    ]);
    assert.throws(() => createSourceSnapshotFromTar(archive));
  }

  const duplicate = createUstar([
    { path: "package.json", content: packageManifest },
    { path: "src/index.vdk", content: "first" },
    { path: "src/index.vdk", content: "second" }
  ]);
  assert.throws(() => createSourceSnapshotFromTar(duplicate), /duplicate|colliding/);

  const collision = createUstar([
    { path: "package.json", content: packageManifest },
    { path: "src/index.vdk", content: "child" },
    { path: "src", content: "parent file" }
  ]);
  assert.throws(() => createSourceSnapshotFromTar(collision), /colliding/);

  const nestedDirectoryCollision = createUstar([
    { path: "package.json", content: packageManifest },
    { path: "src/sub/", type: "5" },
    { path: "src", content: "parent file" }
  ]);
  assert.throws(() => createSourceSnapshotFromTar(nestedDirectoryCollision), /colliding/);

  const directoryUnderFileCollision = createUstar([
    { path: "package.json", content: packageManifest },
    { path: "src", content: "parent file" },
    { path: "src/sub/", type: "5" }
  ]);
  assert.throws(() => createSourceSnapshotFromTar(directoryUnderFileCollision), /colliding/);
});

test("snapshotter validates checksums, archive end markers and UTF-8 content", () => {
  const archive = createUstar([
    { path: "package.json", content: packageManifest },
    { path: "src/index.vdk", content: "good" }
  ]);
  const badChecksum = new Uint8Array(archive);
  badChecksum[0] ^= 1;
  assert.throws(() => createSourceSnapshotFromTar(badChecksum), /checksum/);

  const noEnd = archive.slice(0, -1024);
  assert.throws(() => createSourceSnapshotFromTar(noEnd), /end markers/);

  const invalidUtf8 = createUstar([
    { path: "package.json", content: packageManifest },
    { path: "src/invalid.vdk", content: Buffer.from([0xc3, 0x28]) }
  ]);
  assert.throws(() => createSourceSnapshotFromTar(invalidUtf8), /not valid UTF-8/);
});

test("snapshotter bounds total tar headers including directory-only entries", () => {
  const entries = [{ path: "package.json", content: packageManifest }];
  for (let index = 0; index < 260; index += 1) {
    entries.push({ path: "directory-" + index + "/", type: "5" });
  }
  const archive = createUstar(entries);
  assert.throws(() => createSourceSnapshotFromTar(archive, {
    maxFiles: 1,
    maxFileBytes: 4096,
    maxTotalBytes: 8192,
    maxJsonBytes: 16_384
  }), /max-archive-entries/);
});

test("snapshotter enforces per-file, aggregate, file-count and JSON limits", () => {
  const archive = createUstar([
    { path: "package.json", content: packageManifest },
    { path: "src/index.vdk", content: "x".repeat(100) }
  ]);
  assert.throws(() => createSourceSnapshotFromTar(archive, {
    maxFiles: 8,
    maxFileBytes: 32,
    maxTotalBytes: 4096,
    maxJsonBytes: 8192
  }), /max-file-bytes/);
  const combinedSourceBytes = Buffer.byteLength(packageManifest) + 100;
  assert.throws(() => createSourceSnapshotFromTar(archive, {
    maxFiles: 8,
    maxFileBytes: combinedSourceBytes - 1,
    maxTotalBytes: combinedSourceBytes - 1,
    maxJsonBytes: 8192
  }), /max-total-bytes/);
  assert.throws(() => createSourceSnapshotFromTar(archive, {
    maxFiles: 1,
    maxFileBytes: 4096,
    maxTotalBytes: 8192,
    maxJsonBytes: 8192
  }), /max-files/);
  const largeSnapshotArchive = createUstar([
    { path: "package.json", content: packageManifest },
    { path: "src/index.vdk", content: "x".repeat(1200) }
  ]);
  assert.throws(() => createSourceSnapshotFromTar(largeSnapshotArchive, {
    maxFiles: 8,
    maxFileBytes: 4096,
    maxTotalBytes: 8192,
    maxJsonBytes: 1024
  }), /max-json-bytes/);
});
