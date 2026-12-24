export function createTauriAdapters(invoke) {
  if (typeof invoke !== 'function') throw new TypeError('A trusted Tauri invoke function is required.');
  return Object.freeze({
    'app.info.read': async () => {
      const result = await invoke('platform_info');
      if (!result || result.platform !== 'desktop' || typeof result.version !== 'string') {
        throw new Error('The desktop host returned an invalid platform information record.');
      }
      return result;
    }
  });
}
