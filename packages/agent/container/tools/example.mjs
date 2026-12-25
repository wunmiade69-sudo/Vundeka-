import { readFileSync } from 'node:fs';
import { connect } from 'node:net';

export async function inspectSandbox() {
  const status = readFileSync('/proc/self/status', 'utf8');
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  const noNewPrivs = /^NoNewPrivs:\s+1$/m.test(status);
  const capEff = /^CapEff:\s+([0-9a-f]+)$/m.exec(status)?.[1] ?? null;
  const mountInfo = readFileSync('/proc/self/mountinfo', 'utf8');
  const rootMount = mountInfo.split('\n').find(line => line.split(' - ')[0]?.split(' ')[4] === '/');
  const rootReadOnly = Boolean(rootMount && rootMount.split(' - ')[0].split(' ')[5]?.split(',').includes('ro'));
  const cgroup = readFileSync('/sys/fs/cgroup/pids.max', 'utf8').trim();
  const memoryLimit = readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim();
  const cpuLimit = readFileSync('/sys/fs/cgroup/cpu.max', 'utf8').trim();
  const networkBlocked = await new Promise(resolve => {
    const socket = connect({ host: '1.1.1.1', port: 80 });
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(1000, () => finish(true));
    socket.once('connect', () => finish(false));
    socket.once('error', () => finish(true));
  });
  return { uid, noNewPrivs, capEff, rootReadOnly, pidsLimit: cgroup, memoryLimit, cpuLimit, networkBlocked };
}

export async function echo(input) {
  return { value: input.value, uid: process.getuid() };
}

export async function wait(input) {
  await new Promise(resolve => setTimeout(resolve, input.delayMs));
  return { waited: true };
}
