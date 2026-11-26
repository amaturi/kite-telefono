// Kite sul telefono: riceve gli avvisi cifrati mandati dal Mac (Web Push) e tiene l'ultimo stato per la pagina.
// Nessun server di Kite: il servizio di avvisi del telefono consegna, il browser decifra, qui si mostra.
const CACHE = "kite-telefono-3";
// I dati (stato breve, le tue richieste) stanno in una cache che non cambia nome con la versione della pagina.
const DATI = "kite-telefono-dati";
const MAX_RICHIESTE = 20;
const SHELL = ["./", "index.html", "app.js", "manifest.webmanifest", "icona-192.png", "icona-180.png", "badge-96.png", "icona-maskable-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE && k !== DATI && k.startsWith("kite-telefono-")) await caches.delete(k);
  await self.clients.claim();
})()));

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
  const c = await caches.open(DATI);
  await c.put(`dati/${key}`, new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } }));
}

// Le tue richieste a Kite AI: ogni avviso con una risposta aggiorna la sua (stesso id), le più recenti prima.
async function rememberRequest(r) {
  if (!r || !r.id) return;
  const c = await caches.open(DATI);
  const old = await c.match("dati/richieste");
  let list = [];
  try { list = old ? await old.json() : []; } catch { list = []; }
  const prev = list.find((x) => x.id === r.id) || {};
  const next = { ...prev, ...r, agg: Date.now() };
  if (!r.domanda && prev.domanda) next.domanda = prev.domanda;
  // dopo un sì la risposta continua: si tiene anche la parte di prima
  if (prev.stato === "attesa" && prev.risposta && r.risposta && r.stato !== "attesa") next.risposta = prev.risposta + "\n\n" + r.risposta;
  if (r.stato !== "attesa") delete next.attesa;
  list = [next, ...list.filter((x) => x.id !== r.id)].slice(0, MAX_RICHIESTE);
  await remember("richieste", list);
}

self.addEventListener("push", (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { titolo: "Kite", testo: e.data ? e.data.text() : "" }; }
  e.waitUntil((async () => {
    if (m.stato) await remember("stato", m.stato);
    if (m.richiesta) await rememberRequest(m.richiesta);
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
