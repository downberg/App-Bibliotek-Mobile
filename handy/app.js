// Bibliothek – Fernbedienung fürs Handy
'use strict';

const RUHE_MS = 60 * 1000; // so lange ohne Berührung, dann zurück zur Uhr
const $ = (id) => document.getElementById(id);

// ---------- Speicher (kann im privaten Modus fehlen) ----------
let token = null;
try { token = localStorage.getItem('handy'); } catch {}
function merke(t) {
  token = t;
  try { t ? localStorage.setItem('handy', t) : localStorage.removeItem('handy'); } catch {}
}

// ---------- Verbindung zum PC ----------
async function anfrage(pfad, daten) {
  const steuer = new AbortController();
  const timer = setTimeout(() => steuer.abort(), 6000);
  let r;
  try {
    r = await fetch(pfad, {
      method: daten ? 'POST' : 'GET',
      headers: { ...(token && { 'X-Handy': token }), ...(daten && { 'Content-Type': 'application/json' }) },
      body: daten && JSON.stringify(daten),
      signal: steuer.signal,
    });
  } catch {
    throw new Error('Der PC ist nicht erreichbar.');
  } finally { clearTimeout(timer); }
  if (r.status === 401) { merke(null); zeige('koppeln'); }
  return r;
}
async function api(pfad, daten) {
  const r = await anfrage(pfad, daten);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.fehler || 'Das hat nicht geklappt.');
  return j;
}

let hinweisTimer;
function hinweis(text) {
  $('hinweis').textContent = text;
  $('hinweis').classList.add('da');
  clearTimeout(hinweisTimer);
  hinweisTimer = setTimeout(() => $('hinweis').classList.remove('da'), 3000);
}

// ---------- Bilder (brauchen den Schlüssel, daher per fetch) ----------
const bilder = new Map();
function bild(art, id) {
  const key = art + '/' + id;
  if (!bilder.has(key)) {
    if (bilder.size > 80) {
      const [alt, p] = bilder.entries().next().value;
      bilder.delete(alt);
      p.then((u) => u && URL.revokeObjectURL(u));
    }
    const laden = anfrage('/api/bild/' + key).then(async (r) => (r.ok ? URL.createObjectURL(await r.blob()) : null)).catch(() => null);
    bilder.set(key, laden);
    laden.then((u) => { if (!u) bilder.delete(key); });
  }
  return bilder.get(key);
}

// ---------- Seiten ----------
let seite = 'uhr';
let ruheTimer;
function wach() {
  clearTimeout(ruheTimer);
  if (seite !== 'uhr' && seite !== 'koppeln') ruheTimer = setTimeout(() => zeige('uhr'), RUHE_MS);
}
function zeige(ziel) {
  seite = ziel;
  document.body.dataset.seite = ziel === 'playlists' || ziel === 'spiele' ? 'liste' : ziel;
  wach();
  if (ziel === 'uhr') uhr();
  if (ziel === 'uhr' || ziel === 'menue') $('musik-zurueck').dataset.gehe = 'menue';
  if (ziel === 'musik') abgleich();
  if (ziel === 'songs') { $('songliste').scrollTop = songsOben; maleSongs(); abgleich(); }
  if (ziel === 'playlists' || ziel === 'spiele') liste(ziel);
  if (ziel === 'koppeln') $('code').focus();
}
for (const e of ['pointerdown', 'keydown']) document.addEventListener(e, wach, { passive: true });
document.addEventListener('scroll', wach, { passive: true, capture: true });
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-gehe]');
  if (b) zeige(b.dataset.gehe);
});

// ---------- Uhr ----------
function uhr() {
  const jetzt = new Date();
  $('zeit').textContent = jetzt.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  $('datum').textContent = jetzt.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
  // Jede Minute ein paar Pixel wandern, damit sich nichts ins Display einbrennt
  const m = jetzt.getMinutes();
  $('uhr-innen').style.transform = `translate(${Math.round(Math.sin(m) * 8)}px, ${Math.round(Math.cos(m * 1.7) * 14)}px)`;
}
(function takt() {
  uhr();
  setTimeout(takt, 60000 - (Date.now() % 60000) + 50);
})();
document.addEventListener('visibilitychange', () => { if (!document.hidden) { uhr(); abgleich(); } });

// Display anlassen und Vollbild (geht nur nach einer Berührung)
const wachhalter = new NoSleep();
function oeffnen() {
  wachhalter.enable()?.catch?.(() => {});
  const el = document.documentElement;
  if (matchMedia('(pointer: coarse)').matches && !document.fullscreenElement && el.requestFullscreen) el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  zeige(token ? 'menue' : 'koppeln');
}
$('uhr').addEventListener('click', oeffnen);
$('uhr').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); oeffnen(); } });

// ---------- Musik ----------
let coverId = null;
let laeuftId = null;
let standNr = 0; // ältere Antworten nicht über neuere schreiben
function maleStand(s) {
  const t = s.titel;
  if (laeuftId !== (t && t.id)) { laeuftId = t && t.id; markiere(); }
  $('titel').textContent = t ? t.name : 'Es läuft nichts';
  $('kuenstler').textContent = t ? t.kuenstler : 'Tippe auf Play';
  $('musik').classList.toggle('spielt', s.spielt);
  $('pause').setAttribute('aria-label', s.spielt ? 'Pause' : 'Abspielen');
  $('balken').style.transform = `scaleX(${s.dauer ? Math.min(1, s.zeit / s.dauer) : 0})`;
  const id = t && t.cover ? t.id : null;
  if (id === coverId) return;
  coverId = id;
  if (!id) { $('cover-bild').hidden = true; return; }
  bild('song', id).then((u) => {
    if (id !== coverId) return;
    if (u) $('cover-bild').src = u;
    else coverId = null;
    $('cover-bild').hidden = !u;
  });
}
async function abgleich() {
  if ((seite !== 'musik' && seite !== 'songs') || document.hidden) return;
  const nr = ++standNr;
  try {
    const s = await api('/api/stand');
    if (nr === standNr) maleStand(s);
  } catch (e) { if (seite === 'musik') hinweis(e.message); }
}
setInterval(abgleich, 1000);
async function befehl(name, id, song) {
  const nr = ++standNr;
  const s = await api('/api/befehl', { befehl: name, id, song });
  if (nr === standNr) maleStand(s);
}
for (const b of document.querySelectorAll('[data-befehl]')) {
  b.addEventListener('click', () => befehl(b.dataset.befehl).catch((e) => hinweis(e.message)));
}

// ---------- Playlists und Spiele ----------
const anzahlText = (n) => (n === 1 ? '1 Song' : `${n.toLocaleString('de-DE')} Songs`);
let frage = null; // Kachel, die auf den zweiten Tipp wartet
function kachel(x, art) {
  const b = document.createElement('button');
  b.className = 'kachel';
  const b1 = document.createElement('div');
  b1.className = 'bild' + (art === 'spiel' ? ' symbol' : '');
  b1.textContent = x.name.trim().charAt(0).toUpperCase();
  const b2 = document.createElement('div');
  b2.className = 'name';
  b2.textContent = x.name;
  const b3 = document.createElement('div');
  b3.className = 'info';
  b3.textContent = art === 'spiel' ? '' : anzahlText(x.anzahl);
  b.append(b1, b2, b3);
  if (x.bild) bild(art, x.bild).then((u) => { if (u) { const i = new Image(); i.alt = ''; i.src = u; b1.replaceChildren(i); } });
  return b;
}
function frageWeg() {
  if (!frage) return;
  frage.classList.remove('frage');
  frage.querySelector('.info').textContent = '';
  frage = null;
}
async function liste(ziel) {
  const box = $('kacheln');
  const leer = (text) => { const d = document.createElement('div'); d.className = 'leer'; d.textContent = text; box.replaceChildren(d); };
  $('liste-titel').textContent = ziel === 'spiele' ? 'Spiele' : 'Playlists';
  frage = null;
  box.replaceChildren();
  let daten;
  try { daten = await api('/api/' + ziel); } catch (e) { if (seite === ziel) leer(e.message); return; }
  if (seite !== ziel) return;
  if (!daten.length) return leer(ziel === 'spiele' ? 'Noch keine Spiele in der Bibliothek.' : 'Noch keine Musik in der Bibliothek.');
  box.replaceChildren(...daten.map((x) => {
    const b = kachel(x, ziel === 'spiele' ? 'spiel' : 'song');
    b.addEventListener('click', async () => {
      try {
        if (ziel === 'playlists') return oeffnePlaylist(x);
        // Spiele erst beim zweiten Tipp starten, damit nichts aus Versehen aufgeht
        if (frage !== b) { frageWeg(); frage = b; b.classList.add('frage'); b.querySelector('.info').textContent = 'Nochmal tippen'; return; }
        frageWeg();
        await befehl('spiel', x.id);
        hinweis(`${x.name} startet am PC`);
      } catch (e) { hinweis(e.message); }
    });
    return b;
  }));
}

// ---------- Songs einer Playlist ----------
// Listen können tausende Songs haben, darum gibt es nur für den sichtbaren Teil echte Zeilen
const ZEILE = 76; // wie .song in app.css
let playlist = null;
let songs = [];
let songsOben = 0;
let bilderTimer;
const zeilen = new Map(); // Position -> Zeile
const dauerText = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '');

function leereSongs(text) {
  zeilen.clear();
  const innen = $('songs-innen');
  innen.style.height = '';
  innen.replaceChildren();
  if (text) { const d = document.createElement('div'); d.className = 'leer'; d.textContent = text; innen.append(d); }
}
async function oeffnePlaylist(x) {
  playlist = x;
  songs = [];
  songsOben = 0;
  $('songs-titel').textContent = x.name;
  $('mischen').hidden = true;
  leereSongs('Wird geladen …');
  zeige('songs');
  let neu;
  try { neu = await api('/api/songs/' + x.id); } catch (e) { if (playlist === x) leereSongs(e.message); return; }
  if (playlist !== x) return;
  songs = neu;
  leereSongs(songs.length ? '' : 'In dieser Playlist sind noch keine Songs.');
  if (!songs.length) return;
  $('mischen').hidden = false;
  $('songs-innen').style.height = songs.length * ZEILE + 28 + 'px';
  maleSongs();
}
function songZeile(i) {
  const s = songs[i];
  const b = document.createElement('button');
  b.className = 'song';
  b.dataset.i = i;
  b.style.top = i * ZEILE + 'px';
  b.classList.toggle('laeuft', s.id === laeuftId);
  const teil = (klasse, text, ziel = b) => { const d = document.createElement('div'); d.className = klasse; d.textContent = text; ziel.append(d); return d; };
  teil('klein', s.name.trim().charAt(0).toUpperCase());
  const text = teil('text', '');
  teil('name', s.name, text);
  teil('wer', s.kuenstler, text);
  teil('dauer', dauerText(s.dauer));
  return b;
}
function maleSongs() {
  if (seite !== 'songs' || !songs.length) return;
  const box = $('songliste');
  const von = Math.max(0, Math.floor(box.scrollTop / ZEILE) - 6);
  const bis = Math.min(songs.length, Math.ceil((box.scrollTop + box.clientHeight) / ZEILE) + 6);
  for (const [i, z] of zeilen) if (i < von || i >= bis) { z.remove(); zeilen.delete(i); }
  for (let i = von; i < bis; i++) {
    if (zeilen.has(i)) continue;
    const z = songZeile(i);
    zeilen.set(i, z);
    $('songs-innen').append(z);
  }
  // Cover erst holen, wenn das Scrollen kurz ruht
  clearTimeout(bilderTimer);
  bilderTimer = setTimeout(() => {
    for (const [i, z] of zeilen) {
      if (!songs[i].cover || z.dataset.bild) continue;
      z.dataset.bild = '1';
      bild('song', songs[i].id).then((u) => { if (u && z.isConnected) { const im = new Image(); im.alt = ''; im.src = u; z.firstChild.replaceChildren(im); } });
    }
  }, 120);
}
function markiere() {
  for (const [i, z] of zeilen) z.classList.toggle('laeuft', songs[i].id === laeuftId);
}
$('songliste').addEventListener('scroll', () => { if (seite === 'songs') { songsOben = $('songliste').scrollTop; maleSongs(); } }, { passive: true });
window.addEventListener('resize', maleSongs);
async function spiele(song) {
  const x = playlist;
  try {
    await befehl('playlist', x.id, song);
    if (seite !== 'songs' || playlist !== x) return;
    $('musik-zurueck').dataset.gehe = 'songs'; // „Zurück“ führt wieder in die Liste
    zeige('musik');
  } catch (e) { hinweis(e.message); }
}
$('songs-innen').addEventListener('click', (e) => { const z = e.target.closest('.song'); if (z) spiele(songs[z.dataset.i].id); });
$('mischen').addEventListener('click', () => spiele());

// ---------- Koppeln ----------
async function koppeln(daten) {
  const { token: t } = await api('/api/koppeln', daten);
  merke(t);
  zeige('menue');
}
$('code').addEventListener('input', async () => {
  const feld = $('code');
  const z = feld.value.replace(/\D/g, '').slice(0, 6);
  feld.value = z.length > 3 ? z.slice(0, 3) + ' ' + z.slice(3) : z;
  $('code-fehler').textContent = '';
  if (z.length < 6 || feld.disabled) return;
  feld.disabled = true;
  try { await koppeln({ code: z }); feld.blur(); } catch (e) { $('code-fehler').textContent = e.message; }
  feld.value = '';
  feld.disabled = false;
});

(async () => {
  const schluessel = location.hash.slice(1);
  if (schluessel) {
    history.replaceState(null, '', '/');
    try { return await koppeln({ schluessel }); } catch (e) { if (!token) $('code-fehler').textContent = e.message; }
  }
  zeige(token ? 'uhr' : 'koppeln');
})();
