import test from 'node:test';
import assert from 'node:assert/strict';
import { createCapacitorAdapters } from '../platforms/mobile/src/platform-adapters.js';
import { createTauriAdapters } from '../platforms/desktop/src/platform-adapters.js';

test('Capacitor camera adapter clamps quality and accepts only local plugin URLs', async () => {
  let observed;
  const adapters = createCapacitorAdapters({
    Camera: { async getPhoto(options) {
      observed = options;
      return { webPath: 'http://localhost/_capacitor_file_/photo.jpg', format: 'jpeg' };
    } }
  });
  const result = await adapters['device.camera']({ quality: 500 });
  assert.equal(observed.quality, 100);
  assert.equal(observed.source, 'camera');
  assert.equal(result.format, 'jpeg');
  assert.equal(result.webPath, 'http://localhost/_capacitor_file_/photo.jpg');

  const hostile = createCapacitorAdapters({
    Camera: { async getPhoto() { return { webPath: 'https://attacker.example/photo.jpg' }; } }
  });
  await assert.rejects(() => hostile['device.camera']({}), /unsupported local URI/);
});

test('Capacitor local notifications require permission and a future bounded schedule', async () => {
  let prompted = 0, scheduled = 0;
  const adapters = createCapacitorAdapters({
    LocalNotifications: {
      async checkPermissions() { return { display: 'prompt' }; },
      async requestPermissions() { prompted += 1; return { display: 'granted' }; },
      async schedule() { scheduled += 1; }
    }
  });
  const result = await adapters['notifications.local.schedule']({
    id: 1, title: 'Reminder', body: 'Check your project',
    at: new Date(Date.now() + 60_000).toISOString()
  });
  assert.equal(result.scheduled, true);
  assert.equal(prompted, 1);
  assert.equal(scheduled, 1);
  await assert.rejects(() => adapters['notifications.local.schedule']({
    id: 0, title: '', body: '', at: 'invalid'
  }), /invalid/);
});

test('Tauri adapter exposes only the explicit app.info.read command', async () => {
  const calls = [];
  const adapters = createTauriAdapters(async name => {
    calls.push(name);
    return { platform: 'desktop', version: '0.1.0' };
  });
  assert.deepEqual(await adapters['app.info.read'](), { platform: 'desktop', version: '0.1.0' });
  assert.deepEqual(calls, ['platform_info']);
  const invalid = createTauriAdapters(async () => ({ platform: 'web' }));
  await assert.rejects(() => invalid['app.info.read'](), /invalid platform information/);
});
