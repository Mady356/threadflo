// Threadflo HQ notifications. Registered only by the founder HQ, for /internal/control-room/ only.
// It shows a notification and opens HQ when one is clicked. It reads no page, stores nothing and answers no request.
const HQ = "/internal/control-room/";
const text = (value, limit, fallback) => typeof value === "string" && value.trim() ? value.trim().slice(0, limit) : fallback;
// Only a page inside HQ on this origin is ever opened.
function target(value) {
  try {
    const url = new URL(typeof value === "string" ? value : "", self.location.origin);
    if (url.origin === self.location.origin && url.pathname.startsWith(HQ)) return url.href;
  } catch { /* fall through */ }
  return new URL(HQ + "map?area=overview", self.location.origin).href;
}

self.addEventListener("install", () => { self.skipWaiting(); });

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  if (!data || typeof data !== "object") data = {};
  const tag = text(data.tag, 80, "");
  // Every push shows a notification: browsers withdraw a subscription that receives silent ones.
  event.waitUntil(self.registration.showNotification(text(data.title, 80, "Threadflo HQ"), {
    body: text(data.body, 240, "Something in HQ needs a look."),
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    data: { url: target(data.url) },
    ...(tag ? { tag, renotify: true } : {}),
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = target(event.notification.data && event.notification.data.url);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const same = windows.find((client) => client.url === url);
    if (same) return same.focus();
    return self.clients.openWindow(url);
  })());
});
