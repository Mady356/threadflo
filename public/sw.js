const CACHE_NAME = "satvaseekr-static-v1";
const PRECACHE_URLS = [
  "/manifest.json",
  "/offline.html",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/maskable-512.png"
];

const PRIVATE_PREFIXES = [
  "/api/",
  "/uploads/",
  "/login",
  "/signup",
  "/logout",
  "/auth",
  "/my-work",
  "/purchase",
  "/production",
  "/inventory",
  "/sales",
  "/profiles",
  "/settings",
  "/products",
  "/customers",
  "/scan",
  "/flow",
  "/inward",
  "/jobwork",
  "/sell",
  "/retail",
  "/gst",
  "/finance",
  "/exports",
  "/orders",
  "/work",
  "/legacy",
  "/vocabulary",
  "/add"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).catch(() => undefined)
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (!event.data) return;
  if (event.data.type === "SKIP_WAITING") self.skipWaiting();
  if (event.data.type === "CLEAR_PRIVATE_CACHE") {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
    );
  }
});

const isStaticAsset = (url) => {
  return url.pathname.startsWith("/_next/static/")
    || url.pathname.startsWith("/icons/")
    || url.pathname === "/manifest.json"
    || url.pathname === "/offline.html";
};

const isPrivatePath = (pathname) => PRIVATE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix));

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache auth, API, uploads, or business-private app routes.
  if (isPrivatePath(url.pathname)) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request, { cache: "no-store" }).catch(() => caches.match("/offline.html"))
    );
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (!response || response.status !== 200 || response.type !== "basic") return response;
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          return response;
        });
      })
    );
  }
});
