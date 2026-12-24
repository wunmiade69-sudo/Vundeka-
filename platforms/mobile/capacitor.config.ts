import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'dev.vundeka.app',
  appName: 'Vundeka',
  webDir: '../shared/dist',
  bundledWebRuntime: false,
  server: { cleartext: false },
  android: { allowMixedContent: false }
};

export default config;
