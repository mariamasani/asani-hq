// Aṣani HQ's service worker: shows alerts that arrive while the app is closed, and opens the right page when one
// is tapped. It caches nothing, so the app is always the latest version.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(m.title || 'Aṣani HQ', {
    body: m.body || '', tag: m.tag || undefined, data: { link: m.link || '/' },
    icon: '/apple-touch-icon.png', badge: '/favicon.png',
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const link = new URL((e.notification.data && e.notification.data.link) || '/', self.location.origin).href;
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of open) if (new URL(c.url).origin === self.location.origin) { await c.focus(); return c.navigate ? c.navigate(link) : null; }
    return self.clients.openWindow(link);
  })());
});
