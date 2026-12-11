/* アプリの画面部分だけを端末に保存して、起動を速くする。予報データは毎回最新を取りに行く */
const CACHE = "coast-forecast-v3";
const SHELL = ["./", "index.html", "app.js", "forecast.js", "lookup.js", "stations.js", "manifest.webmanifest", "icon-192.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return; // 天気・潮汐などの外部データはそのまま
  e.respondWith(fetch(e.request).then((r) => {   // ネット優先（更新がすぐ届く）、圏外なら保存分
    const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request)));
});
