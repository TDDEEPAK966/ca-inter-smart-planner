importScripts('https://www.gstatic.com/firebasejs/10.8.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.8.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyBvYQvqTjREFyvB7j-z1xXp9hM9zSD_-0s',
  authDomain: 'inter-planner.firebaseapp.com',
  databaseURL: 'https://inter-planner-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'inter-planner',
  storageBucket: 'inter-planner.firebasestorage.app',
  messagingSenderId: '845980469054',
  appId: '1:845980469054:web:99799cfbd8d72bdd020e6f',
  measurementId: 'G-VZVXQCT6TD'
});

const messaging = firebase.messaging();
const ICON = new URL('../icon-192.png', self.location.href).href;

// Runs when a push arrives while the planner is closed or in the background.
messaging.onBackgroundMessage(payload => {
  const data = payload.data || {};
  const type = data.type || 'lecture';
  return self.registration.showNotification(data.title || 'CA Inter planner', {
    body: data.body || 'A planner slot is starting now.',
    tag: data.eventId || undefined,
    renotify: !!data.eventId,
    icon: ICON,
    badge: ICON,
    requireInteraction: true,
    vibrate: [200, 100, 200],
    data: { url: data.url || self.location.origin + '/', type },
    actions: [{ action: 'open', title: type === 'backlog' ? 'Open backlog' : 'Open planner' }]
  });
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const info = event.notification.data || {};
  let target = new URL('/', self.location.origin);
  try { const c = new URL(info.url || '/', self.location.origin); if (c.origin === self.location.origin) target = c; } catch (e) {}
  event.waitUntil((async () => {
    const wins = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = wins.find(w => new URL(w.url).origin === self.location.origin);
    if (open) {
      await open.focus();
      if (info.type === 'backlog') open.postMessage({ type: 'open-tab', tab: 'backlog' });
      return;
    }
    await clients.openWindow(target.href);
  })());
});
