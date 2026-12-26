import { constants as fsConstants } from "node:fs";
import { open, lstat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const BLOCK_SIZE = 512;
const SNAPSHOT_FORMAT = "vundeka.package.source-snapshot.v1";
const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
const MAX_FILES = 20_000;
const MAX_ARCHIVE_ENTRIES = 65_536;
const MAX_FILE_BYTES = 16_777_216;
const MAX_TOTAL_BYTES = 134_217_728;
const MAX_JSON_BYTES = 268_435_456;

function fail(message) {
  throw new Error(message);
}

function allZero(bytes) {
  for (const byte of bytes) if (byte !== 0) return false;
  return true;
}

function decodeField(bytes, label) {
  const nul = bytes.indexOf(0);
  const end = nul < 0 ? bytes.length : nul;
  if (nul >= 0 && !allZero(bytes.subarray(nul))) fail("Tar " + label + " contains data after its NUL terminator.");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, end));
  } catch {
    fail("Tar " + label + " is not valid UTF-8.");
  }
}

function parseOctal(bytes, label) {
  if (bytes[0] & 0x80) fail("Tar " + label + " uses an unsupported base-256 number.");
  // Numeric USTAR fields may use a trailing NUL followed by a space; unlike
  // name fields, that space is part of the standard field representation.
  const raw = String.fromCharCode(...bytes).replace(/\0.*$/s, "").trim();
  if (!raw) return 0;
  if (!/^[0-7]+$/.test(raw)) fail("Tar " + label + " is not a valid octal number.");
  const value = Number.parseInt(raw, 8);
  if (!Number.isSafeInteger(value) || value < 0) fail("Tar " + label + " is outside the supported integer range.");
  return value;
}

function validatePath(rawPath, directory) {
  let path = rawPath;
  if (directory && path.endsWith("/")) path = path.slice(0, -1);
  if (!path || path.length > 1024 || path.startsWith("/") ||
      path.includes("\\") || path.includes(String.fromCharCode(0)) ||
      path.includes("?") || path.includes("#")) {
    fail("Tar contains an invalid relative package path.");
  }
  const parts = path.split("/");
  if (parts.some(part => !part || part === "." || part === "..")) {
    fail("Tar paths cannot contain empty, dot or parent-directory segments.");
  }
  if (parts.some(part => [".git", "node_modules", "vundeka_modules", "__vundeka_packages__", ".vundeka"].includes(part))) {
    fail("Tar contains a reserved package path.");
  }
  const leaf = parts.at(-1);
  if (leaf === ".env" || (leaf.startsWith(".env.") && leaf !== ".env.example")) {
    fail("Tar must not contain environment files.");
  }
  return path;
}

function verifyHeaderChecksum(header) {
  const expected = parseOctal(header.subarray(148, 156), "checksum");
  let actual = 0;
  for (let index = 0; index < BLOCK_SIZE; index += 1) {
    actual += index >= 148 && index < 156 ? 32 : header[index];
  }
  if (actual !== expected) fail("Tar header checksum verification failed.");
}

function headerPath(header) {
  const name = decodeField(header.subarray(0, 100), "name");
  const prefix = decodeField(header.subarray(345, 500), "prefix");
  if (!name) fail("Tar contains an empty entry name.");
  return prefix ? prefix + "/" + name : name;
}

/**
 * Parse a deliberately narrow POSIX USTAR archive without extracting it.
 * Only regular files and directory entries are supported. Links, devices,
 * FIFOs, PAX and GNU extension headers are rejected.
 */
export function createSourceSnapshotFromTar(archive, {
  maxFiles = 2048,
  maxFileBytes = 1_048_576,
  maxTotalBytes = 10_485_760,
  maxJsonBytes = 64 * 1024 * 1024
} = {}) {
  if (!(archive instanceof Uint8Array) || archive.byteLength < BLOCK_SIZE * 2 ||
      archive.byteLength > MAX_ARCHIVE_BYTES) {
    throw new TypeError("Tar input must be a bounded non-empty archive of at least two blocks.");
  }
  if (!Number.isSafeInteger(maxFiles) || maxFiles < 1 || maxFiles > MAX_FILES ||
      !Number.isSafeInteger(maxFileBytes) || maxFileBytes < 1 || maxFileBytes > MAX_FILE_BYTES ||
      !Number.isSafeInteger(maxTotalBytes) || maxTotalBytes < maxFileBytes || maxTotalBytes > MAX_TOTAL_BYTES ||
      !Number.isSafeInteger(maxJsonBytes) || maxJsonBytes < 1024 || maxJsonBytes > MAX_JSON_BYTES) {
    throw new RangeError("Snapshotter resource limits are invalid.");
  }

  const files = new Map();
  const directories = new Set();
  let totalBytes = 0;
  let archiveEntries = 0;
  const maxArchiveEntries = Math.min(MAX_ARCHIVE_ENTRIES, maxFiles * 4 + 256);
  let offset = 0;
  let ended = false;

  while (offset + BLOCK_SIZE <= archive.byteLength) {
    const header = archive.subarray(offset, offset + BLOCK_SIZE);
    if (allZero(header)) {
      if (offset + BLOCK_SIZE * 2 > archive.byteLength ||
          !allZero(archive.subarray(offset + BLOCK_SIZE, offset + BLOCK_SIZE * 2))) {
        fail("Tar archive must terminate with two consecutive zero blocks.");
      }
      ended = true;
      offset += BLOCK_SIZE * 2;
      if (!allZero(archive.subarray(offset))) fail("Tar contains non-zero bytes after its end markers.");
      break;
    }

    archiveEntries += 1;
    if (archiveEntries > maxArchiveEntries) fail("Tar exceeds max-archive-entries.");
    verifyHeaderChecksum(header);
    const magic = decodeField(header.subarray(257, 263), "magic");
    const version = decodeField(header.subarray(263, 265), "version");
    if (magic !== "ustar" || version !== "00") {
      fail("Only POSIX USTAR archives with version 00 are supported.");
    }

    const rawPath = headerPath(header);
    const type = header[156] === 0 ? "0" : String.fromCharCode(header[156]);
    const size = parseOctal(header.subarray(124, 136), "size");
    const dataOffset = offset + BLOCK_SIZE;
    const paddedSize = Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE;
    const nextOffset = dataOffset + paddedSize;
    if (!Number.isSafeInteger(nextOffset) || nextOffset > archive.byteLength) {
      fail("Tar entry data is truncated or has an invalid size.");
    }

    if (type === "5") {
      if (size !== 0) fail("Tar directory entries must not contain file data.");
      const directory = validatePath(rawPath, true);
      if (files.has(directory) || directories.has(directory)) {
        fail("Tar contains a duplicate or file/directory-colliding directory path.");
      }
      const directoryParts = directory.split("/");
      for (let index = 1; index < directoryParts.length; index += 1) {
        const parent = directoryParts.slice(0, index).join("/");
        if (files.has(parent)) fail("Tar contains a file/directory-colliding path.");
      }
      directories.add(directory);
    } else if (type === "0") {
      const path = validatePath(rawPath, false);
      if (files.has(path) || directories.has(path) ||
          [...files.keys()].some(existing => existing.startsWith(path + "/")) ||
          [...directories].some(existing => existing.startsWith(path + "/"))) {
        fail("Tar contains a duplicate or file/directory-colliding path.");
      }
      const parts = path.split("/");
      for (let index = 1; index < parts.length; index += 1) {
        const parent = parts.slice(0, index).join("/");
        if (files.has(parent)) fail("Tar contains a file/directory-colliding path.");
      }
      if (size > maxFileBytes) fail("Tar file " + path + " exceeds max-file-bytes.");
      if (files.size + 1 > maxFiles) fail("Tar exceeds max-files.");
      totalBytes += size;
      if (totalBytes > maxTotalBytes) fail("Tar exceeds max-total-bytes.");
      const data = archive.subarray(dataOffset, dataOffset + size);
      let content;
      try {
        content = new TextDecoder("utf-8", { fatal: true }).decode(data);
      } catch {
        fail("Tar file " + path + " is not valid UTF-8 text.");
      }
      files.set(path, content);
    } else {
      fail("Tar entry type " + JSON.stringify(type) + " is not supported; links and special files are forbidden.");
    }
    offset = nextOffset;
  }

  if (!ended) fail("Tar archive is missing its required end markers.");
  if (!files.has("package.json")) fail("Tar archive is missing package.json at its root.");
  const snapshot = {
    format: SNAPSHOT_FORMAT,
    files: [...files.entries()].map(([path, content]) => ({ path, content }))
  };
  const json = JSON.stringify(snapshot);
  const jsonBytes = new TextEncoder().encode(json);
  if (jsonBytes.byteLength > maxJsonBytes) fail("Snapshot JSON exceeds max-json-bytes.");
  return { json, byteLength: jsonBytes.byteLength, fileCount: files.size, totalBytes };
}

function parseArgs(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || !value || value.startsWith("--") || values.has(key)) {
      throw new Error("Snapshotter arguments must be unique --name value pairs.");
    }
    values.set(key, value);
    index += 1;
  }
  const required = ["--input", "--output", "--max-files", "--max-file-bytes", "--max-total-bytes", "--max-json-bytes"];
  for (const key of required) if (!values.has(key)) throw new Error("Missing required argument " + key + ".");
  if (values.get("--input") !== "/input/package.tar" || values.get("--output") !== "/output/snapshot.json") {
    throw new Error("Snapshotter input and output paths must use the isolated container contract.");
  }
  const integer = key => {
    const raw = values.get(key);
    if (!/^[1-9][0-9]*$/.test(raw)) throw new Error(key + " must be a positive integer.");
    const parsed = Number(raw);
    if (!Number.isSafeInteger(parsed)) throw new Error(key + " is outside the supported integer range.");
    return parsed;
  };
  return {
    input: values.get("--input"),
    output: values.get("--output"),
    maxFiles: integer("--max-files"),
    maxFileBytes: integer("--max-file-bytes"),
    maxTotalBytes: integer("--max-total-bytes"),
    maxJsonBytes: integer("--max-json-bytes")
  };
}

async function readArchive(inputPath) {
  const handle = await open(inputPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1 || info.size < BLOCK_SIZE * 2 || info.size > MAX_ARCHIVE_BYTES) {
      throw new Error("Input package archive is not a bounded regular file.");
    }
    const bytes = await handle.readFile();
    if (bytes.byteLength !== info.size) throw new Error("Input package archive changed while being read.");
    return bytes;
  } finally {
    await handle.close();
  }
}

async function writeSnapshot(outputPath, json, maxBytes) {
  const outputDirectory = resolve(outputPath, "..");
  const info = await lstat(outputDirectory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Snapshot output directory must be a real directory.");
  const bytes = new TextEncoder().encode(json);
  if (bytes.byteLength > maxBytes) throw new Error("Snapshot JSON exceeds max-json-bytes.");
  await writeFile(outputPath, bytes, { flag: "wx", mode: 0o600 });
}

export async function runSnapshotter(args = process.argv.slice(2)) {
  const options = parseArgs(args);
  const archive = await readArchive(options.input);
  const snapshot = createSourceSnapshotFromTar(archive, options);
  await writeSnapshot(options.output, snapshot.json, options.maxJsonBytes);
  return { fileCount: snapshot.fileCount, totalBytes: snapshot.totalBytes, snapshotBytes: snapshot.byteLength };
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  runSnapshotter().catch(error => {
    process.stderr.write("Vundeka package snapshotter: " + String(error?.message || error).slice(0, 2000) + "\n");
    process.exitCode = 1;
  });
}
