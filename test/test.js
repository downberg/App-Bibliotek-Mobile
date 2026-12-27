// Prüft Fernbedienung und Handy-App gegen die echte PC-App (ohne Electron, Fenster = Chromium).
//   node test/test.js <resources/app mit eingebauter Fernbedienung> [Ordner für Bildschirmfotos]
'use strict';
/* global Player, M */
const assert = require('assert');
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium, devices } = require('playwright');

const app = path.resolve(process.argv[2]);
const shots = process.argv[3];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fern-'));
const dataDir = path.join(tmp, 'Spielebibliothek');
Object.assign(process.env, { APPDATA: tmp, SPIELEBIBLIOTHEK_NO_WINDOW: '1', SPIELEBIBLIOTHEK_PORT: '47911', FERNBEDIENUNG_PORT: '47912' });

// Feste Heimnetz-Adresse, damit der Test überall gleich läuft
os.networkInterfaces = () => ({ WLAN: [{ family: 'IPv4', internal: false, address: '192.168.178.20' }] });

// Beispieldaten: drei Songs mit Cover, eine Playlist, ein Spiel
function seed() {
  const musik = path.join(tmp, 'musik');
  fs.mkdirSync(path.join(dataDir, 'mcovers'), { recursive: true });
  fs.mkdirSync(musik);
  const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a]);
  const tracks = [['Nachtfahrt', 'Beispiel Band'], ['Ein ziemlich langer Songtitel mit Zusatz (Radio Edit)', 'Zweite Band'], ['Regen', 'Dritte Band']].map(([title, artist], i) => {
    const file = path.join(musik, i + '.mp3');
    ff('-f', 'lavfi', '-i', `sine=frequency=${300 + i * 100}:duration=60`, file);
    const cover = crypto.createHash('sha1').update('c' + i).digest('hex').slice(0, 20) + '.jpg';
    ff('-f', 'lavfi', '-i', `gradients=size=600x600:c0=${['#23395b', '#7a2e3a', '#2f5d50'][i]}:c1=${['#e0a458', '#f2d0a4', '#0f1115'][i]}:duration=1:seed=${i + 1}`, '-frames:v', '1', path.join(dataDir, 'mcovers', cover));
    return { id: crypto.randomUUID(), title, artist, album: '', genre: '', path: file, file, ext: 'mp3', duration: 60, cover, addedAt: Date.now(), fav: i === 0 };
  });
  fs.writeFileSync(path.join(dataDir, 'media.json'), JSON.stringify({ version: 1, tracks, organizeV1: true, autoCoverV1: true, playlists: [{ id: crypto.randomUUID(), name: 'Zum Fahren', trackIds: tracks.map((t) => t.id) }, { id: crypto.randomUUID(), name: 'Leer', trackIds: [] }] }));
  const folder = path.join(tmp, 'spiel');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'spiel.exe'), 'x');
  fs.writeFileSync(path.join(dataDir, 'library.json'), JSON.stringify({ games: [{ id: 'g1', name: 'Rennspiel', folder, exe: 'spiel.exe', category: 'spiele', addedAt: 1 }, { id: 'g2', name: 'Werkzeug', folder, exe: 'spiel.exe', category: 'tools', addedAt: 1 }] }));
}

(async () => {
  seed();
  require(path.join(app, 'server.js'));
  const fern = require(path.join(app, 'lib', 'fernbedienung'));
  await new Promise((r) => setTimeout(r, 800));
  const s = JSON.parse(fs.readFileSync(path.join(dataDir, 'session.json'), 'utf8'));
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const pc = await browser.newPage({ viewport: { width: 1300, height: 860 } });
  await fern.start({ dataDir, getWin: () => ({ webContents: { executeJavaScript: (c) => pc.evaluate(c) } }) });
  await pc.goto(`http://127.0.0.1:${s.port}/?t=${s.token}`);
  pc.setDefaultTimeout(6000);
  pc.on('pageerror', (e) => errors.push('PC: ' + e.message));
  const base = 'http://127.0.0.1:47912';
  const shot = (p, n) => shots && p.screenshot({ path: path.join(shots, n + '.png') });

  // Aus, solange niemand einschaltet
  await assert.rejects(fetch(base + '/'));
  await pc.click('#btn-handy');
  await pc.click('[data-f="an"]');
  await pc.waitForSelector('.fern-code');
  await shot(pc, 'pc-koppeln');
  const code = (await pc.textContent('.fern-code')).replace(/\D/g, '');

  // Ohne Kopplung geht nichts
  for (const p of ['/api/stand', '/api/playlists', '/api/spiele', '/api/bild/song/x']) assert.equal((await fetch(base + p)).status, 401);
  assert.equal((await fetch(base + '/api/befehl', { method: 'POST', body: '{"befehl":"weiter"}' })).status, 401);
  assert.equal((await fetch(base + '/..%2f..%2fserver.js')).status, 404);
  const evil = await new Promise((r) => require('http').get(base + '/', { headers: { Host: 'boese.example:47912' } }, (x) => { x.resume(); r(x.statusCode); }));
  assert.equal(evil, 403);

  // Handy koppeln: falscher, dann richtiger Code
  const c = await browser.newContext({ ...devices['iPhone 13'], locale: 'de-DE', timezoneId: 'Europe/Berlin' });
  const h = await c.newPage();
  h.setDefaultTimeout(6000);
  h.on('pageerror', (e) => errors.push('Handy: ' + e.message));
  h.on('console', (m) => m.type() === 'error' && !/403|503/.test(m.text()) && errors.push('Handy: ' + m.text()));
  await h.clock.install();
  await h.goto(base);
  await h.fill('#code', code === '000000' ? '111111' : '000000');
  await h.waitForFunction(() => document.getElementById('code-fehler').textContent.includes('stimmt nicht'));
  await h.fill('#code', code);
  await h.waitForSelector('#menue', { state: 'visible' });
  await h.waitForTimeout(300);
  await shot(h, 'menue');

  // Nach einer Minute zurück zur Uhr, Tippen öffnet das Menü
  await h.clock.runFor(59000);
  assert.equal(await h.getAttribute('body', 'data-seite'), 'menue');
  await h.clock.runFor(2000);
  assert.equal(await h.getAttribute('body', 'data-seite'), 'uhr');
  await h.waitForTimeout(400);
  await shot(h, 'uhr');
  await h.tap('#uhr');
  assert.equal(await h.getAttribute('body', 'data-seite'), 'menue');

  // Playlist starten, dann Musik steuern
  const sagt = (t) => h.waitForFunction((x) => document.getElementById('titel').textContent === x, t);
  const jetzt = () => pc.evaluate('({ titel: Player.cur() && Player.cur().title, laeuft: !Player.audio.paused })');
  await h.tap('[data-gehe="playlists"]');
  await h.waitForSelector('.kachel img');
  await h.waitForTimeout(300);
  await shot(h, 'playlists');
  const k = await h.locator('.kachel').first().boundingBox();
  assert.ok(k.height > k.width, 'Kacheln sind zusammengedrückt');
  assert.equal(await h.locator('.kachel').count(), 2 + await pc.evaluate(() => M.data.playlists.length));

  // Große Liste: alle Songs da, aber nur wenige Zeilen im Dokument
  const alle = await pc.evaluate(() => M.data.tracks.length);
  assert.ok(alle > 1000);
  await h.tap('.kachel:has-text("Alle Songs")');
  await h.waitForSelector('.song');
  await h.evaluate(() => { const b = document.getElementById('songliste'); b.scrollTop = b.scrollHeight; });
  await h.waitForSelector(`.song[data-i="${alle - 1}"]`);
  assert.ok(await h.locator('.song').count() < 40);
  await h.tap('#songs .zurueck');

  // Playlist öffnen spielt noch nichts, erst der Song
  await h.tap('.kachel:has-text("Leer")');
  await h.waitForSelector('#songs .leer:has-text("noch keine Songs")');
  await h.tap('#songs .zurueck');
  await h.tap('.kachel:has-text("Zum Fahren")');
  await h.waitForSelector('.song');
  assert.equal(await h.locator('.song').count(), 3);
  assert.equal((await jetzt()).laeuft, false);
  await h.clock.runFor(200);
  await h.waitForSelector('.song img');
  await h.waitForTimeout(300);
  await shot(h, 'songs');
  await h.tap('.song[data-i="1"]');
  await sagt('Ein ziemlich langer Songtitel mit Zusatz (Radio Edit)');
  await h.tap('#musik-zurueck');
  await h.waitForSelector('.song.laeuft[data-i="1"]');
  await h.waitForTimeout(300);
  await shot(h, 'songs-laeuft');
  await h.tap('#mischen');
  await h.waitForSelector('#cover-bild:not([hidden])');
  await pc.waitForFunction(() => !Player.audio.paused && Player.audio.currentTime > 0);
  await h.clock.runFor(1100);
  await h.waitForSelector('.spielt');
  const erst = (await jetzt()).titel;
  await sagt(erst);
  await h.waitForTimeout(300);
  await shot(h, 'musik');
  await h.tap('[data-befehl="weiter"]');
  const zweit = (await jetzt()).titel;
  assert.notEqual(zweit, erst);
  await sagt(zweit);
  await h.tap('[data-befehl="zurueck"]');
  await sagt(erst);
  await pc.waitForFunction(() => !Player.audio.paused);
  await h.tap('[data-befehl="pause"]');
  await h.waitForSelector('#musik:not(.spielt)');
  assert.equal((await jetzt()).laeuft, false);
  await h.evaluate(() => document.fullscreenElement && document.exitFullscreen());
  await h.setViewportSize({ width: 844, height: 390 });
  await h.waitForTimeout(300);
  await shot(h, 'musik-quer');
  // Zurück: Musik, Songs, Playlists, Menü
  for (const x of ['musik', 'songs', 'liste']) await h.tap(`#${x} .zurueck`);
  await h.waitForTimeout(300);
  await shot(h, 'menue-quer');

  // Spiele: nur Spiele, Start erst beim zweiten Tipp
  const starts = [];
  await pc.route('**/api/launch', (r) => { starts.push(r.request().postDataJSON().id); r.fulfill({ json: { ok: true } }); });
  await h.tap('[data-gehe="spiele"]');
  await h.waitForSelector('.kachel');
  assert.equal(await h.locator('.kachel').count(), 1);
  await h.tap('.kachel');
  assert.deepEqual(starts, []);
  await h.tap('.kachel');
  await h.waitForSelector('.hinweis.da');
  assert.deepEqual(starts, ['g1']);
  const fremd = await h.evaluate(async () => (await fetch('/api/befehl', { method: 'POST', headers: { 'X-Handy': localStorage.getItem('handy') }, body: '{"befehl":"spiel","id":"g2"}' })).status);
  assert.equal(fremd, 404);

  // Code ist verbraucht, zweites Handy per QR-Schlüssel, Trennen sperrt aus
  assert.equal((await fetch(base + '/api/koppeln', { method: 'POST', body: JSON.stringify({ code }) })).status, 403);
  await pc.waitForSelector('[data-weg]');
  const i = await fern.api.fernCode();
  assert.ok(i.qr.startsWith('<svg'));
  for (let n = 0; n < 5; n++) await fetch(base + '/api/koppeln', { method: 'POST', body: '{"code":"x"}' });
  assert.equal((await fetch(base + '/api/koppeln', { method: 'POST', body: JSON.stringify({ code: i.code }) })).status, 403);
  await pc.waitForTimeout(1600);
  await pc.click('[data-weg]');
  await h.evaluate(() => { location.reload(); });
  await h.waitForSelector('#uhr', { state: 'visible' });
  await h.tap('#uhr');
  await h.tap('[data-gehe="musik"]');
  await h.waitForSelector('#koppeln', { state: 'visible' });
  await h.waitForTimeout(300);
  await shot(h, 'koppeln');
  // Erwartet: 401 nach dem Trennen, 404 für fremdes Programm und fehlendes Symbol, Wake Lock im Testbrowser
  assert.deepEqual(errors.filter((e) => !/401|404|Wake Lock/.test(e)), []);

  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Alle Prüfungen bestanden.');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
