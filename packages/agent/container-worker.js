import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PREFIX = '__VUNDEKA_AGENT_RESULT__:';
const TOOL_ROOT = '/opt/vundeka/tools';
const EXPORT_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]{0,127}$/;

function send(payload) {
  const line = '\n' + PREFIX + JSON.stringify(payload) + '\n';
  process.stdout.write(line, () => process.exit(payload.ok ? 0 : 1));
}

function readRequest(maxBytes) {
  const chunks = [];
  let size = 0;
  return new Promise((resolve, reject) => {
    process.stdin.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new RangeError('input_limit_exceeded'));
        process.stdin.destroy();
        return;
      }
      chunks.push(chunk);
    });
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    process.stdin.on('error', reject);
  });
}

async function main() {
  const maxRequestBytes = 1048576;
  const raw = await readRequest(maxRequestBytes);
  const request = JSON.parse(raw);
  if (!request || typeof request !== 'object' || Array.isArray(request) ||
      typeof request.modulePath !== 'string' || typeof request.exportName !== 'string' ||
      !EXPORT_PATTERN.test(request.exportName) ||
      !Number.isSafeInteger(request.maxOutputBytes) ||
      request.maxOutputBytes < 1 || request.maxOutputBytes > 1048576) {
    throw new TypeError('invalid_request');
  }

  const requestedPath = path.posix.normalize(request.modulePath);
  if (!requestedPath.startsWith(TOOL_ROOT + '/') ||
      requestedPath !== request.modulePath) {
    throw new TypeError('module_outside_image_tool_directory');
  }
  const root = realpathSync(TOOL_ROOT);
  const modulePath = realpathSync(requestedPath);
  if (!modulePath.startsWith(root + path.sep)) {
    throw new TypeError('module_outside_image_tool_directory');
  }

  const module = await import(pathToFileURL(modulePath).href);
  const handler = module[request.exportName];
  if (typeof handler !== 'function') throw new TypeError('handler_export_missing');
  const result = await handler(request.input, request.context || {});
  const json = JSON.stringify(result);
  if (typeof json !== 'string') throw new TypeError('result_not_json_serializable');
  const payload = { ok: true, result };
  const serialized = JSON.stringify(payload);
  if (Buffer.byteLength(serialized, 'utf8') > request.maxOutputBytes) {
    throw new RangeError('output_limit_exceeded');
  }
  send(payload);
}

main().catch(() => send({ ok: false, reason: 'container_tool_failed' }));
