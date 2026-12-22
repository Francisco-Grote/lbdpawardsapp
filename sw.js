// Service worker: solo recibe las notificaciones (no guarda nada en caché)
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.title || "LBDP NEWS", {
    body: d.body || "Entrá a la app", icon: "icon-192.png", tag: d.tag, renotify: !!d.tag, data: { url: d.url } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "./?news", self.registration.scope).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) if (w.url.startsWith(self.registration.scope)) { w.postMessage({ type: "open-news" }); return w.focus(); }
    return self.clients.openWindow(url);
  })());
});
