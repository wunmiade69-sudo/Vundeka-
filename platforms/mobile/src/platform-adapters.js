const MAX_QUALITY = 100;

export function createCapacitorAdapters({ Camera, LocalNotifications } = {}) {
  const adapters = {};
  if (Camera && typeof Camera.getPhoto === 'function') {
    adapters['device.camera'] = async request => {
      const quality = Number.isInteger(request?.quality) ? Math.max(1, Math.min(MAX_QUALITY, request.quality)) : 80;
      const photo = await Camera.getPhoto({
        quality,
        allowEditing: false,
        resultType: 'uri',
        source: 'camera',
        saveToGallery: false
      });
      let localPhotoUrl;
      try { localPhotoUrl = new URL(photo?.webPath); } catch {}
      if (!localPhotoUrl || localPhotoUrl.hostname !== 'localhost' ||
          !['capacitor:', 'http:', 'https:'].includes(localPhotoUrl.protocol) ||
          !localPhotoUrl.pathname.startsWith('/_capacitor_file_')) {
        throw new Error('The camera adapter returned an unsupported local URI.');
      }
      return { webPath: photo.webPath, format: String(photo.format || 'jpeg') };
    };
  }
  if (LocalNotifications && typeof LocalNotifications.schedule === 'function') {
    adapters['notifications.local.schedule'] = async request => {
      if (!request || !Number.isSafeInteger(request.id) || request.id < 1 ||
          typeof request.title !== 'string' || request.title.length < 1 || request.title.length > 80 ||
          typeof request.body !== 'string' || request.body.length > 240 ||
          typeof request.at !== 'string' || !Number.isFinite(Date.parse(request.at)) ||
          Date.parse(request.at) <= Date.now()) {
        throw new TypeError('Local notification request is invalid.');
      }
      const permission = await LocalNotifications.checkPermissions();
      if (permission.display !== 'granted') {
        const requested = await LocalNotifications.requestPermissions();
        if (requested.display !== 'granted') throw new Error('Local notification permission was not granted.');
      }
      await LocalNotifications.schedule({
        notifications: [{ id: request.id, title: request.title, body: request.body, schedule: { at: new Date(request.at) } }]
      });
      return { scheduled: true, id: request.id };
    };
  }
  return Object.freeze(adapters);
}
