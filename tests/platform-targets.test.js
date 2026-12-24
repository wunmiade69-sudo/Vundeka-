import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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


test('Capacitor and Tauri configurations point to the same compiled Vundeka app', async () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const mobileConfig = await readFile(resolve(root, 'platforms/mobile/capacitor.config.ts'), 'utf8');
  const mobilePackage = JSON.parse(await readFile(resolve(root, 'platforms/mobile/package.json'), 'utf8'));
  const desktopConfig = JSON.parse(await readFile(resolve(root, 'platforms/desktop/src-tauri/tauri.conf.json'), 'utf8'));
  const desktopPackage = JSON.parse(await readFile(resolve(root, 'platforms/desktop/package.json'), 'utf8'));
  assert.match(mobileConfig, /webDir: '\.\.\/shared\/dist'/);
  assert.equal(mobilePackage.scripts['build:web'], 'cd ../shared && node ../../packages/cli/index.mjs build');
  assert.equal(resolve(root, 'platforms/mobile', '../shared/dist'), resolve(root, 'platforms/shared/dist'));
  assert.equal(resolve(root, 'platforms/desktop/src-tauri', desktopConfig.build.frontendDist), resolve(root, 'platforms/shared/dist'));
  assert.equal(desktopPackage.scripts['build:web'], 'cd ../shared && node ../../packages/cli/index.mjs build');
  assert.equal(desktopConfig.build.beforeBuildCommand, 'npm run build:web');
});
