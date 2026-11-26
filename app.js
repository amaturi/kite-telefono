// Kite sul telefono (Blocco 5): abbinamento con il QR, avvisi cifrati dal Mac, approvazioni, richieste a Kite AI.
// Nessun server di Kite. I comandi sono firmati con la chiave di questo telefono e arrivano al Mac come email a te
// stesso («Kite telefono»); se la pagina è aperta da Kite stesso (le prove sul computer) vanno diretti.
"use strict";

const $ = (id) => document.getElementById(id);
const DEVICE = "kite-telefono";
const PAIRING = "kite-abbinamento";
const enc = new TextEncoder();

// ---------------------------------------------------------------- base64url e firme
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const rnd = (n) => b64u(crypto.getRandomValues(new Uint8Array(n)));

async function sign(keyB64, payload) {
  const body = "KT1." + b64u(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey("raw", unb64u(keyB64), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return body + "." + b64u(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
}

// la chiave del telefono: ECDH con la chiave dell'abbinamento del Mac, poi HKDF con il codice del QR
async function deviceKey(secretB64, macPubB64) {
  const mine = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const macPub = await crypto.subtle.importKey("raw", unb64u(macPubB64), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: macPub }, mine.privateKey, 256);
  const ikm = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveBits"]);
  const key = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: unb64u(secretB64), info: enc.encode("Kite telefono v1") }, ikm, 256);
  return { key: b64u(key), pub: b64u(await crypto.subtle.exportKey("raw", mine.publicKey)) };
}

// ---------------------------------------------------------------- stato salvato
const load = (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
const save = (k, v) => (v === null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)));

function readLink(href) {
  const m = /[#&]a=([^&]+)/.exec(href || "");
  if (!m) return null;
  const [d, s, mac, vapid, email] = m[1].split("~");
  if (!d || !s || !mac || !vapid) return null;
  return { d, s, mac, vapid, email: decodeURIComponent(email || "") };
}

async function cachedState() {
  try {
    const c = await caches.open("kite-telefono-1");
    const out = {};
    for (const k of ["stato", "revocato"]) {
      const r = await c.match(`dati/${k}`);
      if (r) out[k] = await r.json();
    }
    return out;
  } catch { return {}; }
}

// ---------------------------------------------------------------- come arrivano i comandi al Mac
let direct = null;
async function canGoDirect() {
  if (direct !== null) return direct;
  try {
    const r = await fetch("../ping", { cache: "no-store" });
    direct = r.ok && (await r.json()).kite === true;
  } catch { direct = false; }
  return direct;
}

let lastMail = "";
async function sendCommand(cmd, args, keyB64, deviceId, email) {
  const env = await sign(keyB64, { v: 1, d: deviceId, n: rnd(16), t: Math.floor(Date.now() / 1000), c: cmd, a: args || {} });
  if (await canGoDirect()) {
    const r = await fetch("../comando", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ comando: env }) });
    const out = await r.json().catch(() => ({ ok: false, messaggio: "Risposta non valida" }));
    return { ...out, via: "diretto" };
  }
  if (!email) return { ok: false, messaggio: "Indirizzo email mancante: abbina di nuovo il telefono" };
  const body = "Comando per Kite dal telefono. Invia l'email così com'è.\n\n" + env + "\n";
  lastMail = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent("Kite telefono")}&body=${encodeURIComponent(body)}`;
  location.href = lastMail;
  return { ok: true, via: "email", messaggio: "Invia l'email che si è aperta: Kite risponde con un avviso." };
}

// ---------------------------------------------------------------- interfaccia
function toast(text) {
  const el = $("esito");
  el.textContent = text;
  el.classList.add("su");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove("su"), 4500);
}

function show(...ids) {
  for (const id of ["benvenuto", "installa", "attiva", "email", "app"]) $(id).hidden = !ids.includes(id);
}

const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

// Android: la pagina installata come app (non solo aperta nel browser) fa arrivare gli avvisi con nome e icona di Kite.
// L'app installata usa gli stessi dati del browser: l'abbinamento resta.
let installPrompt = null;
function showInstall() {
  const box = $("installa-android");
  if (!box) return;
  box.hidden = isIOS || standalone;
}
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
  showInstall();
});
window.addEventListener("appinstalled", () => {
  installPrompt = null;
  const box = $("installa-android");
  if (box) box.hidden = true;
  toast("Kite è installata: aprila dalle tue app.");
});

function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  Object.assign(e, attrs || {});
  for (const k of kids) e.append(k);
  return e;
}

function render(stato) {
  const dev = load(DEVICE);
  $("mio-nome").textContent = dev ? dev.nome : "";
  if (!stato) stato = { brief: "", attesa: [], lavori: [] };
  if (stato.ora) $("aggiornato").textContent = "Aggiornato " + new Date(stato.ora).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const att = $("attesa");
  att.replaceChildren();
  const pending = (stato.attesa || []).filter((a) => !(dev && (dev.decise || []).includes(a.id)));
  $("n-attesa").hidden = !pending.length;
  $("n-attesa").textContent = String(pending.length);
  if (!pending.length) att.append(el("p", { className: "vuoto", textContent: "Niente in attesa." }));
  for (const a of pending) {
    const yes = el("button", { className: "primario pieno", textContent: "Approva" });
    const no = el("button", { className: "pieno", textContent: "Rifiuta" });
    yes.onclick = () => decide(a, true, [yes, no]);
    no.onclick = () => decide(a, false, [yes, no]);
    att.append(el("div", { className: "scheda" }, el("div", { textContent: a.testo }),
      ...(a.dettaglio ? [el("div", { className: "det", textContent: a.dettaglio })] : []), el("div", { className: "riga" }, no, yes)));
  }
  const lav = $("lavori");
  lav.replaceChildren();
  if (!(stato.lavori || []).length) lav.append(el("p", { className: "vuoto", textContent: "Nessun lavoro recente." }));
  for (const l of stato.lavori || []) {
    lav.append(el("div", { className: "lavoro" }, el("span", { textContent: l.titolo + (l.risultato ? " · " + l.risultato : "") }), el("span", { className: "st", textContent: l.stato })));
  }
  $("brief").textContent = stato.brief || "Il brief del mattino arriva qui quando è pronto.";
}

async function refreshFromCache() {
  const c = await cachedState();
  const dev = load(DEVICE);
  if (c.revocato && dev && (!c.revocato.telefono || c.revocato.telefono === dev.d)) {
    save(DEVICE, null);
    toast("Questo telefono non è più abbinato a Kite.");
    return start();
  }
  render(c.stato);
}

async function decide(a, approve, buttons) {
  if (approve && !confirm(`Approvare?\n\n${a.testo}`)) return;
  buttons.forEach((b) => (b.disabled = true));
  const dev = load(DEVICE);
  const out = await sendCommand(approve ? "approva" : "rifiuta", { id: a.id }, dev.key, dev.d, dev.email);
  toast(out.messaggio || (out.ok ? "Fatto" : "Non riuscito"));
  if (out.ok) {
    dev.decise = [...(dev.decise || []), a.id].slice(-50);
    save(DEVICE, dev);
  } else buttons.forEach((b) => (b.disabled = false));
  if (out.stato) render(out.stato); else render((await cachedState()).stato);
}

async function ask() {
  const text = $("testo").value.trim();
  if (!text) return toast("Scrivi o detta prima la richiesta.");
  const dev = load(DEVICE);
  $("invia").disabled = true;
  const out = await sendCommand("richiesta", { testo: text }, dev.key, dev.d, dev.email);
  $("invia").disabled = false;
  toast(out.messaggio);
  if (out.ok) $("testo").value = "";
  if (out.stato) render(out.stato);
}

async function update() {
  const dev = load(DEVICE);
  if (!(await canGoDirect())) {  // lontano da casa: lo stato arriva con ogni avviso
    await refreshFromCache();
    return toast("Lo stato si aggiorna con ogni avviso di Kite.");
  }
  const out = await sendCommand("aggiorna", {}, dev.key, dev.d, dev.email);
  if (out.stato) render(out.stato);
  toast(out.ok ? "Aggiornato" : out.messaggio);
}

// dettatura: la tastiera del telefono ha già il microfono; dove il browser lo permette c'è anche «Detta»
function setupDictation() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  const b = $("detta");
  b.hidden = false;
  b.onclick = () => {
    const r = new SR();
    r.lang = "it-IT";
    r.interimResults = false;
    b.disabled = true;
    b.textContent = "Ascolto…";
    r.onresult = (e) => { $("testo").value = ($("testo").value + " " + e.results[0][0].transcript).trim(); };
    r.onend = () => { b.disabled = false; b.textContent = "Detta"; };
    r.start();
  };
}

// ---------------------------------------------------------------- abbinamento
async function pair(p) {
  const btn = $("abbina");
  btn.disabled = true;
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error(isIOS ? "Apri Kite dalla schermata Home (serve iOS 16.4 o successivo)." : "Questo browser non riceve avvisi: usa Chrome.");
    if ((await Notification.requestPermission()) !== "granted") throw new Error("Avvisi non permessi: consentili nelle impostazioni del telefono.");
    const reg = await navigator.serviceWorker.register("sw.js");
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe();  // la chiave degli avvisi di questo Mac
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(p.vapid) });
    const j = sub.toJSON();
    const k = await deviceKey(p.s, p.mac);
    const nome = ($("nome").value || "").trim() || (isIOS ? "iPhone" : "Telefono");
    save(DEVICE, { d: p.d, key: k.key, email: p.email, nome, decise: [] });
    const out = await sendCommand("abbina", { chiave: k.pub, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, nome }, k.key, p.d, p.email);
    save(PAIRING, null);
    history.replaceState(null, "", location.pathname);
    if (!out.ok) { save(DEVICE, null); throw new Error(out.messaggio || "Abbinamento non riuscito"); }
    if (out.via === "email") { show("email"); return; }
    toast(out.messaggio);
    show("app");
    render(out.stato);
  } catch (e) {
    // i messaggi del browser (in inglese, tecnici) restano nella console; qui una frase chiara
    console.warn("Abbinamento:", e);
    toast(e instanceof DOMException ? "Gli avvisi non si possono attivare su questo browser. Riprova da Chrome o, su iPhone, dall'app sulla schermata Home." : (e.message || "Abbinamento non riuscito"));
  } finally {
    btn.disabled = false;
  }
}

function start() {
  const fromLink = readLink(location.hash);
  if (fromLink) save(PAIRING, fromLink);
  const p = load(PAIRING);
  const dev = load(DEVICE);
  if (dev && (!p || p.d === dev.d)) {
    show("app");
    refreshFromCache();
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => undefined);
    return;
  }
  if (!p) { show("benvenuto"); return; }
  if (isIOS && !standalone) { show("installa"); return; }
  $("nome").value = isIOS ? "iPhone" : "Telefono";
  $("attiva-nota").textContent = p.email ? `I comandi da questo telefono arrivano a Kite come email a ${p.email}.` : "";
  show("attiva");
  $("abbina").onclick = () => pair(p);
}

$("installa-ora").onclick = async () => {
  if (!installPrompt) { $("installa-come").scrollIntoView({ block: "center" }); return; }
  installPrompt.prompt();
  try { await installPrompt.userChoice; } catch { /* niente */ }
  installPrompt = null;
};
showInstall();

$("usa").onclick = () => {
  const p = readLink($("incolla").value);
  if (!p) return toast("Collegamento non valido.");
  save(PAIRING, p);
  start();
};
$("riapri").onclick = () => { if (lastMail) location.href = lastMail; };
$("invia").onclick = ask;
$("aggiorna").onclick = update;
$("dimentica").onclick = (e) => {
  e.preventDefault();
  if (!confirm("Togliere l'abbinamento da questo telefono? Per toglierlo anche da Kite: Impostazioni → Il telefono → Revoca.")) return;
  save(DEVICE, null);
  start();
};
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data && e.data.tipo === "avviso") setTimeout(refreshFromCache, 200);
  });
}
const v = new URLSearchParams(location.search).get("vista");
setupDictation();
start();
if (v === "attesa") setTimeout(() => $("sez-attesa").scrollIntoView({ behavior: "smooth" }), 300);
