// Baut die Fernbedienung in die installierte Bibliothek ein oder bringt sie auf den neuen Stand.
//   node pc/einbauen.js "<...>\Spielebibliothek\resources\app"
// Legt vorher ein Backup der geänderten Dateien an und kann beliebig oft laufen.
'use strict';
const fs = require('fs');
const path = require('path');

const app = process.argv[2];
const repo = path.join(__dirname, '..');
if (!app || !fs.existsSync(path.join(app, 'main.js')) || !fs.existsSync(path.join(app, 'server.js'))) {
  console.error('Bitte den Ordner resources\\app der Bibliothek angeben.');
  process.exit(1);
}

// Marker im Code -> [Stelle, neuer Text]; jede Stelle muss genau einmal vorkommen
const edits = {
  'main.js': [
    [/^(\s*)createWindow\(\); setTimeout\(|^(\s*)createWindow\(\);/m, (m) => m.replace('createWindow();', "createWindow();\n  try { require('./lib/fernbedienung').start({ getWin: () => win, dataDir, log: (...a) => mainLog(...a) }); } catch (e) { mainLog('Fernbedienung', e.message); }\n ")],
  ],
  'server.js': [
    [/^\/\/ -+ HTTP -+$/m, (m) => `// Handy-Fernbedienung\nObject.assign(api, require('./lib/fernbedienung').api);\n\n${m}`],
  ],
  'public/index.html': [
    [/^.*<link rel="stylesheet" href="shell\.css" \/>.*$/m, (m) => `${m}\n  <link rel="stylesheet" href="fernbedienung.css" />`],
    [/^.*<script src="polish\.js"><\/script>.*$/m, (m) => `${m}\n  <script src="fernbedienung.js"></script>`],
  ],
};

// Erst alles prüfen, dann erst schreiben
const out = {};
for (const [f, list] of Object.entries(edits)) {
  let text = fs.readFileSync(path.join(app, f), 'utf8');
  if (/fernbedienung/i.test(text)) continue;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  text = text.replace(/\r\n/g, '\n');
  for (const [re, fn] of list) {
    const n = (text.match(new RegExp(re.source, 'gm')) || []).length;
    if (n !== 1) { console.error(`${f}: Stelle ${re} ${n}-mal gefunden, nichts geändert.`); process.exit(1); }
    text = text.replace(re, fn);
  }
  out[f] = text.replace(/\n/g, eol);
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const backup = path.join(app, '..', '..', '..', `backup-vor-fernbedienung-${stamp}`);
for (const f of Object.keys(out)) {
  fs.mkdirSync(path.dirname(path.join(backup, f)), { recursive: true });
  fs.copyFileSync(path.join(app, f), path.join(backup, f));
}
const copy = (from, to) => {
  fs.mkdirSync(to, { recursive: true });
  for (const n of fs.readdirSync(from)) if (fs.statSync(path.join(from, n)).isFile()) fs.copyFileSync(path.join(from, n), path.join(to, n));
};
copy(path.join(repo, 'pc', 'lib', 'fernbedienung'), path.join(app, 'lib', 'fernbedienung'));
copy(path.join(repo, 'handy'), path.join(app, 'lib', 'fernbedienung', 'handy'));
copy(path.join(repo, 'pc', 'public'), path.join(app, 'public'));
for (const [f, text] of Object.entries(out)) fs.writeFileSync(path.join(app, f), text);
console.log(Object.keys(out).length ? `Eingebaut. Backup: ${path.resolve(backup)}` : 'Dateien aktualisiert (war schon eingebaut).');
console.log('Bitte die Bibliothek einmal schließen und neu öffnen.');
