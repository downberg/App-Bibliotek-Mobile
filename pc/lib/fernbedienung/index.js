// Bibliothek – Handy-Fernbedienung (PC-Seite)
// Eigener kleiner Server im Heimnetz. Er kennt nur die Befehle unten (Musik, Playlists, Spiele starten)
// und reicht nichts anderes aus der Bibliothek weiter: kein Dateizugriff, kein App-Token.
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const qrcode = require('./qrcode.js');

const PORT = Number(process.env.FERNBEDIENUNG_PORT) || 47812;
const HANDY = path.join(__dirname, 'handy');
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/nosleep.js': ['nosleep.js', 'text/javascript; charset=utf-8'],
  '/app.css': ['app.css', 'text/css; charset=utf-8'],
  '/icon.png': ['icon.png', 'image/png'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
};
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src data:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const PAIR_MS = 5 * 60 * 1000;
const MAX_TRIES = 5;

let ctx = null; // { getWin, dataDir, log }
let server = null;
let startError = null;
let pair = null; // { code, key, until, tries }
let cfg = { enabled: false, devices: [] };

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const same = (a, b) => { const x = Buffer.from(sha(a)); const y = Buffer.from(sha(b)); return crypto.timingSafeEqual(x, y); };
const cfgFile = () => path.join(ctx.dataDir, 'fernbedienung.json');
const save = () => fs.writeFileSync(cfgFile(), JSON.stringify(cfg, null, 2));

// ---------- Netzwerk ----------
const plain = (ip) => String(ip || '').replace(/^::ffff:/, '');
function isPrivate(ip) {
  ip = plain(ip);
  return ip === '::1' || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
}
function addresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    const virtual = /vethernet|virtual|vmware|vbox|wsl|hyper-v|docker|tailscale|zerotier|vpn|tun|tap/i.test(name);
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal || !isPrivate(a.address) || a.address.startsWith('169.254.')) continue;
      out.push({ ip: a.address, score: (virtual ? 0 : 10) + (a.address.startsWith('192.168.') ? 2 : a.address.startsWith('10.') ? 1 : 0) });
    }
  }
  return out.sort((a, b) => b.score - a.score).map((a) => a.ip);
}
// Nur direkte IP-Adressen annehmen, damit keine fremde Webseite per DNS-Trick zugreifen kann
const hostOk = (h) => /^(\d{1,3}(\.\d{1,3}){3}|localhost)(:\d+)?$/.test(h || '');

// ---------- Verbindung zum App-Fenster ----------
async function page(fn, arg) {
  const win = ctx.getWin && ctx.getWin();
  if (!win) throw new Error('Die Bibliothek ist gerade nicht offen.');
  const code = `(${fn})(${JSON.stringify(arg === undefined ? null : arg)})`;
  let timer;
  try {
    return await Promise.race([
      win.webContents.executeJavaScript(code, true),
      new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('Die Bibliothek antwortet nicht.')), 4000); }),
    ]);
  } finally { clearTimeout(timer); }
}

// Diese Funktionen laufen im App-Fenster und nutzen dessen vorhandenen Player
/* global Player, M, state, tById, coverUrl, gameImg, isGame, gameById, call */
const inPage = {
  stand: () => {
    const t = Player.cur();
    const a = Player.audio;
    return {
      titel: t ? { id: t.id, name: t.title, kuenstler: t.artist, cover: !!t.cover } : null,
      spielt: !!t && !a.paused,
      zeit: t ? a.currentTime || 0 : 0,
      dauer: t ? a.duration || t.duration || 0 : 0,
    };
  },
  pause: () => {
    if (Player.cur()) return Player.toggle();
    Player.playList(M.data.tracks.map((t) => t.id), 0, { shuffle: true });
  },
  weiter: () => { Player.step(1); },
  zurueck: () => { Player.step(-1); },
  playlists: () => {
    if (!M.loaded) throw new Error('Die Musik wird am PC noch geladen.');
    const cover = (ids) => (ids.map(tById).find((t) => t && t.cover) || {}).id || null;
    const fav = M.data.tracks.filter((t) => t.fav).map((t) => t.id);
    const all = M.data.tracks.map((t) => t.id);
    return [
      { id: 'alle', name: 'Alle Songs', ids: all },
      { id: 'fav', name: 'Lieblingssongs', ids: fav },
      ...M.data.playlists.map((p) => ({ id: p.id, name: p.name, ids: p.trackIds.filter(tById) })),
    ].map((p) => ({ id: p.id, name: p.name, anzahl: p.ids.length, bild: cover(p.ids) }));
  },
  // Songs einer Playlist in der Reihenfolge der App. Mit „los“ zusätzlich abspielen:
  // { song } ab diesem Song, sonst gemischt.
  songs: ({ id, los, song }) => {
    const pl = M.data.playlists.find((p) => p.id === id);
    const alle = M.data.tracks;
    const nachId = new Map(alle.map((t) => [t.id, t]));
    const list = id === 'alle' ? alle : id === 'fav' ? alle.filter((t) => t.fav) : pl ? pl.trackIds.map((x) => nachId.get(x)).filter(Boolean) : null;
    if (!list) return null;
    if (!los) return list.map((t) => ({ id: t.id, name: t.title, kuenstler: t.artist, dauer: t.duration || 0, cover: !!t.cover }));
    const start = song ? list.findIndex((t) => t.id === song) : 0;
    if (!list.length || start < 0) return null;
    Player.playList(list.map((t) => t.id), start, song ? {} : { shuffle: true });
    return true;
  },
  spiele: () => state.games.filter((g) => isGame(g) && g.installed)
    .sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0))
    .map((g) => ({ id: g.id, name: g.name, bild: gameImg(g) ? g.id : null })),
  spiel: async (id) => {
    const g = gameById(id);
    if (!g || !isGame(g) || !g.installed) return false;
    await call('launch', { id });
    return true;
  },
  bildSong: (id) => { const t = tById(id); return t && t.cover ? location.origin + coverUrl(t.cover) : null; },
  bildSpiel: (id) => { const g = gameById(id); const u = g && isGame(g) && gameImg(g); return u ? location.origin + u : null; },
};

// ---------- HTTP ----------
function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(obj));
}
async function body(req) {
  let s = '';
  for await (const c of req) { s += c; if (s.length > 2000) throw new Error('Anfrage zu groß.'); }
  try { const j = JSON.parse(s || '{}'); return j && typeof j === 'object' ? j : {}; } catch { return {}; }
}
function device(req) {
  const t = req.headers['x-handy'];
  if (!t) return null;
  const h = sha(t);
  return cfg.devices.find((d) => d.hash === h) || null;
}
function deviceName(ua) {
  if (/iPad/.test(ua)) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return 'Android-Gerät';
  return 'Browser';
}
function connect(req, res, b) {
  const p = pair;
  if (!p || Date.now() > p.until) { pair = null; return send(res, 403, { fehler: 'Der Code ist abgelaufen. Öffne am PC „Handy“ für einen neuen.' }); }
  const ok = (b.schluessel && same(b.schluessel, p.key)) || (b.code && same(String(b.code).replace(/\D/g, ''), p.code));
  if (!ok) {
    if (++p.tries >= MAX_TRIES) { pair = null; return send(res, 403, { fehler: 'Zu viele Versuche. Öffne am PC „Handy“ für einen neuen Code.' }); }
    return send(res, 403, { fehler: 'Der Code stimmt nicht.' });
  }
  pair = null;
  const token = crypto.randomBytes(24).toString('hex');
  cfg.devices.push({ id: crypto.randomBytes(6).toString('hex'), hash: sha(token), name: deviceName(req.headers['user-agent'] || ''), seit: Date.now() });
  save();
  ctx.log('Fernbedienung: Handy gekoppelt');
  send(res, 200, { token });
}
async function image(res, kind, id) {
  const url = await page(kind === 'spiel' ? inPage.bildSpiel : inPage.bildSong, id);
  if (!url || !/^http:\/\/127\.0\.0\.1:\d+\/media\//.test(url)) return send(res, 404, {});
  await new Promise((done) => {
    http.get(url, (r) => {
      const type = r.headers['content-type'] || '';
      if (r.statusCode !== 200 || !type.startsWith('image/')) { r.resume(); send(res, 404, {}); return done(); }
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      r.pipe(res);
      r.on('close', done);
    }).on('error', () => { if (!res.headersSent) send(res, 502, {}); done(); });
  });
}
async function handle(req, res) {
  if (!isPrivate(req.socket.remoteAddress) || !hostOk(req.headers.host)) return send(res, 403, { fehler: 'Nur im Heimnetz erreichbar.' });
  const p = req.url.split('?')[0];
  if (req.method === 'GET' && Object.prototype.hasOwnProperty.call(FILES, p)) {
    const [f, type] = FILES[p];
    const data = await fs.promises.readFile(path.join(HANDY, f));
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    return res.end(data);
  }
  if (p === '/api/koppeln' && req.method === 'POST') return connect(req, res, await body(req));
  if (!p.startsWith('/api/')) return send(res, 404, {});
  if (!device(req)) return send(res, 401, { fehler: 'Nicht gekoppelt.' });

  if (req.method === 'GET') {
    if (p === '/api/stand') return send(res, 200, await page(inPage.stand));
    if (p === '/api/playlists') return send(res, 200, await page(inPage.playlists));
    if (p === '/api/spiele') return send(res, 200, await page(inPage.spiele));
    const l = p.match(/^\/api\/songs\/([\w-]{1,80})$/);
    if (l) {
      const songs = await page(inPage.songs, { id: l[1] });
      return songs ? send(res, 200, songs) : send(res, 404, { fehler: 'Diese Playlist gibt es nicht mehr.' });
    }
    const m = p.match(/^\/api\/bild\/(song|spiel)\/([\w-]{1,80})$/);
    if (m) return image(res, m[1], m[2]);
  }
  if (req.method === 'POST' && p === '/api/befehl') {
    const { befehl, id, song } = await body(req);
    if (['pause', 'weiter', 'zurueck'].includes(befehl)) await page(inPage[befehl]);
    else if (['playlist', 'spiel'].includes(befehl) && typeof id === 'string') {
      const ok = befehl === 'spiel' ? await page(inPage.spiel, id) : await page(inPage.songs, { id, los: true, song: typeof song === 'string' ? song : null });
      if (!ok) return send(res, 404, { fehler: 'Nicht gefunden.' });
    } else return send(res, 400, { fehler: 'Unbekannter Befehl.' });
    return send(res, 200, await page(inPage.stand));
  }
  send(res, 404, {});
}

function listen() {
  if (server) return Promise.resolve();
  return new Promise((done) => {
    const s = http.createServer((req, res) => {
      handle(req, res).catch((e) => { if (!res.headersSent) send(res, 503, { fehler: e.message }); else res.end(); });
    });
    s.once('error', (e) => {
      startError = e.code === 'EADDRINUSE' ? `Port ${PORT} ist schon belegt.` : e.message;
      ctx.log('Fernbedienung:', startError);
      done();
    });
    s.listen(PORT, '0.0.0.0', () => { server = s; startError = null; ctx.log('Fernbedienung läuft auf Port', PORT); done(); });
    s.unref();
  });
}
function stop() {
  if (!server) return;
  server.close();
  server.closeAllConnections?.();
  server = null;
}

function qrSvg(text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 6, margin: 12, scalable: true });
}
function info() {
  if (!ctx) return { verfuegbar: false };
  const ips = addresses();
  const active = pair && Date.now() < pair.until;
  return {
    verfuegbar: true,
    an: cfg.enabled,
    fehler: startError || (cfg.enabled && !ips.length ? 'Keine Verbindung zum Heimnetz gefunden.' : null),
    adressen: ips.map((ip) => `http://${ip}:${PORT}`),
    code: active ? pair.code : null,
    qr: active && ips.length ? qrSvg(`http://${ips[0]}:${PORT}/#${pair.key}`) : null,
    handys: cfg.devices.map(({ id, name, seit }) => ({ id, name, seit })),
  };
}

// Aufrufe aus der PC-App (nur über deren eigene, geschützte Schnittstelle erreichbar)
const api = {
  fernInfo: async () => info(),
  fernAn: async () => {
    if (!ctx) throw new Error('Die Fernbedienung geht nur in der App.');
    cfg.enabled = true;
    save();
    await listen();
    return info();
  },
  fernAus: async () => { cfg.enabled = false; pair = null; save(); stop(); return info(); },
  fernCode: async () => {
    if (!cfg.enabled) throw new Error('Die Fernbedienung ist aus.');
    pair = { code: String(crypto.randomInt(0, 1e6)).padStart(6, '0'), key: crypto.randomBytes(16).toString('hex'), until: Date.now() + PAIR_MS, tries: 0 };
    return info();
  },
  fernCodeWeg: async () => { pair = null; return info(); },
  fernTrennen: async ({ id }) => { cfg.devices = cfg.devices.filter((d) => d.id !== id); save(); return info(); },
};

// Aus main.js: getWin liefert das App-Fenster
function start(options) {
  ctx = { log: () => {}, ...options };
  try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(cfgFile(), 'utf8')) }; } catch {}
  return cfg.enabled ? listen() : Promise.resolve();
}

module.exports = { start, stop, api };
