// Kite sul telefono: riceve gli avvisi cifrati mandati dal Mac (Web Push) e tiene l'ultimo stato per la pagina.
// Nessun server di Kite: il servizio di avvisi del telefono consegna, il browser decifra, qui si mostra.
const CACHE = "kite-telefono-2";
const SHELL = ["./", "index.html", "app.js", "manifest.webmanifest", "icona-192.png", "icona-180.png", "badge-96.png", "icona-maskable-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

// La pagina si apre anche senza rete: prima la rete (versione nuova), poi la copia salvata.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || !url.pathname.startsWith(new URL("./", location).pathname)) return;
  if (url.pathname.endsWith("/ping") || url.pathname.endsWith("/comando")) return;
  e.respondWith(
    fetch(e.request).then((r) => {
      if (r.ok) caches.open(CACHE).then((c) => c.put(e.request, r.clone()));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
  );
});

async function remember(key, value) {
  const c = await caches.open(CACHE);
  await c.put(`dati/${key}`, new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } }));
}

self.addEventListener("push", (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { titolo: "Kite", testo: e.data ? e.data.text() : "" }; }
  e.waitUntil((async () => {
    if (m.stato) await remember("stato", m.stato);
    if (m.revocato) await remember("revocato", { telefono: m.telefono || "", at: Date.now() });
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    open.forEach((c) => c.postMessage({ tipo: "avviso", avviso: m }));
    await self.registration.showNotification(m.titolo || "Kite", {
      body: m.testo || "", icon: "icona-192.png", badge: "badge-96.png", tag: m.id || undefined,
      data: { vista: m.vista || "home" },
    });
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const vista = (e.notification.data && e.notification.data.vista) || "home";
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of open) {
      c.postMessage({ tipo: "vista", vista });
      if ("focus" in c) return c.focus();
    }
    return self.clients.openWindow(`./?vista=${encodeURIComponent(vista)}`);
  })());
});
