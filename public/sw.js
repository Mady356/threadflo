// Bump this version when the offline page or its assets change.
const CACHE = "threadflo-pwa-static-v3";
const LEGACY_CACHE = "satvaseekr-static-v1";
const PUBLIC_FILES = new Map([
  ["/offline.html", "text/html"],
  ["/icons/icon-192.png", "image/png"],
  ["/icons/icon-512.png", "image/png"],
  ["/icons/maskable-512.png", "image/png"],
]);

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const files = await Promise.all([...PUBLIC_FILES].map(async ([path, mime]) => {
      const request = new Request(new URL(path, self.location.origin), {
        cache: "reload",
        credentials: "same-origin",
        redirect: "error",
      });
      const response = await fetch(request);
      if (!response.ok || response.status !== 200 || response.type !== "basic"
        || response.headers.get("Content-Type")?.split(";")[0].trim() !== mime) {
        throw new Error("Public Threadflo asset unavailable");
      }
      return [request, response];
    }));
    const cache = await caches.open(CACHE);
    await Promise.all(files.map(([request, response]) => cache.put(request, response)));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((key) => key === LEGACY_CACHE || (/^threadflo-pwa-static-v\d+$/.test(key) && key !== CACHE))
    .map((key) => caches.delete(key)))));
  // Let open documents keep their worker until they navigate or close.
});

async function offlinePage() {
  const cached = await caches.open(CACHE).then((cache) => cache.match("/offline.html")).catch(() => undefined);
  return cached ?? new Response("Threadflo needs an internet connection. Reconnect and try again.", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    // APIs, including document and photo endpoints, keep their own response types and errors.
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return;
    event.respondWith(fetch(request, { cache: "no-store" }).catch(offlinePage));
    return;
  }

  // No writes at runtime. RSC, optimized images, scripts, uploads, queries and
  // signed URLs follow the network and cannot enter Cache Storage.
  if (!url.search && request.destination === "image" && PUBLIC_FILES.get(url.pathname) === "image/png") {
    event.respondWith(caches.open(CACHE).then((cache) => cache.match(request))
      .catch(() => undefined).then((cached) => cached ?? fetch(request)));
  }
});
