import { buildProject } from './build.js';

async function main() {
  const argument = process.argv[2];
  if (!argument || argument.length > 400_000) {
    throw new Error('Build worker requires one bounded base64 payload.');
  }
  const payload = JSON.parse(Buffer.from(argument, 'base64').toString('utf8'));
  const result = await buildProject(payload);
  process.stdout.write(JSON.stringify({ ok: true, result }));
}

main().catch(error => {
  process.stdout.write(JSON.stringify({
    ok: false,
    error: String(error?.message || 'Unknown build worker error').slice(0, 8000)
  }));
});
