// Bibliothek – Knopf „Handy“ in der Seitenleiste: Fernbedienung einschalten und koppeln
'use strict';
/* global $, call, esc, modal, attempt */
(async () => {
  let info = await call('fernInfo').catch(() => null);
  if (!info || !info.verfuegbar) return;

  const btn = document.createElement('button');
  btn.className = 'nav';
  btn.id = 'btn-handy';
  btn.title = 'Handy als Fernbedienung';
  btn.innerHTML = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="20" x="5" y="2" rx="2"/><path d="M12 18h.01"/></svg><span class="lbl">Handy</span>';
  $('#btn-tv').before(btn);

  const view = () => {
    if (!info.an) {
      return `<p>Steuere Musik und Spiele mit deinem Handy. Beide Geräte müssen im selben WLAN sein.</p>
        <p class="hint">Beim ersten Einschalten fragt Windows, ob die Bibliothek ins Netzwerk darf. Wähle dort „Zulassen“ für private Netzwerke.</p>
        <button class="btn primary" data-f="an">Einschalten</button>`;
    }
    const phones = info.handys.map((h) => `<div class="fern-row"><span>${esc(h.name)} <span class="hint">seit ${new Date(h.seit).toLocaleDateString('de-DE')}</span></span><button class="btn small ghost" data-weg="${esc(h.id)}">Trennen</button></div>`).join('');
    return `${info.fehler ? `<p style="color:var(--warn)">${esc(info.fehler)}</p>` : ''}
      ${info.qr ? `<div class="fern-pair"><div class="fern-qr">${info.qr}</div><div>
          <p>Scanne den Code mit der Kamera deines Handys.</p>
          <p class="hint">Oder öffne ${info.adressen.map((a) => `<b>${esc(a)}</b>`).join(' oder ')} und gib diese Zahl ein:</p>
          <div class="fern-code">${esc(info.code.slice(0, 3))} ${esc(info.code.slice(3))}</div>
          <p class="hint">Gilt 5 Minuten und für ein Handy.</p></div></div>`
        : '<button class="btn primary" data-f="code">Handy verbinden</button>'}
      ${phones ? `<h4>Verbundene Handys</h4>${phones}` : ''}
      <p><button class="btn small ghost" data-f="aus">Fernbedienung ausschalten</button></p>`;
  };

  btn.addEventListener('click', async () => {
    info = await call('fernInfo');
    if (info.an && !info.handys.length && !info.code) info = await call('fernCode');
    let timer = null;
    await modal({
      title: 'Handy als Fernbedienung',
      body: '<div id="fern"></div>',
      buttons: [{ label: 'Schließen', value: null }],
      onOpen: (root) => {
        const box = $('#fern', root);
        const paint = () => { box.innerHTML = view(); };
        paint();
        box.addEventListener('click', async (e) => {
          const b = e.target.closest('button');
          if (!b) return;
          b.disabled = true;
          await attempt(async () => {
            if (b.dataset.weg) info = await call('fernTrennen', { id: b.dataset.weg });
            else if (b.dataset.f === 'an') { await call('fernAn'); info = await call('fernCode'); }
            else if (b.dataset.f === 'code') info = await call('fernCode');
            else if (b.dataset.f === 'aus') info = await call('fernAus');
          });
          paint();
        });
        // Sobald das Handy verbunden ist oder der Code abläuft, Ansicht auffrischen
        timer = setInterval(async () => {
          const neu = await call('fernInfo').catch(() => null);
          if (neu && (neu.code !== info.code || neu.handys.length !== info.handys.length)) { info = neu; paint(); }
        }, 1500);
      },
    });
    clearInterval(timer);
    call('fernCodeWeg').catch(() => {});
  });
})();
