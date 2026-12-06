/* IECE Letter Studio — core utilities, storage and small UI helpers */
window.LS = window.LS || {};
(function (LS) {
  'use strict';

  LS.$ = (sel, root) => (root || document).querySelector(sel);
  LS.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  LS.uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);
  LS.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  LS.clone = (o) => JSON.parse(JSON.stringify(o));
  LS.mm2pt = (mm) => (mm * 72) / 25.4;
  LS.pt2mm = (pt) => (pt * 25.4) / 72;
  LS.round = (n, d = 1) => Math.round(n * Math.pow(10, d)) / Math.pow(10, d);
  LS.debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  LS.sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  LS.dataUrlToBytes = (dataUrl) => {
    const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const bin = atob(b64);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  };
  LS.bytesToBase64 = (bytes) => {
    let s = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(s);
  };
  LS.readFile = (file, as) => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    if (as === 'dataurl') r.readAsDataURL(file); else if (as === 'text') r.readAsText(file); else r.readAsArrayBuffer(file);
  });

  const blobUrlCache = new Map();
  LS.blobUrl = (dataUrl) => {
    if (!dataUrl || !dataUrl.startsWith('data:')) return dataUrl;
    if (blobUrlCache.has(dataUrl)) return blobUrlCache.get(dataUrl);
    const mime = dataUrl.slice(5, dataUrl.indexOf(';'));
    const url = URL.createObjectURL(new Blob([LS.dataUrlToBytes(dataUrl)], { type: mime }));
    blobUrlCache.set(dataUrl, url);
    return url;
  };

  LS.download = (data, filename, mime) => {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  };

  const scriptCache = {};
  LS.loadScript = (src) => {
    if (!scriptCache[src]) {
      scriptCache[src] = new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = src;
        s.onload = () => res();
        s.onerror = () => { delete scriptCache[src]; rej(new Error('Could not load ' + src)); };
        document.head.appendChild(s);
      });
    }
    return scriptCache[src];
  };

  /* ---------- Dates ---------- */
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  LS.MONTHS = MONTHS;
  LS.todayISO = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  LS.parseISO = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
  };
  LS.fmtDate = (iso, fmt) => {
    const p = LS.parseISO(iso);
    if (!p) return iso || '';
    const dd = String(p.d).padStart(2, '0'), mm = String(p.m).padStart(2, '0');
    switch (fmt || 'DD-MM-YYYY') {
      case 'DD/MM/YYYY': return `${dd}/${mm}/${p.y}`;
      case 'DD.MM.YYYY': return `${dd}.${mm}.${p.y}`;
      case 'D MMMM YYYY': return `${p.d} ${MONTHS[p.m - 1]} ${p.y}`;
      case 'Do MMMM YYYY': {
        const s = (p.d % 10 === 1 && p.d !== 11) ? 'st' : (p.d % 10 === 2 && p.d !== 12) ? 'nd' : (p.d % 10 === 3 && p.d !== 13) ? 'rd' : 'th';
        return `${p.d}${s} ${MONTHS[p.m - 1]} ${p.y}`;
      }
      case 'MMMM D, YYYY': return `${MONTHS[p.m - 1]} ${p.d}, ${p.y}`;
      default: return `${dd}-${mm}-${p.y}`;
    }
  };
  /** Try to read a date typed by a person or found in a spreadsheet → ISO (YYYY-MM-DD) or '' */
  LS.toISODate = (v) => {
    if (v == null) return '';
    if (v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
    const s = String(v).trim();
    if (!s) return '';
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(s); // Indian order: day first
    if (m) { let y = +m[3]; if (y < 100) y += 2000; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
    m = /^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+),?\s+(\d{4})$/.exec(s);
    if (m) { const mi = MONTHS.findIndex((x) => x.toLowerCase().startsWith(m[2].toLowerCase().slice(0, 3))); if (mi >= 0) return `${m[3]}-${String(mi + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
    m = /^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
    if (m) { const mi = MONTHS.findIndex((x) => x.toLowerCase().startsWith(m[1].toLowerCase().slice(0, 3))); if (mi >= 0) return `${m[3]}-${String(mi + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`; }
    return '';
  };

  /* ---------- localStorage (small settings) ---------- */
  LS.store = {
    get(k, d) {
      try { const v = localStorage.getItem('ieceLS.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; }
    },
    set(k, v) {
      try { localStorage.setItem('ieceLS.' + k, JSON.stringify(v)); return true; } catch (e) { console.warn('Storage failed', e); return false; }
    },
    del(k) { try { localStorage.removeItem('ieceLS.' + k); } catch (e) { /* ignore */ } },
  };

  /* ---------- IndexedDB (letterheads, register) with memory fallback ---------- */
  const DB_NAME = 'iece-letter-studio';
  const STORES = ['templates', 'register'];
  const mem = { templates: new Map(), register: new Map() };
  let dbPromise = null;
  LS.db = {
    ok: true,
    open() {
      if (dbPromise) return dbPromise;
      dbPromise = new Promise((resolve) => {
        let done = false;
        const res = (db) => { if (!done) { done = true; resolve(db); } else if (db) db.close(); };
        const fail = () => { if (!done) LS.db.ok = false; res(null); };
        // some browsers never answer (locked-down or private modes) — don't let the app hang
        setTimeout(fail, 5000);
        try {
          const req = indexedDB.open(DB_NAME, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            STORES.forEach((s) => { if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' }); });
          };
          req.onsuccess = () => res(req.result);
          req.onerror = fail;
          req.onblocked = fail;
        } catch (e) { fail(); }
      });
      return dbPromise;
    },
    async tx(store, mode, fn) {
      const db = await this.open();
      if (!db) return fn(null);
      return new Promise((res, rej) => {
        const t = db.transaction(store, mode);
        const os = t.objectStore(store);
        let out;
        Promise.resolve(fn(os)).then((v) => { out = v; });
        t.oncomplete = () => res(out);
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error);
      });
    },
    async put(store, val) {
      const db = await this.open();
      if (!db) { mem[store].set(val.id, val); return; }
      return this.tx(store, 'readwrite', (os) => { os.put(val); });
    },
    async del(store, id) {
      const db = await this.open();
      if (!db) { mem[store].delete(id); return; }
      return this.tx(store, 'readwrite', (os) => { os.delete(id); });
    },
    async clear(store) {
      const db = await this.open();
      if (!db) { mem[store].clear(); return; }
      return this.tx(store, 'readwrite', (os) => { os.clear(); });
    },
    async all(store) {
      const db = await this.open();
      if (!db) return Array.from(mem[store].values());
      return new Promise((res, rej) => {
        const t = db.transaction(store, 'readonly');
        const req = t.objectStore(store).getAll();
        req.onsuccess = () => res(req.result || []);
        req.onerror = () => rej(req.error);
      });
    },
  };

  /* ---------- Toasts ---------- */
  LS.toast = (msg, opts = {}) => {
    let host = LS.$('#toasts');
    if (!host) { host = document.createElement('div'); host.id = 'toasts'; document.body.appendChild(host); }
    const el = document.createElement('div');
    el.className = 'toast ' + (opts.type || 'info');
    el.innerHTML = `<span class="toast-msg"></span>`;
    el.querySelector('.toast-msg').textContent = msg;
    if (opts.action) {
      const b = document.createElement('button');
      b.className = 'toast-btn';
      b.textContent = opts.action.label;
      b.onclick = () => { opts.action.fn(); el.remove(); };
      el.appendChild(b);
    }
    const x = document.createElement('button');
    x.className = 'toast-x'; x.setAttribute('aria-label', 'Dismiss'); x.innerHTML = '&times;';
    x.onclick = () => el.remove();
    el.appendChild(x);
    host.appendChild(el);
    setTimeout(() => el.classList.add('out'), opts.timeout || 5000);
    setTimeout(() => el.remove(), (opts.timeout || 5000) + 400);
    return el;
  };

  /* ---------- Modals ---------- */
  LS.modal = ({ title, body, actions = [], wide = false, onClose, cls = '' }) => {
    const back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML = `<div class="modal ${wide ? 'wide' : ''} ${cls}" role="dialog" aria-modal="true">
      <div class="modal-head"><h2></h2><button class="icon-btn modal-x" aria-label="Close">&times;</button></div>
      <div class="modal-body"></div><div class="modal-foot"></div></div>`;
    back.querySelector('h2').textContent = title;
    const bodyEl = back.querySelector('.modal-body');
    if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.appendChild(body);
    const foot = back.querySelector('.modal-foot');
    const close = (v) => { back.remove(); document.removeEventListener('keydown', onKey); if (onClose) onClose(v); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    back.querySelector('.modal-x').onclick = () => close();
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
    actions.forEach((a) => {
      const b = document.createElement('button');
      b.className = 'btn ' + (a.primary ? 'primary' : a.danger ? 'danger' : 'ghost');
      b.textContent = a.label;
      b.onclick = async () => { const r = a.fn ? await a.fn(bodyEl) : undefined; if (r !== false) close(a.value); };
      foot.appendChild(b);
    });
    if (!actions.length) foot.remove();
    document.body.appendChild(back);
    setTimeout(() => { const f = bodyEl.querySelector('input,select,textarea'); if (f) f.focus(); }, 30);
    return { el: back, body: bodyEl, close };
  };
  LS.confirm = (title, message, { ok = 'OK', cancel = 'Cancel', danger = false } = {}) => new Promise((res) => {
    let answered = false;
    LS.modal({
      title, body: `<p>${message}</p>`,
      actions: [
        { label: cancel, fn: () => { answered = true; res(false); } },
        { label: ok, primary: !danger, danger, fn: () => { answered = true; res(true); } },
      ],
      onClose: () => { if (!answered) res(false); },
    });
  });
  LS.prompt = (title, label, value = '', { ok = 'Save', placeholder = '' } = {}) => new Promise((res) => {
    let answered = false;
    const m = LS.modal({
      title,
      body: `<label class="fld"><span>${LS.esc(label)}</span><input type="text" value="${LS.esc(value)}" placeholder="${LS.esc(placeholder)}"></label>`,
      actions: [
        { label: 'Cancel', fn: () => { answered = true; res(null); } },
        { label: ok, primary: true, fn: (b) => { answered = true; res(b.querySelector('input').value.trim()); } },
      ],
      onClose: () => { if (!answered) res(null); },
    });
    m.body.querySelector('input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { answered = true; res(e.target.value.trim()); m.close(); } });
  });

  LS.slug = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  LS.titleCase = (s) => String(s || '').toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
})(window.LS);
