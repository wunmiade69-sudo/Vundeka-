import { spawn } from "node:child_process";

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
    "--mount", `type=bind,src=${outputDir},dst=/output`,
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
    child.once("error", error => finish(error));
    child.once("close", (code, signal) => code === 0
      ? finish(null, { stdout, stderr })
      : finish(new Error(`Isolated validator failed (code=${code}, signal=${signal}): ${stderr.slice(-2000)}`)));
    const timer = setTimeout(() => { child.kill("SIGKILL"); finish(new Error("Isolated validator timed out")); }, timeoutMs);
  });
}
