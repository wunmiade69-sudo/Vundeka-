let handled = false;
const send = message => {
  try { if (process.connected) process.send(message); } catch {}
};
process.on('message', async message => {
  if (handled) return;
  handled = true;
  if (!message || message.type !== 'invoke' || typeof message.moduleUrl !== 'string' ||
      typeof message.exportName !== 'string' || typeof message.inputJson !== 'string' ||
      typeof message.contextJson !== 'string' ||
      !Number.isSafeInteger(message.maxOutputBytes) || message.maxOutputBytes < 1) {
    send({ ok: false, reason: 'invalid_worker_request' });
    process.exitCode = 1;
    process.disconnect();
    return;
  }
  try {
    const url = new URL(message.moduleUrl);
    if (url.protocol !== 'file:') throw new TypeError('file URL required');
    const module = await import(url.href);
    const handler = module[message.exportName];
    if (typeof handler !== 'function') throw new TypeError('handler export missing');
    const result = await handler(JSON.parse(message.inputJson), JSON.parse(message.contextJson));
    const json = JSON.stringify(result);
    if (typeof json !== 'string') throw new TypeError('result must be JSON serializable');
    if (Buffer.byteLength(json, 'utf8') > message.maxOutputBytes) {
      send({ ok: false, reason: 'output_limit_exceeded' });
    } else {
      send({ ok: true, json });
    }
  } catch {
    send({ ok: false, reason: 'worker_execution_failed' });
  } finally {
    if (process.connected) process.disconnect();
  }
});
