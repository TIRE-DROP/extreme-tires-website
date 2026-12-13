/* et-scan.js (db/357, Dec 13 2026): the shared "Scan" sheet for every Extreme Tires app and extremetires.com.
 * Justin: scan door stickers, VINs and tires so it's easy for the customer; camera on phones, an upload button on desktops.
 * No libraries, no cookies. The photo is shrunk to 1600 px in the browser and sent once to the `scan` edge function
 * (supabase/functions/scan), which reads it with Claude and keeps nothing. VIN barcodes are read on the phone when the
 * browser can (BarcodeDetector), so those need no photo upload at all.
 *
 *   ETScan.open({
 *     endpoint: 'https://<project>.supabase.co/functions/v1/scan',
 *     headers: async () => ({ authorization: 'Bearer <staff token>' }),   // optional (staff apps); customers send none
 *     mode: 'auto' | 'door' | 'vin' | 'tire',      // first tab (default 'door')
 *     modes: ['door', 'vin', 'tire'],               // tabs to show
 *     lang: 'en' | 'es',
 *     preview: '<key>',                             // public "test" mode only (?scan=<key> on the page)
 *     onUse: (r) => {}                              // r = { kind, sizes:[...], door, tire, vin, vehicle, reading }
 *   })
 *   ETScan.status({ endpoint, headers, preview }) -> Promise<boolean>   (show the Scan button only when true)
 *   ETScan.previewKey() -> ?scan=<key> from the address bar (kept for this tab)
 */
(function () {
  'use strict';
  if (window.ETScan) return;
  var MAX = 1600, Q = 0.85;
  var T = {
    en: { title: 'Scan to fill it in', door: 'Door sticker', vin: 'VIN', tire: 'Tire',
      hint_door: 'Open the driver door. Snap the tire sticker on the door frame (it lists tire size and pressure).',
      hint_vin: 'Snap the VIN: bottom corner of the windshield, the door frame sticker, or your registration or insurance card.',
      hint_tire: 'Snap the side of the tire where the size is written (like 265/70R17). Get the DOT date too if you can.',
      take: 'Take a photo', upload: 'Upload a photo', reading: 'Reading your photo...', use: 'Use this', again: 'Try again', type: 'Type it in instead',
      close: 'Close', front: 'Front', rear: 'Rear', spare: 'Spare', size: 'Tire size', vehicle: 'Vehicle', made: 'Made', weeks: 'week',
      years_old: 'years old', old_warn: 'Tires over 6 years old should be checked, even with good tread.', check_vin: 'Check this VIN: one character may be off.',
      nothing: 'Could not read that one.', fixed: 'We fixed one unclear character.', loadspeed: 'Load / speed', pressure: 'pressure',
      privacy: 'Your photo is only used to read the label. We do not keep it.', staggered: 'Different sizes front and rear.' },
    es: { title: 'Escanea y lo llenamos', door: 'Etiqueta de puerta', vin: 'VIN', tire: 'Goma',
      hint_door: 'Abre la puerta del chofer. Toma foto de la etiqueta del marco (dice la medida y la presión de las gomas).',
      hint_vin: 'Toma foto del VIN: esquina baja del parabrisas, etiqueta del marco de la puerta, o tu registro o seguro.',
      hint_tire: 'Toma foto del costado de la goma donde dice la medida (como 265/70R17). Incluye la fecha DOT si puedes.',
      take: 'Tomar foto', upload: 'Subir foto', reading: 'Leyendo tu foto...', use: 'Usar esto', again: 'Intentar otra vez', type: 'Escribirlo a mano',
      close: 'Cerrar', front: 'Delante', rear: 'Atrás', spare: 'Repuesto', size: 'Medida', vehicle: 'Vehículo', made: 'Hecha', weeks: 'semana',
      years_old: 'años', old_warn: 'Gomas de más de 6 años deben revisarse, aunque tengan buen dibujo.', check_vin: 'Revisa este VIN: puede tener un carácter mal.',
      nothing: 'No pudimos leer esa foto.', fixed: 'Corregimos un carácter que no se veía claro.', loadspeed: 'Carga / velocidad', pressure: 'presión',
      privacy: 'Tu foto solo se usa para leer la etiqueta. No la guardamos.', staggered: 'Medidas distintas delante y atrás.' }
  };
  var CSS = '.ets-bg{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:2147483000;display:flex;align-items:flex-end;justify-content:center}' +
    '@media(min-width:700px){.ets-bg{align-items:center}}' +
    '.ets{background:#fff;color:#111;font:16px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;width:100%;max-width:460px;max-height:92vh;overflow:auto;border-radius:18px 18px 0 0;padding:18px 18px 22px;box-sizing:border-box}' +
    '@media(min-width:700px){.ets{border-radius:18px}}' +
    '.ets *{box-sizing:border-box}.ets h2{font-size:20px;margin:0 0 12px;display:flex;justify-content:space-between;align-items:center}' +
    '.ets-x{background:none;border:0;font-size:26px;line-height:1;cursor:pointer;color:#555;min-width:44px;min-height:44px}' +
    '.ets-tabs{display:grid;grid-auto-flow:column;gap:6px;margin-bottom:12px}.ets-tabs button{min-height:44px;border:1px solid #ccc;background:#f5f5f5;border-radius:10px;font:inherit;font-size:15px;cursor:pointer}' +
    '.ets-tabs button[aria-pressed=true]{background:#111;color:#fff;border-color:#111}' +
    '.ets p{margin:0 0 12px}.ets-sub{color:#555;font-size:14px}.ets-btn{display:block;width:100%;min-height:48px;border-radius:12px;border:0;background:var(--ets-accent,#d71920);color:#fff;font:inherit;font-weight:600;margin:8px 0;cursor:pointer}' +
    '.ets-btn.ol{background:#fff;color:#111;border:1px solid #bbb}.ets-link{background:none;border:0;color:#555;text-decoration:underline;font:inherit;font-size:14px;width:100%;min-height:44px;cursor:pointer}' +
    '.ets-img{width:100%;max-height:220px;object-fit:contain;border-radius:10px;background:#eee;margin-bottom:10px}' +
    '.ets-row{display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid #eee}.ets-row b{font-weight:600;text-align:right}' +
    '.ets-warn{background:#fff4e5;border-radius:10px;padding:10px;margin:10px 0;font-size:14px}.ets-spin{width:34px;height:34px;border:4px solid #ddd;border-top-color:var(--ets-accent,#d71920);border-radius:50%;margin:14px auto;animation:ets-s 0.9s linear infinite}' +
    '@keyframes ets-s{to{transform:rotate(360deg)}}.ets-c{text-align:center}';

  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) { if (k === 'text') e.textContent = attrs[k]; else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]); else e.setAttribute(k, attrs[k]); }
    (kids || []).forEach(function (c) { if (c) e.appendChild(c); });
    return e;
  }
  function phone() { try { return matchMedia('(pointer:coarse)').matches || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent); } catch (e) { return false; } }
  function previewKey() {
    try {
      var k = new URLSearchParams(location.search).get('scan');
      if (k && /^[A-Za-z0-9_-]{8,80}$/.test(k)) sessionStorage.setItem('et-scan-pk', k);
      return sessionStorage.getItem('et-scan-pk') || '';
    } catch (e) { return ''; }
  }
  async function hdrs(o) {
    var h = { 'content-type': 'application/json' }, extra = o.headers ? await o.headers() : {};
    for (var k in extra || {}) h[k] = extra[k];
    var pk = o.preview || previewKey(); if (pk) h['x-scan-preview'] = pk;
    return h;
  }
  async function status(o) {
    try { var r = await fetch(o.endpoint + '?act=status', { headers: await hdrs(o) }); var d = await r.json(); return !!(d && d.on); } catch (e) { return false; }
  }
  // file -> {dataUrl (<=1600 px JPEG), bitmap source for barcode}
  function shrink(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight, s = Math.min(1, MAX / Math.max(w, h));
        var c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        res({ dataUrl: c.toDataURL('image/jpeg', Q), canvas: c, full: img });
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('image')); };
      img.src = url;
    });
  }
  var VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
  async function barcodeVin(src) {
    if (!('BarcodeDetector' in window)) return '';
    try {
      var det = new window.BarcodeDetector({ formats: ['code_39', 'code_128', 'data_matrix', 'qr_code', 'pdf417'] });
      var codes = await det.detect(src);
      for (var i = 0; i < codes.length; i++) {
        var v = String(codes[i].rawValue || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (v.length === 18 && v[0] === 'I') v = v.slice(1);          // some door labels prefix the VIN with "I"
        if (VIN_RE.test(v)) return v;
        var m = v.match(/[A-HJ-NPR-Z0-9]{17}/); if (m) return m[0];
      }
    } catch (e) { /* not supported for this format: fall back to the photo */ }
    return '';
  }

  function open(o) {
    o = o || {};
    var L = T[o.lang === 'es' ? 'es' : 'en'], modes = (o.modes && o.modes.length ? o.modes : ['door', 'vin', 'tire']);
    var mode = modes.indexOf(o.mode) >= 0 ? o.mode : modes[0];
    if (!o.noCss && !document.getElementById('ets-css')) document.head.appendChild(el('style', { id: 'ets-css', text: CSS }));
    var lastFocus = document.activeElement;
    var sheet = el('div', { class: 'ets', role: 'dialog', 'aria-modal': 'true', 'aria-label': L.title });
    if (o.accent) sheet.style.setProperty('--ets-accent', o.accent);
    var bg = el('div', { class: 'ets-bg', onclick: function (e) { if (e.target === bg) close(); } }, [sheet]);
    function close() { bg.remove(); document.removeEventListener('keydown', onKey); try { lastFocus && lastFocus.focus(); } catch (e) {} }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    var camIn = el('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: '' });
    var upIn = el('input', { type: 'file', accept: 'image/*', hidden: '' });
    [camIn, upIn].forEach(function (i) { i.addEventListener('change', function () { var f = i.files && i.files[0]; i.value = ''; if (f) go(f); }); });

    function head() {
      return el('h2', {}, [el('span', { text: L.title }), el('button', { class: 'ets-x', type: 'button', 'aria-label': L.close, text: '×', onclick: close })]);
    }
    function pick() {
      sheet.replaceChildren(head());
      if (modes.length > 1) sheet.appendChild(el('div', { class: 'ets-tabs', role: 'group' }, modes.map(function (m) {
        return el('button', { type: 'button', 'aria-pressed': String(m === mode), text: L[m] || m, onclick: function () { mode = m; pick(); } });
      })));
      sheet.appendChild(el('p', { text: L['hint_' + (mode === 'auto' ? 'door' : mode)] }));
      if (phone()) sheet.appendChild(el('button', { class: 'ets-btn', type: 'button', text: L.take, onclick: function () { camIn.click(); } }));
      sheet.appendChild(el('button', { class: 'ets-btn' + (phone() ? ' ol' : ''), type: 'button', text: L.upload, onclick: function () { upIn.click(); } }));
      sheet.appendChild(el('p', { class: 'ets-sub', text: L.privacy }));
      sheet.appendChild(el('button', { class: 'ets-link', type: 'button', text: L.type, onclick: close }));
      sheet.appendChild(camIn); sheet.appendChild(upIn);
      var b = sheet.querySelector('.ets-btn'); if (b) b.focus();
    }
    function fail(tip, img) {
      sheet.replaceChildren(head());
      if (img) sheet.appendChild(el('img', { class: 'ets-img', alt: '', src: img }));
      sheet.appendChild(el('p', { text: L.nothing })); if (tip) sheet.appendChild(el('p', { class: 'ets-sub', text: tip }));
      sheet.appendChild(el('button', { class: 'ets-btn', type: 'button', text: L.again, onclick: pick }));
      sheet.appendChild(el('button', { class: 'ets-link', type: 'button', text: L.type, onclick: close }));
    }
    async function go(file) {
      sheet.replaceChildren(head(), el('div', { class: 'ets-spin', role: 'status', 'aria-label': L.reading }), el('p', { class: 'ets-sub ets-c', text: L.reading }));
      var pic;
      try { pic = await shrink(file); } catch (e) { return fail('', ''); }
      var body = { mode: mode };
      if (mode === 'vin' || mode === 'door') { var bc = await barcodeVin(pic.full); if (bc && mode === 'vin') body.vin = bc; }
      if (!body.vin) body.image = pic.dataUrl;
      var d;
      try {
        var r = await fetch(o.endpoint, { method: 'POST', headers: await hdrs(o), body: JSON.stringify(body) });
        d = await r.json();
      } catch (e) { return fail('', pic.dataUrl); }
      if (!d || !d.ok || !d.reading || !d.reading.readable && d.reading.kind === 'none') return fail((d && (d.tip || (d.reading && d.reading.tip))) || '', pic.dataUrl);
      show(d, pic.dataUrl);
    }
    function row(k, v) { return v ? el('div', { class: 'ets-row' }, [el('span', { text: k }), el('b', { text: v })]) : null; }
    function psi(p) { return p ? ' · ' + p + ' PSI' : ''; }
    function show(d, img) {
      var rd = d.reading, v = d.vehicle;
      sheet.replaceChildren(head(), el('img', { class: 'ets-img', alt: '', src: img }));
      if (v && (v.make || v.model)) sheet.appendChild(row(L.vehicle, [v.year, v.make, v.model, v.trim].filter(Boolean).join(' ')));
      if (rd.vin) {
        sheet.appendChild(row('VIN', rd.vin.vin));
        if (!rd.vin.ok) sheet.appendChild(el('div', { class: 'ets-warn', text: L.check_vin }));
        else if (rd.vin.fixed) sheet.appendChild(el('p', { class: 'ets-sub', text: L.fixed }));
      }
      if (rd.door) {
        sheet.appendChild(row(L.front, rd.door.front.size + psi(rd.door.front.psi)));
        if (rd.door.staggered && rd.door.rear) sheet.appendChild(row(L.rear, rd.door.rear.size + psi(rd.door.rear.psi)));
        else if (rd.door.rear && rd.door.rear.psi && rd.door.rear.psi !== rd.door.front.psi) sheet.appendChild(row(L.rear, L.pressure + psi(rd.door.rear.psi)));
        if (rd.door.spare) sheet.appendChild(row(L.spare, rd.door.spare.size + psi(rd.door.spare.psi)));
        if (rd.door.staggered) sheet.appendChild(el('p', { class: 'ets-sub', text: L.staggered }));
      }
      if (rd.tire) {
        var t = rd.tire;
        sheet.appendChild(row(L.size, t.size));
        sheet.appendChild(row(L.tire, [t.brand, t.model].filter(Boolean).join(' ')));
        sheet.appendChild(row(L.loadspeed, [t.load_index, t.speed_rating].filter(Boolean).join(' ')));
        if (t.dot && t.dot.year) {
          sheet.appendChild(row(L.made, L.weeks + ' ' + t.dot.week + ', ' + t.dot.year + ' (' + t.dot.age_years + ' ' + L.years_old + ')'));
          if (t.dot.age_years >= 6) sheet.appendChild(el('div', { class: 'ets-warn', text: L.old_warn }));
        } else if (t.dot && t.dot.pre2000) sheet.appendChild(el('div', { class: 'ets-warn', text: L.old_warn }));
      }
      if (rd.notes) sheet.appendChild(el('p', { class: 'ets-sub', text: rd.notes }));
      var out = { kind: rd.kind, sizes: rd.sizes || [], sizeParts: d.sizes || [], door: rd.door || null, tire: rd.tire || null,
        vin: rd.vin && rd.vin.ok ? rd.vin.vin : '', vehicle: v || null, reading: rd };
      sheet.appendChild(el('button', { class: 'ets-btn', type: 'button', text: L.use, onclick: function () { close(); try { o.onUse && o.onUse(out); } catch (e) { console.error(e); } } }));
      sheet.appendChild(el('button', { class: 'ets-btn ol', type: 'button', text: L.again, onclick: pick }));
    }
    document.body.appendChild(bg);
    pick();
    return { close: close };
  }
  window.ETScan = { CSS: CSS, open: open, status: status, previewKey: previewKey, _shrinkMax: MAX };
})();
