import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, open, readdir, rm, writeFile } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const IMAGE = /^.+@sha256:[a-f0-9]{64}$/;

function assertSafeDockerPath(value, label) {
  if (typeof value !== "string" || !value.startsWith("/") ||
      value.includes(",") || value.includes(String.fromCharCode(0)) ||
      value.includes("\\n") || value.includes("\\r")) {
    throw new TypeError(label + " must be an absolute path without Docker mount delimiters or control characters.");
  }
}

export function validatorArgs({ image, inputDir, outputDir, memory = "256m", cpus = "1", pids = 64 }) {
  if (typeof image !== "string" || !IMAGE.test(image)) throw new TypeError("Validator image must be pinned by sha256 digest");
  assertSafeDockerPath(inputDir, "Validator input directory");
  assertSafeDockerPath(outputDir, "Validator output directory");
  if (!/^\d+(m|g)$/.test(memory) || !/^\d+(\.\d+)?$/.test(String(cpus)) || !Number.isInteger(pids) || pids < 1 || pids > 256) {
    throw new TypeError("Invalid validator resource limits");
  }
  return [
    "run", "--rm", "--network=none", "--read-only", "--cap-drop=ALL",
    "--security-opt=no-new-privileges", "--pids-limit", String(pids),
    "--memory", memory, "--cpus", String(cpus), "--user", "65532:65532",
    "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=16m",
    "--mount", `type=bind,src=${inputDir},dst=/input,readonly`,
    "--tmpfs", "/output:rw,noexec,nosuid,nodev,size=64m,mode=1777",
    "--env", "HOME=/tmp", "--env", "TMPDIR=/tmp", image,
    "vundeka-package-validator", "--input", "/input", "--output", "/output"
  ];
}

export function runOciValidator(options) {
  const { docker = "docker", timeoutMs = 15_000, ...limits } = options ?? {};
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120_000) throw new RangeError("Invalid validator timeout");
  const args = validatorArgs(limits);
  return new Promise((resolve, reject) => {
    const child = spawn(docker, args, { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" } });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(result);
    };
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout = (stdout + chunk).slice(-32_768); });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr = (stderr + chunk).slice(-32_768); });
    child.once("error", error => {
      error.validatorCode = 'VALIDATOR_UNAVAILABLE';
      finish(error);
    });
    child.once("close", (code, signal) => {
      if (code === 0) return finish(null, { stdout, stderr });
      const error = new Error(`Isolated validator failed (code=${code}, signal=${signal}): ${stderr.slice(-2000)}`);
      error.validatorCode = [125, 126, 127].includes(code) ? 'VALIDATOR_UNAVAILABLE' : 'VALIDATION_REJECTED';
      finish(error);
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      const error = new Error("Isolated validator timed out");
      error.validatorCode = 'VALIDATION_REJECTED';
      finish(error);
    }, timeoutMs);
  });
}


/**
 * Creates the archive-validation callback expected by registry-service.
 * Untrusted tar bytes are written but never extracted by the host process.
 * Extraction/inspection happens only in a pinned, networkless OCI container.
 */
export function createOciArtifactValidator({
  image,
  quarantineRoot = join(tmpdir(), 'vundeka-registry-quarantine'),
  docker = 'docker',
  timeoutMs = 15_000,
  memory = '256m',
  cpus = '1',
  pids = 64,
  runValidator = runOciValidator,
  maxConcurrent = 2
} = {}) {
  if (typeof quarantineRoot !== 'string' || !quarantineRoot.startsWith('/')) {
    throw new TypeError('Quarantine root must be an absolute path.');
  }
  if (typeof runValidator !== 'function') throw new TypeError('runValidator must be a function.');
  if (!Number.isSafeInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 16) {
    throw new RangeError('Invalid validator concurrency limit.');
  }
  // Validate all fixed container arguments before accepting any upload.
  validatorArgs({ image, inputDir: '/input-check', outputDir: '/output-check', memory, cpus, pids });
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120_000) {
    throw new RangeError('Invalid validator timeout');
  }

  const root = resolve(quarantineRoot);
  let active = 0;
  return async function validateArtifact(artifact) {
    if (!(artifact instanceof Uint8Array) || artifact.byteLength < 1 || artifact.byteLength > 50 * 1024 * 1024) {
      throw new TypeError('Validator input must be a bounded non-empty package archive.');
    }
    if (active >= maxConcurrent) {
      const error = new Error('Archive validator is at its concurrency limit.');
      error.validatorCode = 'VALIDATOR_BUSY';
      throw error;
    }
    active += 1;
    let work;
    try {
      await mkdir(root, { recursive: true, mode: 0o700 });
      const rootInfo = await lstat(root);
      if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error('Quarantine root must be a real directory.');
      work = await mkdtemp(join(root, 'upload-'));
      const inputDir = join(work, 'input');
      const outputDir = join(work, 'output');
      await mkdir(inputDir, { mode: 0o755 });
      await chmod(work, 0o755);
      await chmod(inputDir, 0o755);
      await writeFile(join(inputDir, 'package.tar'), artifact, { flag: 'wx', mode: 0o444 });
      await runValidator({ image, inputDir, outputDir, docker, timeoutMs, memory, cpus, pids });
      return Object.freeze({ valid: true });
    } finally {
      try {
        if (work) await rm(work, { recursive: true, force: true });
      } finally {
        active -= 1;
      }
    }
  };
}


const SOURCE_SNAPSHOT_FORMAT = "vundeka.package.source-snapshot.v1";
const MAX_SOURCE_SNAPSHOT_FILES = 20_000;
const MAX_SOURCE_SNAPSHOT_FILE_BYTES = 16_777_216;
const MAX_SOURCE_SNAPSHOT_TOTAL_BYTES = 134_217_728;
const MAX_SOURCE_SNAPSHOT_JSON_BYTES = 268_435_456;

function validateSnapshotLimits({
  maxFiles = 2048,
  maxFileBytes = 1_048_576,
  maxTotalBytes = 10_485_760,
  maxSnapshotJsonBytes = 64 * 1024 * 1024
} = {}) {
  if (!Number.isSafeInteger(maxFiles) || maxFiles < 1 || maxFiles > MAX_SOURCE_SNAPSHOT_FILES ||
      !Number.isSafeInteger(maxFileBytes) || maxFileBytes < 1 || maxFileBytes > MAX_SOURCE_SNAPSHOT_FILE_BYTES ||
      !Number.isSafeInteger(maxTotalBytes) || maxTotalBytes < maxFileBytes || maxTotalBytes > MAX_SOURCE_SNAPSHOT_TOTAL_BYTES ||
      !Number.isSafeInteger(maxSnapshotJsonBytes) || maxSnapshotJsonBytes < 1024 ||
      maxSnapshotJsonBytes > MAX_SOURCE_SNAPSHOT_JSON_BYTES) {
    throw new RangeError("Invalid isolated source snapshot limits.");
  }
  return { maxFiles, maxFileBytes, maxTotalBytes, maxSnapshotJsonBytes };
}

/**
 * Arguments for the separately versioned snapshotter image command.
 *
 * The snapshotter writes one bounded JSON manifest to the host-provided output
 * directory. The normal validation command above remains unchanged.
 */
export function sourceSnapshotterArgs({
  image,
  inputDir,
  outputDir,
  containerName = "vundeka-source-snapshot",
  memory = "256m",
  cpus = "1",
  pids = 64,
  ...snapshotLimits
}) {
  if (typeof image !== "string" || !IMAGE.test(image)) {
    throw new TypeError("Snapshotter image must be pinned by sha256 digest.");
  }
  assertSafeDockerPath(inputDir, "Snapshotter input directory");
  assertSafeDockerPath(outputDir, "Snapshotter output directory");
  if (typeof containerName !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(containerName)) {
    throw new TypeError("Snapshotter container name is invalid.");
  }
  if (!/^\d+(m|g)$/.test(memory) || !/^\d+(\.\d+)?$/.test(String(cpus)) ||
      !Number.isInteger(pids) || pids < 1 || pids > 256) {
    throw new TypeError("Invalid snapshotter resource limits.");
  }
  const limits = validateSnapshotLimits(snapshotLimits);
  return [
    "run", "--name", containerName, "--network=none", "--read-only", "--cap-drop=ALL",
    "--security-opt=no-new-privileges", "--pids-limit", String(pids),
    "--memory", memory, "--cpus", String(cpus), "--user", "65532:65532",
    "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=16m",
    "--tmpfs", `/output:rw,noexec,nosuid,nodev,size=${limits.maxSnapshotJsonBytes},mode=1777`,
    "--mount", `type=bind,src=${inputDir},dst=/input,readonly`,
    "--env", "HOME=/tmp", "--env", "TMPDIR=/tmp", image,
    "vundeka-package-snapshotter",
    "--input", "/input/package.tar",
    "--output", "/output/snapshot.json",
    "--max-files", String(limits.maxFiles),
    "--max-file-bytes", String(limits.maxFileBytes),
    "--max-total-bytes", String(limits.maxTotalBytes),
    "--max-json-bytes", String(limits.maxSnapshotJsonBytes)
  ];
}

/** Execute the digest-pinned source snapshotter and bound all captured output. */
async function runDockerCommand(docker, args, { timeoutMs, signal } = {}) {
  if (signal?.aborted) throw Object.assign(new Error("Docker command was aborted."), { validatorCode: "VALIDATOR_ABORTED" });
  return new Promise((resolvePromise, reject) => {
    const child = spawn(docker, args, {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" }
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      cleanup();
      error ? reject(error) : resolvePromise(result);
    };
    const onAbort = () => {
      child.kill("SIGKILL");
      finish(Object.assign(new Error("Docker command was aborted."), { validatorCode: "VALIDATOR_ABORTED" }));
    };
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout = (stdout + chunk).slice(-32_768); });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr = (stderr + chunk).slice(-32_768); });
    child.once("error", error => {
      error.validatorCode = "VALIDATOR_UNAVAILABLE";
      finish(error);
    });
    child.once("close", (code, closeSignal) => {
      if (code === 0) return finish(null, { stdout, stderr });
      const error = new Error(`Docker command failed (code=${code}, signal=${closeSignal}): ${stderr.slice(-2000)}`);
      error.validatorCode = [125, 126, 127].includes(code) ? "VALIDATOR_UNAVAILABLE" : "VALIDATION_REJECTED";
      finish(error);
    });
    signal?.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => {
      child.kill("SIGKILL");
      const error = new Error("Docker command timed out.");
      error.validatorCode = "VALIDATION_REJECTED";
      finish(error);
    }, timeoutMs);
  });
}

/**
 * Run the snapshotter with a size-limited tmpfs output and copy only the
 * completed snapshot manifest back after the container has exited.
 */
export async function runOciSourceSnapshotter(options) {
  const {
    docker = "docker",
    timeoutMs = 30_000,
    signal,
    ...limits
  } = options ?? {};
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120_000) {
    throw new RangeError("Invalid snapshotter timeout.");
  }
  const containerName = "vundeka-snapshot-" + randomUUID();
  const args = sourceSnapshotterArgs({ ...limits, containerName });
  try {
    await runDockerCommand(docker, args, { timeoutMs, signal });
    await runDockerCommand(docker, [
      "cp",
      containerName + ":/output/.",
      limits.outputDir
    ], { timeoutMs: Math.min(timeoutMs, 15_000), signal });
  } finally {
    // The run command intentionally omits --rm so the tmpfs manifest remains
    // available for docker cp. Always remove the exited container afterwards.
    await runDockerCommand(docker, ["rm", "-f", containerName], {
      timeoutMs: 5000
    }).catch(() => {});
  }
}
function validateSnapshotPath(path) {
  if (typeof path !== "string" || !path || path.length > 1024 || path.startsWith("/") ||
      path.includes(String.fromCharCode(92)) || path.includes(String.fromCharCode(0)) ||
      path.includes("?") || path.includes("#")) {
    throw new Error("Snapshot contains an invalid relative file path.");
  }
  const parts = path.split("/");
  if (parts.some(part => !part || part === "." || part === "..")) {
    throw new Error("Snapshot paths cannot contain empty, dot or parent-directory segments.");
  }
  if (parts.some(part => [".git", "node_modules", "vundeka_modules", "__vundeka_packages__", ".vundeka"].includes(part))) {
    throw new Error("Snapshot contains a reserved package path.");
  }
  const leaf = parts.at(-1);
  if (leaf === ".env" || (leaf.startsWith(".env.") && leaf !== ".env.example")) {
    throw new Error("Snapshot must not contain environment files.");
  }
  return path;
}

function normalizeSourceSnapshot(snapshot, limits) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot) ||
      Object.getPrototypeOf(snapshot) !== Object.prototype) {
    throw new Error("Snapshot manifest must be a plain JSON object.");
  }
  if (snapshot.format !== SOURCE_SNAPSHOT_FORMAT ||
      Object.keys(snapshot).some(key => !["format", "files"].includes(key)) ||
      !Array.isArray(snapshot.files)) {
    throw new Error("Snapshot manifest has an unsupported format or shape.");
  }
  if (snapshot.files.length < 1 || snapshot.files.length > limits.maxFiles) {
    throw new Error("Snapshot file count exceeds the configured limit.");
  }
  const files = new Map();
  let totalBytes = 0;
  const encoder = new TextEncoder();
  for (const entry of snapshot.files) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) ||
        Object.getPrototypeOf(entry) !== Object.prototype ||
        Object.keys(entry).some(key => !["path", "content"].includes(key)) ||
        typeof entry.path !== "string" || typeof entry.content !== "string") {
      throw new Error("Snapshot file entries must contain only string path and content fields.");
    }
    const path = validateSnapshotPath(entry.path);
    if (files.has(path) || [...files.keys()].some(existing => existing.startsWith(path + "/"))) {
      throw new Error("Snapshot contains a duplicate or file/directory-colliding path " + path + ".");
    }
    const segments = path.split("/");
    for (let index = 1; index < segments.length; index += 1) {
      const parent = segments.slice(0, index).join("/");
      if (files.has(parent)) throw new Error("Snapshot contains a file/directory-colliding path " + path + ".");
    }
    const bytes = encoder.encode(entry.content).byteLength;
    if (bytes > limits.maxFileBytes) {
      throw new Error("Snapshot file " + path + " exceeds maxFileBytes.");
    }
    totalBytes += bytes;
    if (totalBytes > limits.maxTotalBytes) {
      throw new Error("Snapshot exceeds maxTotalBytes.");
    }
    files.set(path, entry.content);
  }
  if (!files.has("package.json")) throw new Error("Snapshot is missing package.json.");
  return files;
}

async function readSnapshotManifest(outputDir, maxBytes) {
  const entries = await readdir(outputDir, { withFileTypes: true });
  if (entries.length !== 1 || entries[0].name !== "snapshot.json" || !entries[0].isFile()) {
    throw new Error("Snapshotter output directory must contain only one regular snapshot.json file.");
  }
  const path = join(outputDir, "snapshot.json");
  const handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1 || info.size < 2 || info.size > maxBytes) {
      throw new Error("Snapshot manifest file is not a bounded regular file.");
    }
    const bytes = await handle.readFile();
    if (bytes.byteLength !== info.size || bytes.byteLength > maxBytes) {
      throw new Error("Snapshot manifest changed or exceeded its configured size.");
    }
    let value;
    try {
      value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
      throw new Error("Snapshot manifest is not valid UTF-8 JSON.");
    }
    return value;
  } finally {
    await handle.close();
  }
}

/**
 * Create the unpackArchive callback used by createRegistryPackageSourceClient.
 *
 * This requires a separate digest-pinned image that implements the
 * vundeka-package-snapshotter command and writes the documented snapshot.json
 * output manifest. No untrusted archive is extracted by the host process.
 */
export function createOciSourceSnapshotUnpacker({
  image,
  quarantineRoot = join(tmpdir(), "vundeka-registry-snapshots"),
  docker = "docker",
  timeoutMs = 30_000,
  memory = "256m",
  cpus = "1",
  pids = 64,
  maxConcurrent = 2,
  maxFiles = 2048,
  maxFileBytes = 1_048_576,
  maxTotalBytes = 10_485_760,
  maxSnapshotJsonBytes = 64 * 1024 * 1024,
  runSnapshotter = runOciSourceSnapshotter
} = {}) {
  if (typeof quarantineRoot !== "string" || !quarantineRoot.startsWith("/")) {
    throw new TypeError("Snapshot quarantine root must be an absolute path.");
  }
  if (typeof runSnapshotter !== "function") throw new TypeError("runSnapshotter must be a function.");
  if (!Number.isSafeInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 16) {
    throw new RangeError("Invalid snapshotter concurrency limit.");
  }
  const limits = validateSnapshotLimits({ maxFiles, maxFileBytes, maxTotalBytes, maxSnapshotJsonBytes });
  sourceSnapshotterArgs({
    image,
    inputDir: "/input-check",
    outputDir: "/output-check",
    memory,
    cpus,
    pids,
    ...limits
  });
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120_000) {
    throw new RangeError("Invalid snapshotter timeout.");
  }

  const root = resolve(quarantineRoot);
  let active = 0;
  return async function unpackArchive(archive, context = {}, signal) {
    if (!(archive instanceof Uint8Array) || archive.byteLength < 1 || archive.byteLength > 50 * 1024 * 1024) {
      throw new TypeError("Snapshotter input must be a bounded non-empty package archive.");
    }
    if (active >= maxConcurrent) {
      const error = new Error("Package snapshotter is at its concurrency limit.");
      error.validatorCode = "VALIDATOR_BUSY";
      throw error;
    }
    active += 1;
    let work;
    try {
      await mkdir(root, { recursive: true, mode: 0o700 });
      const rootInfo = await lstat(root);
      if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) {
        throw new Error("Snapshot quarantine root must be a real directory.");
      }
      work = await mkdtemp(join(root, "snapshot-"));
      const inputDir = join(work, "input");
      const outputDir = join(work, "output");
      await mkdir(inputDir, { mode: 0o755 });
      await mkdir(outputDir, { mode: 0o700 });
      await chmod(work, 0o755);
      await chmod(inputDir, 0o755);
      await writeFile(join(inputDir, "package.tar"), archive, { flag: "wx", mode: 0o444 });

      const requestedLimits = {
        maxFiles: Math.min(limits.maxFiles, context?.maxFiles ?? limits.maxFiles),
        maxFileBytes: Math.min(limits.maxFileBytes, context?.maxFileBytes ?? limits.maxFileBytes),
        maxTotalBytes: Math.min(limits.maxTotalBytes, context?.maxTotalBytes ?? limits.maxTotalBytes),
        maxSnapshotJsonBytes: limits.maxSnapshotJsonBytes
      };
      validateSnapshotLimits(requestedLimits);
      await runSnapshotter({
        image, inputDir, outputDir, docker, timeoutMs, memory, cpus, pids,
        ...requestedLimits,
        signal
      });
      await chmod(outputDir, 0o700);
      const manifest = await readSnapshotManifest(outputDir, requestedLimits.maxSnapshotJsonBytes);
      return normalizeSourceSnapshot(manifest, requestedLimits);
    } catch (error) {
      if (signal?.aborted) {
        const aborted = new Error("Package source snapshot was aborted.");
        aborted.validatorCode = "VALIDATOR_ABORTED";
        throw aborted;
      }
      throw error;
    } finally {
      try {
        if (work) await rm(work, { recursive: true, force: true });
      } finally {
        active -= 1;
      }
    }
  };
}
