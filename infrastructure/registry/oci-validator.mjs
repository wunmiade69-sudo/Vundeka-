import { spawn } from "node:child_process";
import { chmod, lstat, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const IMAGE = /^.+@sha256:[a-f0-9]{64}$/;

export function validatorArgs({ image, inputDir, outputDir, memory = "256m", cpus = "1", pids = 64 }) {
  if (typeof image !== "string" || !IMAGE.test(image)) throw new TypeError("Validator image must be pinned by sha256 digest");
  if (typeof inputDir !== "string" || !inputDir.startsWith("/") || typeof outputDir !== "string" || !outputDir.startsWith("/")) {
    throw new TypeError("Input and output directories must be absolute host paths");
  }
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
    try {
      await mkdir(root, { recursive: true, mode: 0o700 });
    const rootInfo = await lstat(root);
    if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error('Quarantine root must be a real directory.');
    const work = await mkdtemp(join(root, 'upload-'));
    const inputDir = join(work, 'input');
    const outputDir = join(work, 'output');
    try {
      await mkdir(inputDir, { mode: 0o755 });
      await chmod(work, 0o755);
      await chmod(inputDir, 0o755);
      await writeFile(join(inputDir, 'package.tar'), artifact, { flag: 'wx', mode: 0o444 });
      await runValidator({
        image, inputDir, outputDir, docker, timeoutMs, memory, cpus, pids
      });
      return Object.freeze({ valid: true });
    } finally {
      await rm(work, { recursive: true, force: true });
      active -= 1;
    }
    } catch (error) {
      active -= 1;
      throw error;
    }
  };
}
