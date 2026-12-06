/* IECE Letter Studio — application (wizard UI) */
(function (LS) {
  'use strict';
  const $ = LS.$, $$ = LS.$$, esc = LS.esc;

  const settings = Object.assign(LS.clone(LS.DEFAULT_SETTINGS), LS.store.get('settings', {}));
  LS.settings = settings;

  const S = {
    step: 1, maxStep: 1,
    templateId: 'iece', overlays: { stamp: true, signature: true },
    typeId: null, values: {}, extraDefs: {},
    style: LS.clone(LS.DEFAULT_STYLE),
    mode: 'single', batch: null,
    filename: '', filenameAuto: true,
    formats: LS.clone(settings.formats), saveRegister: true,
    importNotes: null, tab: 'details', dirtyText: false,
  };
  LS.state = S;

  const editor = $('#editor');
  const pane = $('#previewPane');
  const pagesEl = $('#pages');
  const templates = new Map();
  let registerCache = [];
  let lastC = null;
  let savedRange = null;
  let importAsDoc = false;
  let draftWarned = false;
  const hist = { undo: [], redo: [] };

  /* ================= templates ================= */
  function buildBuiltin() {
    const ov = LS.store.get('tplOverrides', {}).iece || {};
    const t = Object.assign({}, LS.BUILTIN_TEMPLATE);
    t.margins = Object.assign({}, LS.BUILTIN_TEMPLATE.margins, ov.margins || {});
    templates.set('iece', t);
  }
  const currentTemplate = () => templates.get(S.templateId) || templates.get('iece');
  const customTemplates = () => Array.from(templates.values()).filter((t) => !t.builtin);
  // is the signature or stamp switched on (and actually available on this computer)?
  const anyOverlay = () => LS.BUILTIN_TEMPLATE.overlays.some((o) => S.overlays && S.overlays[o.id]);
  // lower-case the first letter for use mid-sentence, but keep acronyms like "MD"
  const lcFirst = (s) => String(s).replace(/^([A-Z])(?![A-Z])/, (c) => c.toLowerCase());
  function letterheadLabel() {
    const t = currentTemplate();
    if (t.builtin) {
      const on = (t.overlays || []).filter((o) => S.overlays[o.id]).map((o) => o.label);
      return on.length ? `${t.name} — with ${on.map(lcFirst).join(' & ')}` : `${t.name} — no signature & stamp`;
    }
    return t.name + (t.hasSignature ? ' (signature in design)' : '');
  }

  /* ================= letter types & fields ================= */
  const importType = { id: 'import', name: 'Imported Word letter', short: 'Letter', fields: [], defs: {} };
  const importDocType = { id: 'import-doc', kind: 'doc', name: 'Imported Word document', short: 'Document', fields: [], defs: {}, style: LS.DOC_STYLE };
  const myTypes = () => LS.store.get('myTypes', []);
  const getType = (id) => (id === 'import' ? importType : id === 'import-doc' ? importDocType : LS.LETTER_TYPES.concat(LS.DOC_TYPES, myTypes()).find((t) => t.id === id) || null);
  // a document = multi-page material (activity lists, trainer copies…) instead of a letter
  const isDoc = () => (getType(S.typeId) || {}).kind === 'doc';
  const word = () => (isDoc() ? 'document' : 'letter');
  const chipKeys = () => Array.from(new Set($$('.chip', editor).map((c) => c.dataset.f)));

  function defsMap() {
    const t = getType(S.typeId) || { fields: [] };
    const map = {};
    const base = (k) => Object.assign({ key: k }, LS.FIELD_LIB[k] || { label: LS.prettyKey(k), type: 'text', required: true });
    (t.fields || []).forEach((k) => { map[k] = Object.assign(base(k), (t.defs || {})[k] || {}); });
    Object.entries(S.extraDefs || {}).forEach(([k, d]) => { map[k] = Object.assign(base(k), map[k] || {}, d); });
    chipKeys().forEach((k) => { if (!map[k]) map[k] = base(k); });
    return map;
  }
  function orderedDefs() {
    const map = defsMap();
    const t = getType(S.typeId) || { fields: [] };
    const order = [...(t.fields || []), ...Object.keys(S.extraDefs || {}), ...chipKeys()];
    const seen = new Set();
    return order.filter((k) => map[k] && !seen.has(k) && seen.add(k)).map((k) => map[k]);
  }

  /* ================= URN / reference numbers ================= */
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function academicYear(iso) {
    const p = LS.parseISO(iso) || LS.parseISO(LS.todayISO());
    const y = p.m >= (+settings.ayStartMonth || 6) ? p.y : p.y - 1;
    return `${y}-${y + 1}`;
  }
  function urnParts(iso) {
    const p = LS.parseISO(iso) || LS.parseISO(LS.todayISO());
    const base = String(settings.urnPattern || '')
      .replace(/\{AY\}/g, academicYear(iso)).replace(/\{YYYY\}/g, p.y).replace(/\{YY\}/g, String(p.y).slice(2)).replace(/\{MM\}/g, String(p.m).padStart(2, '0'));
    const m = /\{SEQ(\d?)\}/.exec(base);
    if (!m) return { pre: base, post: '', pad: 0, none: true };
    return { pre: base.slice(0, m.index), post: base.slice(m.index + m[0].length), pad: +(m[1] || 1) };
  }
  function nextSeq(iso, extraUsed = []) {
    const u = urnParts(iso);
    if (u.none) return 0;
    const re = new RegExp('^' + escRe(u.pre) + '(\\d+)' + escRe(u.post) + '$');
    let max = 0;
    registerCache.map((e) => e.urn).concat(extraUsed).forEach((x) => { const m = re.exec(x || ''); if (m) max = Math.max(max, +m[1]); });
    return max + 1;
  }
  function urnFor(iso, seq) { const u = urnParts(iso); return u.none ? u.pre : u.pre + String(seq).padStart(u.pad, '0') + u.post; }
  const suggestUrn = () => { const d = S.values.date || LS.todayISO(); return urnFor(d, nextSeq(d)); };

  /* ================= editor helpers ================= */
  function currentValues() {
    if (S.mode === 'batch' && S.batch && S.batch.rows.length) return batchRowValues(Math.min(S.batch.pick, S.batch.rows.length - 1));
    return S.values;
  }
  function refreshChips() {
    const defs = defsMap();
    const vals = currentValues();
    $$('.chip', editor).forEach((ch) => {
      const d = defs[ch.dataset.f] || { label: LS.prettyKey(ch.dataset.f) };
      const v = LS.formatFieldValue(d, vals[ch.dataset.f], settings);
      ch.textContent = v || d.label;
      ch.classList.toggle('empty', !v);
      ch.title = `${d.label} — click to edit`;
      ch.setAttribute('contenteditable', 'false');
    });
  }
  function setEditorHtml(html) {
    editor.innerHTML = html || '<p><br></p>';
    refreshChips();
  }
  function editorChanged() {
    S.dirtyText = true;
    if (!editor.firstChild) editor.innerHTML = '<p><br></p>';
    refreshChips();
    refresh();
    saveDraftSoon();
  }

  /* ================= compute: resolve fields + layout ================= */
  function compute(opts = {}) {
    const tpl = currentTemplate();
    const raw = LS.fromDom(editor);
    const defs = defsMap();
    const values = opts.values || currentValues();
    const r = LS.resolveBlocks(raw, { values, defs, settings, preview: !opts.export, highlight: !opts.export && $('#pvHl').checked });
    const lay = LS.layoutDocument({ blocks: r.blocks, style: S.style, template: tpl, overlaysOn: S.overlays });
    return { tpl, raw, blocks: r.blocks, missing: r.missing, used: r.used, lay, defs, values };
  }

  function applyZoom() {
    const z = $('#pvZoom').value;
    if (z === 'fit') { pagesEl.style.setProperty('--page-w', '100%'); pagesEl.style.setProperty('--page-max', '820px'); }
    else { pagesEl.style.setProperty('--page-w', (LS.A4.w * 96 / 72) * +z + 'px'); pagesEl.style.setProperty('--page-max', 'none'); }
  }

  function doRefresh() {
    editor.classList.toggle('lines', (+S.style.paraSpacing || 0) < 3);
    editor.classList.toggle('serif', S.style.family === 'serif');
    if (S.step < 3 || !S.typeId) return;
    let c;
    try { c = compute(); } catch (e) { console.error(e); LS.toast('Preview error: ' + e.message, { type: 'error' }); return; }
    lastC = c;
    LS.renderPreview(pagesEl, c.lay, c.tpl, { guides: $('#pvGuides').checked, highlight: $('#pvHl').checked });
    const checks = buildChecks(c);
    renderStatus(c, checks);
    if (S.step === 4) { renderChecks(checks); syncControls(c); }
    if (S.step === 5) renderSummary(c, checks);
  }
  const refresh = LS.debounce(doRefresh, 110);

  function renderStatus(c, checks) {
    const n = c.lay.pages.length;
    const errs = checks.filter((x) => x.lvl === 'error').length;
    const warns = checks.filter((x) => x.lvl === 'warn').length;
    const sig = c.lay.activeOverlays.length;
    let h = `<span>${n} page${n > 1 ? 's' : ''}</span>`;
    if (sig) h += `<span class="sig-badge on">✍ ${c.lay.activeOverlays.map((o) => o.label).join(' + ')}</span>`;
    else if (!isDoc()) h += '<span class="sig-badge off">No signature / stamp</span>';
    if (errs) h += `<button class="tag red" data-go-checks style="border:0;cursor:pointer">${errs} problem${errs > 1 ? 's' : ''}</button>`;
    else if (warns) h += `<button class="tag" data-go-checks style="border:0;cursor:pointer;background:var(--warn-soft);color:var(--warn)">${warns} to review</button>`;
    else h += '<span class="tag green">✓ Ready</span>';
    if (S.mode === 'batch' && S.batch) h += `<span class="tag gray">Showing letter ${S.batch.pick + 1} of ${S.batch.rows.length}</span>`;
    $('#pvStatus').innerHTML = h;
  }

  /* ================= checks (quality validation) ================= */
  function overlapHits(lay, tpl) {
    const hits = [];
    lay.pages.forEach((p, pi) => {
      // only the artwork actually printed on this page counts
      const zones = (tpl.zones || []).filter((z) => !((z.layer === 'header' && !p.deco.header) || (z.layer === 'footer' && !p.deco.footer)));
      if (pi === lay.pages.length - 1) lay.activeOverlays.forEach((o) => zones.push({ label: o.label, x: o.x, y: o.y, w: o.w, h: o.h }));
      if (p.number) {
        const nb = p.number, x1 = nb.align === 'right' ? nb.x - nb.w : nb.x - nb.w / 2;
        zones.push({ label: 'page number', x: x1, y: nb.y - nb.size, w: nb.w, h: nb.size * 1.2 });
      }
      p.items.forEach((it) => {
        if (it.t === 'img') {
          if (it.y + it.h > lay.pageH || it.x + it.w > lay.pageW + 0.5) hits.push({ label: 'edge of the page', page: pi + 1 });
          zones.forEach((z) => { if (it.x < z.x + z.w && it.x + it.w > z.x && it.y < z.y + z.h && it.y + it.h > z.y) hits.push({ label: lcFirst(z.label), page: pi + 1 }); });
          return;
        }
        if (it.t !== 'line') return;
        const b = LS.lineBox(it);
        if (!b) return;
        if (b.x1 < 0 || b.x2 > lay.pageW + 0.5 || b.y1 < 0 || b.y2 > lay.pageH) hits.push({ label: 'edge of the page', page: pi + 1 });
        zones.forEach((z) => { if (b.x1 < z.x + z.w && b.x2 > z.x && b.y1 < z.y + z.h && b.y2 > z.y) hits.push({ label: lcFirst(z.label), page: pi + 1 }); });
      });
    });
    return hits;
  }

  function buildChecks(c) {
    const L = [];
    const lay = c.lay;
    const text = LS.plainText(c.blocks).replace(/\[[^\]]*\]/g, '').trim();
    const doc = isDoc();
    if (!text) L.push({ lvl: 'error', text: `The ${word()} is empty.`, fix: { label: 'Write it', fn: () => { goStep(3); setTab('text'); } } });
    const defsWithChips = Object.keys(c.defs).filter((k) => c.used.has(k));
    if (c.missing.size) {
      const labels = Array.from(c.missing).map((k) => (c.defs[k] || {}).label || k);
      L.push({ lvl: 'error', text: `Missing details: ${labels.join(', ')}.`, fix: { label: 'Fill in', fn: () => { goStep(3); setTab('details'); focusField(Array.from(c.missing)[0]); } } });
    } else if (defsWithChips.length) L.push({ lvl: 'ok', text: S.mode === 'batch' && S.batch ? `All details are filled in for letter ${S.batch.pick + 1} (shown).` : 'All details are filled in.' });
    if (LS.PLACEHOLDER_TEXTS.some((p) => text.includes(p))) L.push({ lvl: 'warn', text: 'The sample line “Type your letter here…” is still in the letter.', fix: { label: 'Edit wording', fn: () => { goStep(3); setTab('text'); } } });

    const n = lay.pages.length;
    if (doc) {
      L.push({ lvl: 'info', text: `${n} page${n > 1 ? 's' : ''}. ${pageDesignText(lay.page)}`, fix: S.step !== 4 ? { label: 'Change', fn: () => goStep(4) } : null });
      if (c.blocks.some((b) => b.type === 'toc') && !(lay.toc || []).length) L.push({ lvl: 'warn', text: 'The contents page is empty: no line is set as “Heading” or “Sub-heading”.', fix: { label: 'Edit wording', fn: () => { goStep(3); setTab('text'); } } });
      const lone = lay.pages.filter((p, pi) => pi > 0 && p.items.filter((i) => i.t === 'line').length <= 2 && !p.items.some((i) => i.t === 'img' || i.t === 'rule') && !p.forced);
      if (lone.length) L.push({ lvl: 'warn', text: `Page ${lone[0].index + 1} has only ${lone[0].items.filter((i) => i.t === 'line').length} line${lone[0].items.filter((i) => i.t === 'line').length === 1 ? '' : 's'}.` });
    } else if (n === 1) L.push({ lvl: 'ok', text: lay.adjustments.length ? `Fits on one page (tightened ${lay.adjustments.join(', ')}).` : 'Fits on one page.' });
    else {
      const lastLines = lay.pages[n - 1].items.filter((i) => i.t === 'line').length;
      let t = `The letter runs to ${n} pages.`;
      if (lay.fitFailed) t += ` It does not fit on one page without making the text smaller than ${S.style.minSize} pt.`;
      if (lastLines <= 3) t += ` Only ${lastLines} line${lastLines === 1 ? '' : 's'} on the last page.`;
      let fix = null;
      if (!S.style.fitOnePage) fix = { label: 'Fit on one page', fn: () => setStyle({ fitOnePage: true }) };
      else if (lay.fitFailed && n === 2 && S.style.minSize > 9.5) fix = { label: 'Allow smaller text', fn: () => setStyle({ minSize: Math.max(9, S.style.minSize - 1) }) };
      L.push({ lvl: lastLines <= 3 ? 'warn' : 'info', text: t, fix });
    }
    const hits = overlapHits(lay, c.tpl);
    if (hits.length) L.push({ lvl: 'error', text: `Text runs into the ${hits[0].label} on page ${hits[0].page}. Increase the margins in “Position on the page”.`, fix: { label: 'Show guides', fn: () => { $('#pvGuides').checked = true; doRefresh(); } } });
    else L.push({ lvl: 'ok', text: lay.activeOverlays.length ? 'No text over the logo, footer, signature or stamp.' : doc && !lay.pages.some((p) => p.deco.header || p.deco.footer) ? 'Nothing runs off the page.' : 'No text over the logo or footer.' });
    if (lay.replaced.size) {
      L.push({ lvl: 'warn', text: `Some characters cannot be printed with the PDF font and were replaced: ${Array.from(lay.replaced).map(([a, b]) => `“${a}” → “${b}”`).join(', ')}. The Word file keeps the originals.` });
    }
    // reference number: from the URN box when the letter uses it, otherwise read from the typed text
    const urnFromField = c.used.has('urn');
    const urn = urnFromField ? c.values.urn : LS.detectInfo(text).urn;
    if (urn) {
      const dup = registerCache.find((e) => e.urn === urn);
      if (dup) L.push({ lvl: 'warn', text: `Reference ${urn} was already used on ${new Date(dup.issuedAt).toLocaleDateString('en-IN')} (${dup.typeName}${dup.recipient ? ', ' + dup.recipient : ''}).${urnFromField ? '' : ` The next free number is ${suggestUrn()}.`}`, fix: S.mode === 'single' && urnFromField ? { label: 'Use next number', fn: () => { S.values.urn = suggestUrn(); valuesChanged('urn'); renderForm(); } } : null });
    }
    const nm = c.used.has('name') ? c.values.name : '';
    if (nm && typeof nm === 'string' && nm !== LS.titleCase(nm) && /(^|\s)[a-z]/.test(nm) && S.mode === 'single') {
      L.push({ lvl: 'info', text: `The name “${nm}” has a word starting with a small letter. Should it be “${LS.titleCase(nm)}”?`, fix: { label: 'Capitalise', fn: () => { S.values.name = LS.titleCase(nm); valuesChanged('name'); renderForm(); } } });
    }
    if (S.mode === 'batch' && S.batch && S.batch.rows.length) L.push(...batchChecks());
    if (lay.eff.size < 10) L.push({ lvl: 'warn', text: `Text size is ${lay.eff.size} pt, which may be hard to read when printed.` });
    if (!doc || lay.activeOverlays.length) L.push({ lvl: 'info', text: lay.activeOverlays.length ? `Printed on the last page: ${lay.activeOverlays.map((o) => lcFirst(o.label)).join(' and ')}.` : (c.tpl.hasSignature ? 'Signature is part of this letterhead design.' : 'No signature or stamp will be printed.') });
    return L;
  }

  // "Header on page 1 only · no footer · watermark on every page · page numbers bottom centre"
  const WHERE = { all: 'on every page', first: 'on page 1 only', last: 'on the last page only', firstlast: 'on the first and last pages', rest: 'on every page except page 1', none: '' };
  function pageDesignText(pgIn) {
    const pg = Object.assign({}, LS.DEFAULT_PAGE, pgIn || {});
    const part = (name, v) => (v === 'none' ? `no ${name}` : `${name} ${WHERE[v]}`);
    const bits = [part('header', pg.header), part('footer', pg.footer), part(pg.wmLook === 'clear' ? 'IECE watermark' : 'light watermark', pg.wm)];
    if (pg.logo && pg.header !== 'all' && pg.header !== 'first') bits.push('small logo on page 1');
    bits.push(pg.numbers === 'none' ? 'no page numbers' : `page numbers ${pg.numbers === 'br' ? 'bottom right' : 'bottom centre'}${pg.numSkipFirst ? ' (not on page 1)' : ''}`);
    const s = bits.join(' · ');
    return s.charAt(0).toUpperCase() + s.slice(1) + '.';
  }

  // checks across every row of the Excel sheet (the preview only shows one letter at a time)
  function batchChecks() {
    const B = S.batch, L = [];
    const showRow = (i) => { B.pick = i; goStep(3); setTab('details'); doRefresh(); };
    const bad = B.rows.map((r, i) => ({ i, miss: rowMissing(i) })).filter((x) => x.miss.length);
    if (bad.length) {
      const list = bad.slice(0, 3).map((x) => `row ${x.i + 1}: ${x.miss.join(', ')}`).join('; ');
      L.push({ lvl: 'warn', text: `${bad.length} of ${B.rows.length} letters have empty details (${list}${bad.length > 3 ? '; …' : ''}).`, fix: { label: `Show row ${bad[0].i + 1}`, fn: () => showRow(bad[0].i) } });
    }
    const col = B.map.name && B.map.name.col;
    if (col && chipKeys().includes('name')) {
      const low = B.rows.filter((r) => { const v = String(r[col] || '').trim(); return v && v !== LS.titleCase(v) && /(^|\s)[a-z]/.test(v); });
      if (low.length) {
        L.push({ lvl: 'info', text: `${low.length} name${low.length > 1 ? 's start' : ' starts'} with a small letter (e.g. “${String(low[0][col]).trim()}”). Should they be capitalised?`, fix: { label: 'Capitalise all', fn: () => { B.rows.forEach((r) => { if (r[col]) r[col] = LS.titleCase(String(r[col]).trim()); }); renderForm(); doRefresh(); LS.toast('Names capitalised for these letters (your Excel file is not changed).', { type: 'ok' }); } } });
      }
    }
    return L;
  }

  function renderChecks(checks) {
    const ul = $('#checkList');
    const ICON = { ok: '✓', info: 'i', warn: '!', error: '✕' };
    const order = { error: 0, warn: 1, info: 3, ok: 2 };
    const sorted = checks.slice().sort((a, b) => order[a.lvl] - order[b.lvl]);
    ul.innerHTML = '';
    sorted.forEach((c) => {
      const li = document.createElement('li');
      li.className = c.lvl;
      li.innerHTML = `<span class="ci">${ICON[c.lvl]}</span><span class="ct"></span>`;
      li.querySelector('.ct').textContent = c.text + ' ';
      if (c.fix) {
        const b = document.createElement('button');
        b.className = 'btn link'; b.textContent = c.fix.label;
        b.onclick = c.fix.fn;
        li.querySelector('.ct').appendChild(b);
      }
      ul.appendChild(li);
    });
    const p = $('.checks-panel');
    p.classList.toggle('has-error', checks.some((c) => c.lvl === 'error'));
    p.classList.toggle('has-warn', !checks.some((c) => c.lvl === 'error') && checks.some((c) => c.lvl === 'warn'));
  }

  /* ================= navigation ================= */
  const HINTS = {
    1: 'Choose a letterhead, then press Next.',
    2: 'Pick the kind of letter or document you are writing.',
    3: 'Fill in the details — the page on the right updates as you type.',
    4: 'Check the page. Adjust spacing or position only if needed.',
    5: 'Choose PDF and/or Word, then download.',
  };
  function goStep(n) {
    if (n >= 3 && !S.typeId) { LS.toast('First choose what you are writing.'); n = 2; }
    S.step = n;
    S.maxStep = Math.max(S.maxStep, n);
    $$('.step').forEach((s) => s.classList.toggle('on', +s.dataset.step === n));
    updateStepper();
    if (n >= 3) { $(`.preview-slot[data-slot="${n}"]`).appendChild(pane); pane.hidden = false; }
    else pane.hidden = true;
    if (n === 1) renderStep1();
    if (n === 2) renderStep2();
    if (n === 3) { setTab(S.tab || 'details'); }
    if (n === 4) buildControls();
    if (n === 5) { renderExport(); $('#doneState').hidden = true; $('#exportPanel').hidden = false; }
    $('#stepHint').textContent = isDoc() && n === 3 ? 'Type or paste your material — use the style box for titles and headings. The pages on the right update as you type.' : HINTS[n];
    $('#btnBack').style.visibility = n === 1 ? 'hidden' : 'visible';
    $('#btnNext').hidden = n === 5;
    $('#btnNext').textContent = n === 4 ? 'Next: Download →' : 'Next →';
    $('.step.on').scrollTop = 0;
    if (n >= 3) doRefresh();
    saveDraftSoon();
  }
  function updateStepper() {
    $$('#stepper button').forEach((b) => {
      const k = +b.dataset.go;
      b.classList.toggle('cur', k === S.step);
      b.classList.toggle('done', k < S.step || (k <= S.maxStep && k !== S.step));
      b.disabled = k > 2 && !S.typeId;
      b.querySelector('b').textContent = (k < S.step || (k <= S.maxStep && k !== S.step)) ? '✓' : k;
    });
    $$('#stepper i').forEach((i, idx) => i.classList.toggle('done', idx + 1 < S.step));
  }

  /* ================= step 1: letterhead ================= */
  function thumbHtml(t, overlaysOn) {
    let h = `<img class="bg" src="${LS.blobUrl(t.thumb || t.bg)}" alt="">`;
    (t.overlays || []).forEach((o) => {
      if (!overlaysOn || !overlaysOn[o.id]) return;
      h += `<img src="${LS.blobUrl(o.src)}" alt="" style="left:${(o.x / t.pageW) * 100}%;top:${(o.y / t.pageH) * 100}%;width:${(o.w / t.pageW) * 100}%">`;
    });
    h += '<div class="lines"><span style="width:55%;align-self:center"></span><span style="width:30%;align-self:flex-end"></span><span style="width:40%"></span><span></span><span></span><span style="width:80%"></span><span></span><span style="width:60%"></span></div>';
    return h;
  }
  function renderStep1() {
    const t = templates.get('iece');
    const on = anyOverlay();
    $('#lhCards').innerHTML = LS.BUILTIN_VARIANTS.map((v) => {
      const sel = S.templateId === 'iece' && ((v.key === 'iece-signed') === on);
      return `<button class="card${sel ? ' sel' : ''}" data-variant="${v.key}">
        <div class="thumb">${thumbHtml(t, v.overlays)}</div>
        <div class="meta"><strong>${esc(v.name)}</strong><small>${esc(v.sub)}</small></div></button>`;
    }).join('');
    const custom = customTemplates();
    $('#lhCustom').innerHTML = custom.map((ct) => `<div class="card${S.templateId === ct.id ? ' sel' : ''}" data-tpl="${ct.id}" role="button" tabindex="0">
        <div class="thumb">${thumbHtml(ct, null)}</div>
        <div class="meta"><strong>${esc(ct.name)}</strong><small>${ct.kind === 'pdf' ? 'PDF' : 'Image'} · uploaded ${new Date(ct.createdAt).toLocaleDateString('en-IN')}</small></div>
        <div class="card-actions"><button class="btn ghost sm" data-calib="${ct.id}">Adjust text area</button></div></div>`).join('') +
      `<button class="card add" id="addTpl">${LS.icon('upload', 30)}<div class="meta"><strong>Upload a letterhead</strong><small>PDF, PNG or JPG — A4</small></div></button>`;
    renderSigPanel();
  }
  function renderSigPanel() {
    const t = currentTemplate();
    const p = $('#sigPanel');
    if (!t.builtin) {
      p.innerHTML = `<span class="lbl">${esc(t.name)}</span><span class="muted">${t.hasSignature ? 'This design already includes a signature/stamp.' : 'No signature or stamp is printed with this design.'}</span><button class="btn ghost sm" data-calib="${t.id}">Adjust text area</button>`;
      return;
    }
    if (!t.overlays.length) {
      p.innerHTML = `<span class="lbl">Signature &amp; stamp:</span><span class="muted">not on this computer (the private file js/signature-stamp.js is missing). Sign and stamp by hand after printing.</span><button class="btn ghost sm" data-calib="iece" style="margin-left:auto">Adjust text area</button>`;
      return;
    }
    p.innerHTML = `<span class="lbl">Printed on the last page:</span>` + t.overlays.map((o) => `<label class="switch"><input type="checkbox" data-ov="${o.id}" ${S.overlays[o.id] ? 'checked' : ''}><img src="${LS.blobUrl(o.src)}" alt=""> ${esc(o.label)}</label>`).join('') +
      `<button class="btn ghost sm" data-calib="iece" style="margin-left:auto">Adjust text area</button>`;
  }

  /* ================= step 2: letter type ================= */
  function renderStep2() {
    const cards = LS.LETTER_TYPES.map((t) => typeCard(t)).join('') +
      `<button class="card type-card word${S.typeId === 'import' ? ' sel' : ''}" data-import="1"><span class="ic">${LS.icon('word')}</span><span class="meta"><strong>Import a Word file</strong><small>Already typed the letter in Word? Upload the .docx — it is placed on the letterhead for you.</small><span class="tag">.docx</span></span></button>`;
    $('#typeCards').innerHTML = cards;
    $('#docCards').innerHTML = LS.DOC_TYPES.map((t) => typeCard(t)).join('') +
      `<button class="card type-card word${S.typeId === 'import-doc' ? ' sel' : ''}" data-import="doc"><span class="ic">${LS.icon('word')}</span><span class="meta"><strong>Import a Word document</strong><small>Multi-page material typed in Word: headings, text sizes, pictures and tables are kept.</small><span class="tag">.docx</span></span></button>`;
    const mine = myTypes();
    $('#myTypesHead').hidden = false;
    $('#myTypes').innerHTML = mine.length ? mine.map((t) => typeCard(t, true)).join('') : '<p class="muted small" style="margin:0">None yet.</p>';
  }
  function typeCard(t, mine) {
    const tagCls = t.badge === 'Your sample' || t.badge === 'Like your manual' ? 'red' : t.badge === 'Starter wording' ? 'gray' : '';
    return `<div class="card type-card${S.typeId === t.id ? ' sel' : ''}" data-type="${esc(t.id)}" role="button" tabindex="0">
      <span class="ic">${LS.icon(t.icon || 'star')}</span>
      <span class="meta"><strong>${esc(t.name)}</strong><small>${esc(t.desc || '')}</small>${t.badge ? `<span class="tag ${tagCls}">${esc(t.badge)}</span>` : ''}</span>
      ${mine ? `<span class="more"><button class="btn link" data-rename="${esc(t.id)}">Rename</button><button class="btn link" data-deltype="${esc(t.id)}">Delete</button></span>` : ''}</div>`;
  }
  async function chooseType(id) {
    const t = getType(id);
    if (!t) return;
    if (S.typeId && S.dirtyText && S.typeId !== id) {
      const ok = await LS.confirm(`Replace the current ${word()}?`, `You have edited the wording of the current ${word()}. Choosing another type replaces that text. Details you filled in are kept where they match.`, { ok: 'Replace' });
      if (!ok) return;
    }
    applyType(t);
    goStep(3);
  }
  const typeStyle = (t) => {
    const st = Object.assign(LS.clone(LS.DEFAULT_STYLE), LS.clone((t && t.style) || {}));
    st.page = Object.assign(LS.clone(LS.DEFAULT_PAGE), st.page || {});
    st.heads = Object.assign(LS.clone(LS.DEFAULT_STYLE.heads), st.heads || {});
    return st;
  };
  function applyType(t, html) {
    const wasDoc = isDoc();
    // a different letter type starts from that type's standard layout; "another letter of the same type" keeps your tweaks
    if (S.typeId !== t.id) S.style = typeStyle(t);
    S.typeId = t.id;
    // documents: no signature & stamp (they can be switched back on in step 1); letters get them back
    const tpl = currentTemplate();
    if (t.kind === 'doc' && !wasDoc && tpl.builtin) {
      S.letterOverlays = LS.clone(S.overlays);
      if (anyOverlay()) LS.toast('Signature and stamp are switched off for documents. You can switch them on again in step 1.', { timeout: 7000 });
      S.overlays = { stamp: false, signature: false };
    } else if (t.kind !== 'doc' && wasDoc && S.letterOverlays) { S.overlays = S.letterOverlays; S.letterOverlays = null; }
    S.saveRegister = t.kind !== 'doc';
    S.extraDefs = LS.clone(t.defs || {});
    S.importNotes = null;
    S.dirtyText = false;
    S.filenameAuto = true;
    S.mode = 'single';
    setEditorHtml(html || LS.templateToHtml(t.html));
    fillDefaults();
    S.tab = (t.fields && t.fields.length) ? 'details' : 'text';
    renderImportNotes();
    saveDraftSoon();
  }
  function fillDefaults() {
    orderedDefs().forEach((d) => {
      const v = S.values[d.key];
      if (v != null && v !== '') return;
      if (d.type === 'date' && d.default === 'today') S.values[d.key] = LS.todayISO();
      else if (d.type === 'urn') S.values[d.key] = suggestUrn();
      else if (d.default != null) S.values[d.key] = d.default;
    });
  }

  async function importWord(file, asDoc) {
    try {
      const { blocks, notes, docStyle } = await LS.importDocx(file, { doc: !!asDoc });
      const defsLabel = (k) => LS.prettyKey(k);
      // letters get the IECE house style; documents keep their own formatting (justified text, headings…)
      const af = asDoc ? { blocks, changed: 0, notes: [] } : LS.autoFormat(blocks, { bodyAlign: settings.bodyAlign, labelFn: defsLabel });
      if (S.typeId && S.dirtyText) {
        const ok = await LS.confirm(`Replace the current ${word()}?`, `The imported Word text will replace the ${word()} you are working on.`, { ok: 'Replace' });
        if (!ok) return;
      }
      applyType(asDoc ? importDocType : importType, LS.blocksToHtml(af.blocks));
      if (asDoc && docStyle) {
        S.style = typeStyle(importDocType);
        Object.assign(S.style, { family: docStyle.family, size: docStyle.size, paraSpacing: docStyle.paraSpacing, heads: docStyle.heads });
      }
      const info = LS.detectInfo(LS.plainText(blocks));
      S.importNotes = { file: file.name, notes, doc: !!asDoc, auto: af.changed ? { changed: af.changed, notes: af.notes } : null, rawHtml: LS.blocksToHtml(blocks), info, paragraphs: blocks.length };
      S.tab = 'text';
      renderImportNotes();
      goStep(3);
      LS.toast(`Imported “${file.name}”.`, { type: 'ok' });
    } catch (e) {
      console.error(e);
      LS.toast(e.message || 'Could not read this Word file.', { type: 'error', timeout: 9000 });
    }
  }
  function renderImportNotes() {
    const host = $('#importNotes');
    const N = S.importNotes;
    if (!N) { host.innerHTML = ''; return; }
    const n = N.notes;
    const items = [];
    if (n.removedBlank) items.push(`Removed ${n.removedBlank} empty line${n.removedBlank > 1 ? 's' : ''} that were only used for spacing — the layout is handled automatically now.`);
    if (n.keptImages) items.push(`${n.keptImages} picture${n.keptImages > 1 ? 's were' : ' was'} kept. Click a picture, then use <b>Picture size</b> in the toolbar to resize it.`);
    if (n.images) items.push(N.doc ? `${n.images} picture${n.images > 1 ? 's' : ''} could not be used (background pictures, old watermarks or drawing formats the browser cannot read).` : `${n.images} picture${n.images > 1 ? 's were' : ' was'} skipped (logos are not needed — the letterhead is added for you).`);
    if (n.headerFooter) items.push(N.doc ? 'The Word file’s header/footer was ignored; choose the IECE header, footer, watermark and page numbers in step 4.' : 'The Word file’s header/footer was ignored; the IECE letterhead is used instead.');
    if (n.textboxes) items.push(`${n.textboxes} text box${n.textboxes > 1 ? 'es were' : ' was'} turned into normal paragraphs — please check their position.`);
    if (n.merged) items.push('Merged table cells were simplified — please check the table.');
    if (n.symbols) items.push(`${n.symbols} special symbol${n.symbols > 1 ? 's' : ''} (Wingdings etc.) could not be imported.`);
    if (N.auto && N.auto.changed) items.push(`House style applied to ${N.auto.changed} line${N.auto.changed > 1 ? 's' : ''}${N.auto.notes.length ? ` (${N.auto.notes.join(', ')})` : ''}. Wording was not changed. <button class="btn link" data-act="undo-auto">Undo this</button>`);
    const warn = n.images || n.textboxes || n.merged || n.symbols;
    host.innerHTML = `<div class="notes${warn ? ' warn' : ''}"><button class="icon-btn" data-act="close-notes" aria-label="Close">&times;</button><b>Imported “${esc(N.file)}”</b> — please read through the text below.${items.length ? '<ul>' + items.map((i) => `<li>${i}</li>`).join('') + '</ul>' : ''}</div>`;
  }

  /* ================= step 3: details form ================= */
  function setTab(name) {
    S.tab = name;
    $$('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
    $$('.tabpane').forEach((p) => { p.hidden = p.dataset.pane !== name; });
    if (name === 'details') renderForm();
    $$('#modeSwitch button').forEach((b) => b.classList.toggle('on', b.dataset.mode === S.mode));
  }

  function renderForm() {
    $$('#modeSwitch button').forEach((b) => b.classList.toggle('on', b.dataset.mode === S.mode));
    const host = $('#detailsForm');
    if (S.mode === 'batch') { host.hidden = true; $('#batchPanel').hidden = false; renderBatch(); return; }
    host.hidden = false; $('#batchPanel').hidden = true;
    const defs = orderedDefs();
    $('#modeSwitch').hidden = !defs.length;
    if (!defs.length) {
      host.innerHTML = `<div class="empty-note"><p><b>This letter has no fill-in boxes.</b></p><p>Type or change the text in <b>Edit wording</b>. To add a box (for example a name you change every time), use <b>{ } Field</b> in the editor toolbar.</p><button class="btn primary sm" data-act="totext">Edit wording →</button></div>`;
      return;
    }
    const used = new Set(chipKeys());
    let h = '<div class="form-note">Fill in the boxes — the letter on the right updates as you type. Boxes marked <b style="color:var(--red)">*</b> are needed.</div><div class="form-grid">';
    defs.forEach((d) => {
      const v = S.values[d.key] == null ? '' : S.values[d.key];
      const inUse = used.has(d.key);
      const req = d.required !== false && inUse;
      const cls = `fld${d.half ? ' half' : ''}${req && !String(v).trim() ? ' missing' : ''}`;
      let input;
      const k = esc(d.key);
      if (d.type === 'date') input = `<input type="date" data-k="${k}" value="${esc(v)}">`;
      else if (d.type === 'select') input = `<select data-k="${k}">${(d.options || []).map((o) => `<option value="${esc(o)}"${o === v ? ' selected' : ''}>${o ? esc(o) : '(none)'}</option>`).join('')}${(d.options || []).includes(v) || v === '' ? '' : `<option value="${esc(v)}" selected>${esc(v)}</option>`}</select>`;
      else if (d.type === 'textarea') input = `<textarea data-k="${k}" rows="2" placeholder="${esc(d.placeholder || '')}">${esc(v)}</textarea>`;
      else if (d.type === 'urn') input = `<div class="inline"><input type="text" data-k="${k}" value="${esc(v)}" spellcheck="false"><button type="button" class="btn ghost sm" data-act="urn" title="Use the next free number from the register">Next no.</button></div>`;
      else input = `<input type="text" data-k="${k}" value="${esc(v)}" placeholder="${esc(d.placeholder || '')}">`;
      h += `<div class="${cls}" data-fld="${k}"><span>${esc(d.label)}${req ? '<i class="req">*</i>' : ''}</span>${input}<small class="help" data-help="${k}">${fieldHelp(d, v, inUse)}</small></div>`;
    });
    h += '</div>';
    host.innerHTML = h;
  }
  function fieldHelp(d, v, inUse) {
    if (!inUse) return 'Not used in the letter text.';
    if (d.type === 'date' && v) return `Prints as ${esc(LS.fmtDate(v, settings.dateFormat))}`;
    if (d.type === 'urn') {
      const dup = v && registerCache.find((e) => e.urn === v);
      if (dup) return `<span class="warn" style="color:var(--warn)">Already used on ${new Date(dup.issuedAt).toLocaleDateString('en-IN')}${dup.recipient ? ' for ' + esc(dup.recipient) : ''}.</span>`;
      return esc(d.help || '');
    }
    return esc(d.help || '');
  }
  function valuesChanged(key) {
    refreshChips();
    const fld = $(`.fld[data-fld="${CSS.escape(key)}"]`);
    if (fld) {
      const d = defsMap()[key] || {};
      const v = S.values[key] == null ? '' : S.values[key];
      const helpEl = fld.querySelector('[data-help]');
      if (helpEl) helpEl.innerHTML = fieldHelp(d, v, chipKeys().includes(key));
      fld.classList.toggle('missing', d.required !== false && chipKeys().includes(key) && !String(v).trim());
    }
    if (key === 'date') { /* keep the URN year in step with the date if it was auto-suggested */ }
    refresh();
    saveDraftSoon();
  }
  function focusField(key) {
    if (S.mode === 'batch') return;
    setTab('details');
    const fld = $(`.fld[data-fld="${CSS.escape(key)}"]`);
    if (!fld) return;
    const inp = fld.querySelector('input,select,textarea');
    fld.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (inp) inp.focus();
    fld.classList.remove('flash'); void fld.offsetWidth; fld.classList.add('flash');
  }

  /* ================= step 3: many letters (Excel / CSV) ================= */
  const SYN = {
    name: ['name', 'full name', 'employee name', 'student name', 'participant name', 'candidate name', 'trainee name', 'intern name'],
    salutation: ['title', 'salutation', 'prefix', 'mr ms', 'mr/ms'],
    employee_code: ['employee code', 'emp code', 'employee id', 'emp id', 'code', 'id'],
    designation: ['designation', 'role', 'position', 'post'],
    role_full: ['role full', 'full role', 'role title', 'job title', 'full title', 'role'],
    from_date: ['from', 'from date', 'start date', 'start', 'date of joining', 'joining date', 'doj'],
    to_date: ['to', 'to date', 'end date', 'end', 'relieving date', 'last working day', 'lwd'],
    urn: ['urn', 'ref', 'ref no', 'reference', 'reference no', 'reference number'],
    date: ['letter date', 'date of issue', 'issue date'],
    institution: ['college', 'institution', 'university', 'school'],
    course: ['course', 'branch', 'class', 'year'],
    program: ['programme', 'program', 'training', 'course name'],
    batch: ['batch', 'organisation', 'organization', 'company'],
    hours: ['hours', 'duration'],
  };
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  function autoMap(headers, defs) {
    const map = {};
    const used = new Set();
    // pass 1: column named exactly like the box (e.g. "Designation"); pass 2: other common names (e.g. "Role", "DOJ")
    const passes = [(d) => [norm(d.key), norm(d.label)], (d) => (SYN[d.key] || []).map(norm)];
    passes.forEach((cands) => defs.forEach((d) => {
      if (map[d.key]) return;
      const cs = cands(d);
      const h = headers.find((x) => !used.has(x) && cs.includes(norm(x)));
      if (h) { used.add(h); map[d.key] = { col: h, value: '' }; }
    }));
    defs.forEach((d) => { if (!map[d.key]) map[d.key] = { col: '', value: S.values[d.key] == null ? '' : S.values[d.key] }; });
    return map;
  }
  function batchRowValues(i) {
    const B = S.batch;
    const row = B.rows[i] || {};
    const vals = {};
    orderedDefs().forEach((d) => {
      const m = B.map[d.key] || { col: '', value: S.values[d.key] };
      let v = m.col ? row[m.col] : m.value;
      if (v == null) v = '';
      if (d.type === 'date' && v) v = LS.toISODate(v) || v;
      vals[d.key] = v;
    });
    if (B.urnAuto) {
      const d = vals.date || LS.todayISO();
      vals.urn = urnFor(d, (+B.urnStart || 1) + i);
    }
    return vals;
  }
  function rowMissing(i) {
    const vals = batchRowValues(i);
    const used = new Set(chipKeys());
    return orderedDefs().filter((d) => used.has(d.key) && d.required !== false && !String(vals[d.key] || '').trim()).map((d) => d.label);
  }
  function renderBatch() {
    const host = $('#batchPanel');
    const B = S.batch;
    if (!B) {
      host.innerHTML = `<div class="batch-drop">${LS.icon('upload', 30)}<h3 style="margin-top:6px">Make many letters at once</h3>
        <p>Put one person per row in Excel. Each row becomes its own letter, and you download them all together in one ZIP file.</p>
        <div class="btn-row" style="justify-content:center"><button class="btn ghost" data-act="sample">1 · Download blank sheet</button><button class="btn primary" data-act="upload">2 · Upload filled sheet</button></div></div>
        <p class="muted small">The blank sheet already has the right column names for this letter. Type dates as DD-MM-YYYY. Excel (.xlsx) and CSV files both work.</p>`;
      return;
    }
    const defs = orderedDefs();
    const used = new Set(chipKeys());
    let h = `<div class="notes"><b>${esc(B.fileName)}</b> — ${B.rows.length} ${B.rows.length === 1 ? 'person' : 'people'} found. <button class="btn link" data-act="upload">Change file</button> <button class="btn link" data-act="clear-batch">Remove</button></div>`;
    h += '<h4 style="margin:14px 0 4px">Where each detail comes from</h4><table class="map-table"><tbody>';
    defs.filter((d) => used.has(d.key)).forEach((d) => {
      const m = B.map[d.key] || { col: '', value: '' };
      const k = esc(d.key);
      if (d.type === 'urn') {
        h += `<tr><td>${esc(d.label)}</td><td><select data-urnmode><option value="auto"${B.urnAuto ? ' selected' : ''}>Number automatically</option>${B.headers.map((x) => `<option value="col:${esc(x)}"${!B.urnAuto && m.col === x ? ' selected' : ''}>Column “${esc(x)}”</option>`).join('')}</select></td>
          <td>${B.urnAuto ? `<div class="inline" title="First number"><span class="muted small">from no.</span><input type="number" min="1" data-urnstart value="${esc(B.urnStart)}" style="width:70px"></div>` : ''}</td></tr>`;
        return;
      }
      h += `<tr><td>${esc(d.label)}</td><td><select data-mapcol="${k}"><option value="">Same for everyone →</option>${B.headers.map((x) => `<option value="${esc(x)}"${m.col === x ? ' selected' : ''}>Column “${esc(x)}”</option>`).join('')}</select></td><td>${m.col ? '' : fixedInput(d, m.value)}</td></tr>`;
    });
    h += '</tbody></table>';
    h += `<h4 style="margin:16px 0 4px">People <span class="muted small">(click to preview)</span></h4><div class="rows-list">`;
    const nameKey = B.map.name && B.map.name.col ? B.map.name.col : (B.map.recipient && B.map.recipient.col) || B.headers[0];
    B.rows.forEach((r, i) => {
      const miss = rowMissing(i);
      h += `<button data-row="${i}" class="${i === B.pick ? 'on' : ''}"><span class="n">${i + 1}</span><span>${esc(r[nameKey] || '(no name)')}</span>${miss.length ? `<span class="bad" title="${esc(miss.join(', '))}">⚠ ${miss.length} missing</span>` : ''}</button>`;
    });
    h += '</div>';
    host.innerHTML = h;
  }
  function fixedInput(d, v) {
    const k = esc(d.key);
    if (d.type === 'date') return `<input type="date" data-fixed="${k}" value="${esc(v)}">`;
    if (d.type === 'select') return `<select data-fixed="${k}">${(d.options || []).map((o) => `<option value="${esc(o)}"${o === v ? ' selected' : ''}>${o ? esc(o) : '(none)'}</option>`).join('')}</select>`;
    return `<input type="text" data-fixed="${k}" value="${esc(v)}" placeholder="${esc(d.placeholder || '')}">`;
  }
  function downloadSampleSheet() {
    const defs = orderedDefs().filter((d) => chipKeys().includes(d.key) && d.type !== 'urn');
    const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const ex = defs.map((d) => {
      const v = S.values[d.key];
      if (d.type === 'date') return v ? LS.fmtDate(v, 'DD-MM-YYYY') : '';
      return v || '';
    });
    const csv = '﻿' + defs.map((d) => q(d.label)).join(',') + '\r\n' + ex.map(q).join(',') + '\r\n';
    const t = getType(S.typeId);
    LS.download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `IECE_${(t && t.short) || 'Letters'}_sheet.csv`);
    LS.toast('Blank sheet downloaded. Open it in Excel, add one person per row, save, then upload it here.', { timeout: 8000 });
  }
  async function loadSheet(file) {
    try {
      const data = await LS.readSheetFile(file);
      if (!data.rows.length) throw new Error('No rows found. The first row must hold the column names, with one person per row below it.');
      const defs = orderedDefs();
      const map = autoMap(data.headers, defs);
      const urnCol = map.urn && map.urn.col;
      S.batch = { fileName: file.name, headers: data.headers, rows: data.rows, map, pick: 0, urnAuto: !urnCol, urnStart: nextSeq(S.values.date || LS.todayISO()) };
      S.mode = 'batch';
      renderForm();
      refreshChips();
      refresh();
      const matched = Object.values(map).filter((m) => m.col).length;
      LS.toast(`${data.rows.length} people loaded. ${matched} column${matched === 1 ? '' : 's'} matched automatically — check the list.`, { type: 'ok', timeout: 7000 });
    } catch (e) {
      LS.toast(e.message, { type: 'error', timeout: 9000 });
    }
  }

  /* ================= step 3: editor ================= */
  function setupEditor() {
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); document.execCommand('styleWithCSS', false, false); } catch (e) { /* ignore */ }
    editor.addEventListener('input', editorChanged);
    editor.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '\t'); }
    });
    editor.addEventListener('click', (e) => {
      const chip = e.target.closest('.chip'); if (chip) focusField(chip.dataset.f);
      // click a picture to select it (then resize it with "Picture size")
      $$('img.on', editor).forEach((i) => i.classList.remove('on'));
      const img = e.target.closest('img');
      selImg = img && editor.contains(img) ? img : null;
      if (selImg) selImg.classList.add('on');
      $('#picSize').hidden = !selImg;
      if (selImg) $('#picSize').value = '';
    });
    const saveSel = () => { const sel = window.getSelection(); if (sel.rangeCount && editor.contains(sel.anchorNode)) savedRange = sel.getRangeAt(0).cloneRange(); syncParaStyle(); };
    editor.addEventListener('keyup', saveSel);
    editor.addEventListener('mouseup', saveSel);
    editor.addEventListener('blur', saveSel);
    editor.addEventListener('paste', (e) => {
      const cd = e.clipboardData;
      if (!cd) return;
      const html = cd.getData('text/html');
      const text = cd.getData('text/plain');
      e.preventDefault();
      if (html) {
        const notes = { dropImages: !isDoc() };
        const blocks = LS.htmlToBlocks(html, notes);
        let out = LS.blocksToHtml(blocks);
        if (blocks.length === 1 && blocks[0].type === 'p' && !blocks[0].list && !blocks[0].hs) out = out.replace(/^<p[^>]*>/, '').replace(/<\/p>$/, '');
        document.execCommand('insertHTML', false, out);
        if (notes.images) LS.toast(isDoc() ? 'Some pictures could not be pasted. Save them as a file and use the Picture button.' : 'Pictures in the pasted text were left out.');
      } else if (text) {
        const lines = text.replace(/\r/g, '').split('\n');
        if (lines.length === 1) document.execCommand('insertText', false, text);
        else document.execCommand('insertHTML', false, lines.map((l) => `<p>${l.trim() ? esc(l) : '<br>'}</p>`).join(''));
      }
      editorChanged();
    });

    const tb = $('#toolbar');
    tb.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
    tb.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.cmd) {
        restoreSel();
        document.execCommand(b.dataset.cmd, false, null);
        editorChanged();
        return;
      }
      if (b.id === 'btnField') { toggleFieldMenu(); return; }
      if (b.dataset.field) { $('#fieldMenu').hidden = true; insertChip(b.dataset.field); return; }
      if (b.dataset.newfield) { $('#fieldMenu').hidden = true; await newField(); return; }
      if (b.id === 'btnTable') { await insertTable(); return; }
      if (b.id === 'btnTableLines') { toggleTableLines(); return; }
      if (b.id === 'btnPicture') { restoreSel(); $('#fileImg').click(); return; }
      if (b.id === 'btnToc') {
        if (editor.querySelector('.toc')) { LS.toast('There is already a contents page. It updates by itself when you change headings.'); return; }
        restoreSel(); document.execCommand('insertHTML', false, LS.TOC_HTML + '<hr class="pb" contenteditable="false"><p><br></p>'); editorChanged();
        LS.toast('Contents added. Every line set as “Heading” or “Sub-heading” is listed with its page number.', { timeout: 7000 });
        return;
      }
      if (b.id === 'btnPageBreak') { restoreSel(); document.execCommand('insertHTML', false, '<hr class="pb" contenteditable="false"><p><br></p>'); editorChanged(); return; }
      if (b.id === 'btnAutoFormat') { autoFormatNow(); }
    });
    $('#paraStyle').addEventListener('change', (e) => {
      restoreSel();
      const tag = e.target.value;
      document.execCommand('formatBlock', false, tag);
      // headings are bold by themselves: drop the bold marks that came with them
      if (tag !== 'p') {
        const sel = window.getSelection();
        const blk = sel.rangeCount && blockOf(sel.anchorNode);
        if (blk) blk.querySelectorAll('b,strong').forEach((x) => x.replaceWith(...x.childNodes));
      }
      editorChanged();
      editor.focus();
    });
    $('#picSize').addEventListener('change', (e) => {
      const pct = +e.target.value;
      if (!selImg || !pct) return;
      const W = lastC ? lastC.lay.frame.W : 481;
      selImg.dataset.wpt = LS.round((W * pct) / 100, 1);
      selImg.style.width = Math.min(100, LS.round((+selImg.dataset.wpt / 481) * 100, 1)) + '%';
      editorChanged();
    });
    document.addEventListener('mousedown', (e) => { if (!e.target.closest('.menu-wrap')) $('#fieldMenu').hidden = true; });
  }
  let selImg = null;
  function blockOf(node) {
    let n = node && node.nodeType === 3 ? node.parentNode : node;
    while (n && n !== editor && !/^(P|H1|H2|H3|H4|H5|H6|LI|DIV|TD)$/.test(n.tagName)) n = n.parentNode;
    return n && n !== editor ? n : null;
  }
  function syncParaStyle() {
    const sel = window.getSelection();
    const blk = sel.rangeCount && blockOf(sel.anchorNode);
    const t = blk ? blk.tagName.toLowerCase() : 'p';
    $('#paraStyle').value = t === 'h1' || t === 'h2' ? t : /^h[3-6]$/.test(t) ? 'h3' : 'p';
  }
  function toggleTableLines() {
    const sel = window.getSelection();
    let n = savedRange ? savedRange.startContainer : sel.anchorNode;
    while (n && n !== editor && n.tagName !== 'TABLE') n = n.parentNode;
    const tbl = n && n !== editor ? n : (editor.querySelectorAll('table').length === 1 ? editor.querySelector('table') : null);
    if (!tbl) { LS.toast('Click inside a table first, then press “Table lines”.'); return; }
    tbl.classList.toggle('nb');
    editorChanged();
    LS.toast(tbl.classList.contains('nb') ? 'Table lines hidden — good for two columns side by side.' : 'Table lines shown.');
  }
  async function insertPicture(file) {
    try {
      const url = await LS.readFile(file, 'dataurl');
      const prep = await LS.prepareImage(url);
      if (!prep) throw new Error('This picture cannot be read. Please use a PNG or JPG file.');
      const W = lastC ? lastC.lay.frame.W : 481;
      const w = Math.min(W * 0.6, prep.wpx * 0.75);
      restoreSel();
      document.execCommand('insertHTML', false, LS.imgHtml({ src: prep.src, w, ratio: prep.hpx / prep.wpx }, 'center') + '<p><br></p>');
      editorChanged();
      LS.toast('Picture added. Click it and use “Picture size” to make it bigger or smaller; use the align buttons to move it.', { timeout: 7000 });
    } catch (e) { LS.toast(e.message, { type: 'error' }); }
  }
  function restoreSel() {
    editor.focus();
    if (savedRange) { const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(savedRange); }
  }
  function toggleFieldMenu() {
    const m = $('#fieldMenu');
    if (!m.hidden) { m.hidden = true; return; }
    const defs = orderedDefs();
    const common = ['urn', 'date', 'salutation', 'name', 'designation', 'employee_code', 'from_date', 'to_date'].filter((k) => !defs.find((d) => d.key === k));
    m.innerHTML = (defs.length ? defs.map((d) => `<button data-field="${esc(d.key)}">${esc(d.label)}</button>`).join('') + '<div class="menu-sep"></div>' : '') +
      common.map((k) => `<button data-field="${k}">${esc(LS.FIELD_LIB[k].label)}</button>`).join('') +
      '<div class="menu-sep"></div><button data-newfield="1">＋ New field…</button>';
    m.hidden = false;
  }
  function insertChip(key) {
    restoreSel();
    document.execCommand('insertHTML', false, LS.chipHtml(key));
    if (!S.extraDefs[key] && LS.FIELD_LIB[key]) S.extraDefs[key] = {};
    fillDefaults();
    editorChanged();
    if (S.tab === 'details') renderForm();
  }
  async function newField() {
    const label = await LS.prompt('New fill-in field', 'What should this box be called?', '', { ok: 'Add field', placeholder: 'e.g. Department' });
    if (!label) return;
    const lib = Object.entries(LS.FIELD_LIB).find(([, d]) => d.label.toLowerCase() === label.toLowerCase());
    let key = lib ? lib[0] : LS.slug(label).toLowerCase() || 'field';
    if (!lib) { let k2 = key, n = 2; while (LS.FIELD_LIB[k2] && k2 !== key) k2 = key + '_' + n++; key = k2; S.extraDefs[key] = { label, type: 'text', required: true }; }
    insertChip(key);
    LS.toast(`Added the field “${label}”. Fill it in under “Fill in details”.`, { type: 'ok' });
  }
  async function insertTable() {
    const v = await LS.prompt('Insert a table', 'Rows × columns', '3 x 2', { ok: 'Insert' });
    if (!v) return;
    const m = /(\d+)\s*[x×*,\s]\s*(\d+)/i.exec(v);
    const r = Math.min(30, Math.max(1, m ? +m[1] : 3)), c = Math.min(8, Math.max(1, m ? +m[2] : 2));
    const html = '<table class="tbl"><tbody>' + Array.from({ length: r }, () => '<tr>' + Array.from({ length: c }, () => '<td><br></td>').join('') + '</tr>').join('') + '</tbody></table><p><br></p>';
    restoreSel();
    document.execCommand('insertHTML', false, html);
    editorChanged();
  }
  function autoFormatNow() {
    const before = editor.innerHTML;
    const defs = defsMap();
    const r = LS.autoFormat(LS.fromDom(editor), { bodyAlign: settings.bodyAlign, labelFn: (k) => (defs[k] || {}).label || k });
    if (!r.changed) { LS.toast('Already in IECE house style — nothing to change.'); return; }
    setEditorHtml(LS.blocksToHtml(r.blocks));
    editorChanged();
    LS.toast(`House style applied to ${r.changed} line${r.changed > 1 ? 's' : ''}: ${r.notes.join(', ') || 'body alignment'}. Wording unchanged.`, { timeout: 9000, action: { label: 'Undo', fn: () => { setEditorHtml(before); editorChanged(); } } });
  }
  async function saveAsType() {
    const cur = getType(S.typeId);
    const name = await LS.prompt('Save as my letter type', 'Name for this letter type', cur && cur.id !== 'import' && cur.id !== 'blank' ? cur.name + ' (my version)' : '', { ok: 'Save', placeholder: 'e.g. Permission Letter' });
    if (!name) return;
    const clone = editor.cloneNode(true);
    clone.querySelectorAll('.chip').forEach((ch) => ch.replaceWith(document.createTextNode(`{{${ch.dataset.f}}}`)));
    const map = defsMap();
    const keys = orderedDefs().map((d) => d.key).filter((k) => chipKeys().includes(k));
    const defs = {};
    keys.forEach((k) => { if (!LS.FIELD_LIB[k]) defs[k] = { label: map[k].label, type: map[k].type || 'text', required: map[k].required !== false }; });
    const t = { id: 'my-' + LS.uid(), name, short: LS.slug(name) || 'Letter', icon: 'star', desc: `Saved on ${new Date().toLocaleDateString('en-IN')}`, badge: 'Saved', fields: keys, defs, html: clone.innerHTML, style: LS.clone(S.style) };
    const list = myTypes(); list.push(t); LS.store.set('myTypes', list);
    S.typeId = t.id; S.extraDefs = LS.clone(defs);
    LS.toast(`Saved “${name}”. You will find it in step 2 under “Your saved letter types”.`, { type: 'ok', timeout: 7000 });
    saveDraftSoon();
  }

  /* ================= step 4: layout controls ================= */
  const marginsMm = () => {
    if (S.style.margins) return S.style.margins;
    const m = currentTemplate().margins;
    return { top: LS.round(LS.pt2mm(m.top)), bottom: LS.round(LS.pt2mm(m.bottom)), left: LS.round(LS.pt2mm(m.left)), right: LS.round(LS.pt2mm(m.right)) };
  };
  const pageOf = () => Object.assign(LS.clone(LS.DEFAULT_PAGE), S.style.page || {});
  const headsOf = () => Object.assign(LS.clone(LS.DEFAULT_STYLE.heads), S.style.heads || {});
  function getKey(k) {
    if (k.startsWith('m.')) return marginsMm()[k.slice(2)];
    if (k.startsWith('pg.')) return pageOf()[k.slice(3)];
    if (k.startsWith('hd.')) return headsOf()[k.slice(3)];
    return S.style[k];
  }
  function pushHist() { hist.undo.push(JSON.stringify({ style: S.style, html: editor.innerHTML })); if (hist.undo.length > 80) hist.undo.shift(); hist.redo = []; }
  function setStyle(patch, noHist) {
    if (!noHist) pushHist();
    Object.entries(patch).forEach(([k, v]) => {
      if (k.startsWith('m.')) { S.style.margins = Object.assign({}, marginsMm(), { [k.slice(2)]: v }); }
      else if (k.startsWith('pg.')) { S.style.page = Object.assign(pageOf(), { [k.slice(3)]: v }); }
      else if (k.startsWith('hd.')) { S.style.heads = Object.assign(headsOf(), { [k.slice(3)]: v }); }
      else S.style[k] = v;
    });
    doRefresh();
    saveDraftSoon();
  }
  function buildControls() {
    $$('.stepper-in').forEach((el) => {
      if (!el.firstChild) {
        el.innerHTML = `<button type="button" data-d="-1" aria-label="Less">−</button><input type="number" step="${el.dataset.step}" min="${el.dataset.min}" max="${el.dataset.max}"><span class="u">${el.dataset.unit}</span><button type="button" data-d="1" aria-label="More">+</button>`;
        el.addEventListener('click', (e) => {
          const b = e.target.closest('button'); if (!b) return;
          const st = +el.dataset.step;
          const v = Math.round((+getKey(el.dataset.key) + st * +b.dataset.d) * 1000) / 1000;
          setStyle({ [el.dataset.key]: Math.min(+el.dataset.max, Math.max(+el.dataset.min, v)) });
        });
        el.querySelector('input').addEventListener('change', (e) => {
          let v = parseFloat(e.target.value);
          if (isNaN(v)) { syncControls(); return; }
          v = Math.min(+el.dataset.max, Math.max(+el.dataset.min, v));
          setStyle({ [el.dataset.key]: v });
        });
      }
    });
    renderPresets();
    syncControls();
  }
  function syncControls(c) {
    $$('.stepper-in').forEach((el) => { const inp = el.querySelector('input'); if (inp && document.activeElement !== inp) inp.value = LS.round(getKey(el.dataset.key), 2); });
    $('#stFamily').value = S.style.family;
    $('#stFit').checked = !!S.style.fitOnePage;
    const align = bodyAlignNow();
    $$('#stAlign button').forEach((b) => b.classList.toggle('on', b.dataset.align === align));
    // page design
    const pg = pageOf();
    $$('#pagePanel .seg[data-pg]').forEach((sg) => $$('button', sg).forEach((b) => b.classList.toggle('on', b.dataset.v === pg[sg.dataset.pg])));
    $('#pgLogo').checked = !!pg.logo;
    $('#pgLogo').closest('label').classList.toggle('dim', pg.header === 'all' || pg.header === 'first');
    $('#pgNumbers').value = pg.numbers;
    $('#pgNumFormat').innerHTML = Object.entries(LS.NUM_FORMATS).map(([k, v]) => `<option value="${k}"${pg.numFormat === k ? ' selected' : ''}>${esc(v)}</option>`).join('');
    $('#pgNumFormat').hidden = pg.numbers === 'none';
    $('#pgSkipFirst').checked = !!pg.numSkipFirst;
    $('#pgSkipFirst').closest('label').hidden = pg.numbers === 'none';
    $('#pagePanel .seg[data-pg="wmLook"]').closest('.pd-row').hidden = pg.wm === 'none';
    const doc = isDoc();
    $('#fitPanel').hidden = doc;
    $('#headSizes').hidden = !doc && !editor.querySelector('h1,h2,h3,h4,h5,h6');
    c = c || lastC;
    if (c) {
      const lay = c.lay;
      $('#pageNote').textContent = pageDesignText(pg) + (c.tpl.builtin ? '' : ' (Uploaded letterhead: the header is everything above the text area, the footer everything below it.)');
    }
    if (c) {
      const lay = c.lay;
      $('#fitNote').textContent = !S.style.fitOnePage ? 'Off — long letters simply continue on a second page.'
        : lay.adjustments.length ? `Tightened to fit one page: ${lay.adjustments.join(', ')}.`
          : lay.fitFailed ? 'This letter is too long for one page within the limits, so it continues on page 2.'
            : 'Not needed — the letter fits as it is.';
    }
  }
  function bodyAlignNow() {
    const ps = $$(':scope > p', editor).filter((p) => p.textContent.length > 90);
    if (!ps.length) return settings.bodyAlign;
    return ps.every((p) => (p.style.textAlign || 'left') === 'justify') ? 'justify' : 'left';
  }
  function setBodyAlign(a) {
    pushHist();
    $$(':scope > p', editor).forEach((p) => {
      const cur = p.style.textAlign || 'left';
      if (p.textContent.length > 90 && (cur === 'left' || cur === 'justify' || cur === 'start')) p.style.textAlign = a === 'left' ? '' : a;
    });
    editorChanged();
    syncControls();
  }
  function histStep(from, to) {
    if (!from.length) return;
    to.push(JSON.stringify({ style: S.style, html: editor.innerHTML }));
    const snap = JSON.parse(from.pop());
    S.style = snap.style;
    if (snap.html !== editor.innerHTML) { setEditorHtml(snap.html); }
    doRefresh(); syncControls(); saveDraftSoon();
  }
  function renderPresets() {
    const list = LS.store.get('presets', []);
    $('#presetSel').innerHTML = '<option value="">Load a saved preset…</option>' + list.map((p, i) => `<option value="${i}">${esc(p.name)}</option>`).join('');
  }

  /* ================= step 5: export ================= */
  // Only the details the letter actually prints. An imported or rewritten letter can leave old
  // form values behind that it no longer uses; those must not reach the summary, file name or register.
  function usedValues(c, values) {
    const v = values || c.values || {}, out = {};
    (c.used || new Set()).forEach((k) => { if (v[k] != null && v[k] !== '') out[k] = v[k]; });
    return out;
  }
  function recipientOf(values, blocks) {
    const v = values.name || values.recipient;
    if (v) return [values.salutation, v].filter(Boolean).join(' ').trim();
    const info = LS.detectInfo(LS.plainText(blocks || []));
    return info.recipient || '';
  }
  // a document's title: the first Title/Heading line, else its first line of text
  function docTitle(blocks) {
    const text = (b) => LS.blockText(b).replace(/\s+/g, ' ').trim();
    const h = (blocks || []).find((b) => b.type === 'p' && (b.hs === 'title' || b.hs === 'heading') && text(b));
    const f = h || (blocks || []).find((b) => b.type === 'p' && text(b));
    return f ? text(f) : '';
  }
  function buildFilename(values, blocks) {
    const t = getType(S.typeId) || importType;
    if (t.kind === 'doc') {
      let sl = LS.slug(LS.titleCase(docTitle(blocks)));
      if (sl.length > 50) sl = sl.slice(0, 51).replace(/_[^_]*$/, '') || sl.slice(0, 50);
      return 'IECE_' + (sl || t.short || 'Document');
    }
    let typeShort = t.short || 'Letter';
    if (t.id === 'import' || t.id === 'blank') {
      const info = LS.detectInfo(LS.plainText(blocks || []));
      if (info.subject) {
        let sl = LS.slug(info.subject.replace(/\bletter\b/i, 'Letter'));
        if (sl.length > 40) sl = sl.slice(0, 41).replace(/_[^_]*$/, '') || sl.slice(0, 40);
        typeShort = sl || typeShort;
      }
    }
    const name = values.name || values.recipient || LS.detectInfo(LS.plainText(blocks || [])).recipient || '';
    const nameSlug = LS.slug(LS.titleCase(String(name).replace(/^(Mr|Ms|Mrs|Dr|Prof)\.?\s+/i, '')));
    let s = String(settings.filenamePattern || 'IECE_{type}_{name}')
      .replace(/\{type\}/g, typeShort).replace(/\{name\}/g, nameSlug)
      .replace(/\{urn\}/g, LS.slug(values.urn || '')).replace(/\{date\}/g, values.date ? LS.fmtDate(values.date, 'DD-MM-YYYY') : '');
    s = s.replace(/[\\/:*?"<>|]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
    return s || 'IECE_Letter';
  }
  function renderExport() {
    $$('#fmtCards input').forEach((i) => { i.checked = !!S.formats[i.value]; });
    $('#saveReg').checked = S.saveRegister !== false;
    const c = lastC || compute();
    if (S.filenameAuto || !S.filename) { const ce = compute({ export: true }); S.filename = buildFilename(usedValues(ce), ce.blocks); }
    $('#fileName').value = S.filename;
    const isBatch = S.mode === 'batch' && S.batch;
    $('#fileName').closest('.fld').hidden = !!isBatch;
    $('#btnDownload').textContent = isBatch ? `Download ${S.batch.rows.length} letters (ZIP)` : 'Download';
    $('#btnPrint').hidden = !!isBatch;
    $('#saveRegLbl').textContent = `Record this ${word()} in the register`;
  }
  function renderSummary(c, checks) {
    const t = getType(S.typeId) || importType;
    const lay = c.lay;
    const errs = checks.filter((x) => x.lvl === 'error');
    const warns = checks.filter((x) => x.lvl === 'warn');
    const isBatch = S.mode === 'batch' && S.batch;
    const sig = lay.activeOverlays.length
      ? `<span class="sig-badge on">✍ ${esc(lay.activeOverlays.map((o) => o.label).join(' + '))} — printed</span>`
      : `<span class="sig-badge off">${c.tpl.hasSignature ? 'Part of the design' : 'Not printed — sign by hand'}</span>`;
    const info = LS.detectInfo(LS.plainText(c.blocks));
    const uv = usedValues(c);
    const urn = uv.urn || info.urn || '—';
    const date = uv.date ? LS.fmtDate(uv.date, settings.dateFormat) : info.date || '—';
    const checksDd = errs.length ? `<span style="color:var(--err)">${errs.length} problem${errs.length > 1 ? 's' : ''}</span> — <button class="btn link" data-go="4">review</button>` : warns.length ? `<span style="color:var(--warn)">${warns.length} to review</span> — <button class="btn link" data-go="4">see</button>` : '<span style="color:var(--ok)">✓ All good</span>';
    if (isDoc()) {
      $('#summary').innerHTML = `<h3>Summary</h3><dl>
        <dt>Letterhead</dt><dd>${esc(c.tpl.name)}</dd>
        <dt>Document</dt><dd>${esc(t.name)}</dd>
        <dt>Title</dt><dd>${esc(docTitle(c.blocks) || '—')}</dd>
        <dt>Pages</dt><dd>${lay.pages.length}</dd>
        <dt>Page design</dt><dd class="small">${esc(pageDesignText(lay.page))} <button class="btn link" data-go="4">change</button></dd>
        ${lay.activeOverlays.length ? `<dt>Signature &amp; stamp</dt><dd>${sig}</dd>` : ''}
        <dt>Checks</dt><dd>${checksDd}</dd>
      </dl>`;
      return;
    }
    $('#summary').innerHTML = `<h3>Summary</h3><dl>
      <dt>Letterhead</dt><dd>${esc(c.tpl.name)}</dd>
      <dt>Signature &amp; stamp</dt><dd>${sig}</dd>
      <dt>Letter</dt><dd>${esc(t.name)}</dd>
      ${isBatch ? `<dt>Letters</dt><dd>${S.batch.rows.length} people from ${esc(S.batch.fileName)}</dd>` : `<dt>To</dt><dd>${esc(recipientOf(uv, c.blocks) || '—')}</dd><dt>Reference</dt><dd>${esc(urn)}</dd>`}
      <dt>Date</dt><dd>${esc(date)}</dd>
      <dt>Pages</dt><dd>${lay.pages.length}</dd>
      <dt>Checks</dt><dd>${errs.length ? `<span style="color:var(--err)">${errs.length} problem${errs.length > 1 ? 's' : ''}</span> — <button class="btn link" data-go="4">review</button>` : warns.length ? `<span style="color:var(--warn)">${warns.length} to review</span> — <button class="btn link" data-go="4">see</button>` : '<span style="color:var(--ok)">✓ All good</span>'}</dd>
    </dl>`;
  }

  function pdfMeta(c) {
    const t = getType(S.typeId) || importType;
    if (t.kind === 'doc') { const title = docTitle(c.blocks) || t.name; return { title, author: 'IECE', subject: t.name, keywords: [title] }; }
    const uv = usedValues(c);
    const who = recipientOf(uv, c.blocks);
    const urn = uv.urn || LS.detectInfo(LS.plainText(c.blocks)).urn;
    return { title: `${t.name}${who ? ' — ' + who : ''}`, author: 'IECE', subject: t.name, keywords: [urn, who].filter(Boolean) };
  }

  async function downloadSingle(print) {
    const fmts = Object.keys(S.formats).filter((k) => S.formats[k]);
    if (!print && !fmts.length) { LS.toast('Choose PDF, Word or both.'); return; }
    const pv = compute();
    const errs = buildChecks(pv).filter((x) => x.lvl === 'error');
    if (errs.length && !print) {
      const ok = await LS.confirm('Download anyway?', `<b>${errs.length} problem${errs.length > 1 ? 's' : ''} found:</b><br>${errs.map((e) => '• ' + esc(e.text)).join('<br>')}`, { ok: 'Download anyway', cancel: 'Go back and fix' });
      if (!ok) { goStep(4); return; }
    }
    const c = compute({ export: true });
    const meta = pdfMeta(c);
    const base = ($('#fileName').value.trim() || buildFilename(usedValues(c), c.blocks)).replace(/\.(pdf|docx)$/i, '').replace(/[\\/:*?"<>|]+/g, '_');
    const btn = $('#btnDownload');
    btn.disabled = true;
    try {
      if (print) {
        const bytes = await LS.buildPdf({ lay: c.lay, template: c.tpl, meta });
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        const w = window.open(url, '_blank');
        if (!w) LS.download(bytes, base + '.pdf', 'application/pdf');
        return;
      }
      if (S.formats.pdf) {
        const bytes = await LS.buildPdf({ lay: c.lay, template: c.tpl, meta });
        LS.download(bytes, base + '.pdf', 'application/pdf');
      }
      if (S.formats.docx) {
        if (S.formats.pdf) await LS.sleep(400);
        const blob = await LS.buildDocx({ blocks: c.blocks, lay: c.lay, template: c.tpl, meta });
        LS.download(blob, base + '.docx');
      }
      if (S.saveRegister !== false) await addRegister(c, base, fmts);
      showDone(1, base, fmts);
    } catch (e) {
      console.error(e);
      LS.toast('Could not create the file: ' + e.message, { type: 'error', timeout: 9000 });
    } finally { btn.disabled = false; }
  }

  async function downloadBatch() {
    const B = S.batch;
    const fmts = Object.keys(S.formats).filter((k) => S.formats[k]);
    if (!fmts.length) { LS.toast('Choose PDF, Word or both.'); return; }
    const bad = B.rows.map((r, i) => ({ i, miss: rowMissing(i) })).filter((x) => x.miss.length);
    if (bad.length) {
      const ok = await LS.confirm('Some rows are missing details', `${bad.length} of ${B.rows.length} letters have empty details (for example row ${bad[0].i + 1}: ${esc(bad[0].miss.join(', '))}). Create them anyway?`, { ok: 'Create anyway', cancel: 'Go back' });
      if (!ok) return;
    }
    const zip = new JSZip();
    const names = new Set();
    const prog = $('#progress');
    prog.hidden = false;
    const bar = prog.querySelector('div'), lbl = prog.querySelector('span');
    $('#btnDownload').disabled = true;
    const entries = [];
    try {
      for (let i = 0; i < B.rows.length; i++) {
        const values = batchRowValues(i);
        const c = compute({ export: true, values });
        let base = buildFilename(usedValues(c, values), c.blocks);
        let b2 = base, n = 2;
        while (names.has(b2.toLowerCase())) b2 = `${base}_${n++}`;
        names.add(b2.toLowerCase());
        const meta = pdfMeta(c);
        if (S.formats.pdf) zip.file(b2 + '.pdf', await LS.buildPdf({ lay: c.lay, template: c.tpl, meta }));
        if (S.formats.docx) zip.file(b2 + '.docx', await LS.buildDocx({ blocks: c.blocks, lay: c.lay, template: c.tpl, meta }));
        entries.push({ c, base: b2, values });
        bar.style.width = `${((i + 1) / B.rows.length) * 100}%`;
        lbl.textContent = `${i + 1} / ${B.rows.length}`;
        await LS.sleep(0);
      }
      const t = getType(S.typeId) || importType;
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      LS.download(blob, `IECE_${t.short || 'Letters'}_${B.rows.length}_letters.zip`);
      if (S.saveRegister !== false) for (const e of entries) await addRegister(e.c, e.base, fmts, e.values);
      showDone(B.rows.length, null, fmts);
    } catch (e) {
      console.error(e);
      LS.toast('Could not create the letters: ' + e.message, { type: 'error', timeout: 9000 });
    } finally {
      $('#btnDownload').disabled = false;
      setTimeout(() => { prog.hidden = true; bar.style.width = '0'; }, 1500);
    }
  }

  function showDone(count, base, fmts) {
    $('#exportPanel').hidden = true;
    const d = $('#doneState');
    d.hidden = false;
    const files = base ? fmts.map((f) => `<b>${esc(base)}.${f}</b>`).join(' and ') : `<b>${count} letters</b> in one ZIP file`;
    d.innerHTML = `<div class="big-ok">✓</div><h3>Done!</h3><p>${files} ${count > 1 && !base ? 'were' : fmts.length > 1 ? 'were' : 'was'} saved to your Downloads folder${S.saveRegister !== false ? ' and recorded in the register' : ''}.</p>
      <div class="btn-row"><button class="btn primary" data-act="another">Another ${esc((getType(S.typeId) || importType).name)}</button><button class="btn ghost" data-act="new">Start a different letter</button><button class="btn ghost" data-act="back-export">Download again</button></div>`;
  }

  /* ================= register ================= */
  async function loadRegister() {
    try { registerCache = (await LS.db.all('register')).sort((a, b) => String(b.issuedAt).localeCompare(String(a.issuedAt))); } catch (e) { registerCache = []; }
  }
  async function addRegister(c, base, fmts, values) {
    values = values || c.values;
    const uv = usedValues(c, values);
    const t = getType(S.typeId) || importType;
    const info = LS.detectInfo(LS.plainText(c.blocks));
    const e = {
      id: LS.uid(), urn: uv.urn || info.urn || '', letterDate: uv.date ? LS.fmtDate(uv.date, settings.dateFormat) : info.date || '',
      issuedAt: new Date().toISOString(), typeId: S.typeId, typeName: t.name, recipient: t.kind === 'doc' ? docTitle(c.blocks) : recipientOf(uv, c.blocks),
      filename: base, formats: fmts.map((f) => f.toUpperCase()), letterhead: letterheadLabel(), pages: c.lay.pages.length,
      snapshot: { templateId: S.templateId, overlays: LS.clone(S.overlays), typeId: S.typeId, html: editor.innerHTML, values: LS.clone(values), extraDefs: LS.clone(S.extraDefs), style: LS.clone(S.style) },
    };
    try { await LS.db.put('register', e); } catch (er) { console.warn(er); }
    registerCache.unshift(e);
  }
  function openRegister() {
    const body = document.createElement('div');
    body.innerHTML = `<div class="reg-tools"><input type="search" placeholder="Search by name, reference or letter type…" aria-label="Search"><button class="btn ghost sm" data-act="csv">Export (CSV for Excel)</button></div><div class="reg-list"></div>
      ${LS.db.ok ? '' : '<p class="muted small">Note: this browser is not keeping the register between sessions. Open the tool in Chrome or Edge.</p>'}`;
    const m = LS.modal({ title: `Letter register (${registerCache.length})`, body, wide: true });
    const list = body.querySelector('.reg-list');
    const draw = () => {
      const q = body.querySelector('input').value.toLowerCase().trim();
      const rows = registerCache.filter((e) => !q || [e.urn, e.recipient, e.typeName, e.filename, e.letterDate].join(' ').toLowerCase().includes(q));
      if (!rows.length) { list.innerHTML = `<div class="reg-empty">${registerCache.length ? 'Nothing matches your search.' : 'No letters yet. Every letter you download is listed here.'}</div>`; return; }
      list.innerHTML = `<table class="reg-table"><thead><tr><th>Issued</th><th>Reference</th><th>Letter</th><th>To</th><th>Letterhead</th><th></th></tr></thead><tbody>${rows.map((e) => `<tr>
        <td>${esc(new Date(e.issuedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }))}${e.letterDate ? `<br><span class="muted small">dated ${esc(e.letterDate)}</span>` : ''}</td>
        <td>${esc(e.urn || '—')}</td><td>${esc(e.typeName)}<br><span class="muted small">${esc(e.filename || '')} · ${esc((e.formats || []).join(', '))}</span></td>
        <td>${esc(e.recipient || '—')}</td><td class="small">${esc(e.letterhead || '')}</td>
        <td class="act"><button class="btn ghost sm" data-open="${e.id}">Open copy</button> <button class="btn link" data-del="${e.id}">Delete</button></td></tr>`).join('')}</tbody></table>`;
    };
    draw();
    body.querySelector('input').addEventListener('input', draw);
    body.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button');
      if (!b) return;
      if (b.dataset.act === 'csv') exportRegisterCsv();
      if (b.dataset.open) { const e = registerCache.find((x) => x.id === b.dataset.open); if (e) { m.close(); openSnapshot(e); } }
      if (b.dataset.del) {
        const ok = await LS.confirm('Delete from register?', 'This removes the record only — files you already downloaded are not affected.', { ok: 'Delete', danger: true });
        if (!ok) return;
        await LS.db.del('register', b.dataset.del);
        registerCache = registerCache.filter((x) => x.id !== b.dataset.del);
        draw();
      }
    });
  }
  function exportRegisterCsv() {
    const q = (s) => `"${String(s == null ? '' : s).replace(/"/g, '""')}"`;
    const head = ['Issued on', 'Letter date', 'Reference (URN)', 'Letter type', 'Recipient', 'Letterhead', 'Pages', 'File name', 'Formats'];
    const rows = registerCache.map((e) => [new Date(e.issuedAt).toLocaleString('en-IN'), e.letterDate, e.urn, e.typeName, e.recipient, e.letterhead, e.pages, e.filename, (e.formats || []).join(' + ')]);
    const csv = '﻿' + [head].concat(rows).map((r) => r.map(q).join(',')).join('\r\n');
    LS.download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `IECE_Letter_Register_${LS.todayISO()}.csv`);
  }
  function openSnapshot(e) {
    const s = e.snapshot || {};
    if (s.templateId && !templates.has(s.templateId)) { LS.toast('The letterhead used for this letter was deleted — using the IECE letterhead.'); s.templateId = 'iece'; }
    S.templateId = s.templateId || 'iece';
    S.overlays = s.overlays || {};
    S.typeId = getType(s.typeId) ? s.typeId : 'import';
    S.extraDefs = s.extraDefs || {};
    S.values = s.values || {};
    S.style = Object.assign(LS.clone(LS.DEFAULT_STYLE), s.style || {});
    S.mode = 'single'; S.batch = null; S.importNotes = null;
    S.filenameAuto = true; S.dirtyText = true;
    setEditorHtml(s.html);
    S.maxStep = 5;
    goStep(4);
    LS.toast(`Opened a copy of ${e.typeName}${e.recipient ? ' for ' + e.recipient : ''}. Change the reference number if you issue it again.`, { timeout: 8000 });
  }

  /* ================= settings, backup, help ================= */
  function openSettings() {
    const months = LS.MONTHS.map((mm, i) => `<option value="${i + 1}"${+settings.ayStartMonth === i + 1 ? ' selected' : ''}>${mm}</option>`).join('');
    const ex = '2026-11-09';
    const body = `<div class="form-grid">
      <label class="fld"><span>Reference number (URN) pattern</span><input type="text" id="setUrn" value="${esc(settings.urnPattern)}" spellcheck="false">
        <small class="help">{AY} academic year · {YYYY} year · {MM} month · {SEQ2} running number with 2 digits (01, 02…). Example now: <b id="urnEx"></b></small></label>
      <label class="fld half"><span>Academic year starts in</span><select id="setAy">${months}</select></label>
      <label class="fld half"><span>Date format</span><select id="setDate">${LS.DATE_FORMATS.map((f) => `<option value="${f}"${settings.dateFormat === f ? ' selected' : ''}>${LS.fmtDate(ex, f)}</option>`).join('')}</select></label>
      <label class="fld"><span>File name pattern</span><input type="text" id="setFile" value="${esc(settings.filenamePattern)}" spellcheck="false"><small class="help">{type} letter type · {name} person’s name · {urn} reference · {date} letter date</small></label>
      <label class="fld half"><span>Body text alignment for Auto-format</span><select id="setAlign"><option value="left"${settings.bodyAlign === 'left' ? ' selected' : ''}>Left (like your sample)</option><option value="justify"${settings.bodyAlign === 'justify' ? ' selected' : ''}>Justified</option></select></label>
      <div class="fld half"><span>Backup</span><div class="inline"><button class="btn ghost sm" data-act="backup">Save backup</button><button class="btn ghost sm" data-act="restore">Restore</button></div><small class="help">Moves your register, letterheads and saved types to another computer.</small></div>
    </div>`;
    const m = LS.modal({
      title: 'Settings', body,
      actions: [{ label: 'Cancel' }, {
        label: 'Save', primary: true, fn: (b) => {
          settings.urnPattern = b.querySelector('#setUrn').value.trim() || LS.DEFAULT_SETTINGS.urnPattern;
          settings.ayStartMonth = +b.querySelector('#setAy').value;
          settings.dateFormat = b.querySelector('#setDate').value;
          settings.filenamePattern = b.querySelector('#setFile').value.trim() || LS.DEFAULT_SETTINGS.filenamePattern;
          settings.bodyAlign = b.querySelector('#setAlign').value;
          LS.store.set('settings', settings);
          refreshChips(); if (S.step === 3) renderForm(); doRefresh();
          LS.toast('Settings saved.', { type: 'ok' });
        },
      }],
    });
    const upd = () => {
      const old = settings.urnPattern, oldAy = settings.ayStartMonth;
      settings.urnPattern = m.body.querySelector('#setUrn').value; settings.ayStartMonth = +m.body.querySelector('#setAy').value;
      m.body.querySelector('#urnEx').textContent = suggestUrn();
      settings.urnPattern = old; settings.ayStartMonth = oldAy;
    };
    m.body.addEventListener('input', upd); m.body.addEventListener('change', upd); upd();
    m.body.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.act === 'backup') saveBackup();
      if (b.dataset.act === 'restore') $('#fileBackup').click();
    });
  }
  async function saveBackup() {
    const tpls = customTemplates().map((t) => Object.assign({}, t, { pdfBytes: t.pdfBytes ? LS.bytesToBase64(t.pdfBytes) : null }));
    const data = { app: 'IECE Letter Studio', version: 1, savedAt: new Date().toISOString(), settings, myTypes: myTypes(), presets: LS.store.get('presets', []), tplOverrides: LS.store.get('tplOverrides', {}), templates: tpls, register: registerCache };
    LS.download(new Blob([JSON.stringify(data)], { type: 'application/json' }), `IECE_Letter_Studio_backup_${LS.todayISO()}.json`);
  }
  async function restoreBackup(file) {
    try {
      const data = JSON.parse(await LS.readFile(file, 'text'));
      if (data.app !== 'IECE Letter Studio') throw new Error('This is not a Letter Studio backup file.');
      const ok = await LS.confirm('Restore backup?', `Adds ${(data.register || []).length} register entries, ${(data.templates || []).length} letterheads and ${(data.myTypes || []).length} saved letter types from ${new Date(data.savedAt).toLocaleString('en-IN')}. Settings are replaced.`, { ok: 'Restore' });
      if (!ok) return;
      Object.assign(settings, data.settings || {}); LS.store.set('settings', settings);
      const mt = myTypes(); (data.myTypes || []).forEach((t) => { if (!mt.find((x) => x.id === t.id)) mt.push(t); }); LS.store.set('myTypes', mt);
      const pr = LS.store.get('presets', []); (data.presets || []).forEach((p) => { if (!pr.find((x) => x.name === p.name)) pr.push(p); }); LS.store.set('presets', pr);
      if (data.tplOverrides) LS.store.set('tplOverrides', data.tplOverrides);
      for (const t of data.templates || []) { if (t.pdfBytes) t.pdfBytes = LS.dataUrlToBytes('data:;base64,' + t.pdfBytes); await LS.db.put('templates', t); templates.set(t.id, t); }
      for (const e of data.register || []) await LS.db.put('register', e);
      buildBuiltin();
      await loadRegister();
      LS.toast('Backup restored.', { type: 'ok' });
      goStep(S.step);
    } catch (e) { LS.toast(e.message, { type: 'error' }); }
  }
  function openHelp() {
    LS.modal({
      title: 'How IECE Letter Studio works', wide: false,
      body: `<ol class="help-steps">
        <li><b>Letterhead</b> — pick the IECE letterhead with or without the MD signature &amp; stamp (or upload another design).</li>
        <li><b>Letter type</b> — pick a ready letter (your Relieving-cum-Experience letter is built in), or import a Word file.</li>
        <li><b>Write</b> — fill in the boxes (name, dates…). Change any wording in <i>Edit wording</i>. For many people at once, use <i>Many letters from Excel</i>.</li>
        <li><b>Layout &amp; check</b> — the tool checks that nothing touches the logo, footer, stamp or signature, and that nothing is missing. Adjust spacing if you like.</li>
        <li><b>Download</b> — PDF for the official copy, Word if you need to edit it. Each letter is recorded in the <i>Register</i>.</li></ol>
        <p class="muted small">Tips: click a yellow box in the text to jump to its detail. <kbd>Shift</kbd>+<kbd>Enter</kbd> starts a new line without a gap. Everything stays on this computer — nothing is uploaded anywhere.</p>`,
      actions: [{ label: 'Got it', primary: true }],
    });
  }

  /* ================= letterhead calibration ================= */
  function openCalibrate(id) {
    const t = templates.get(id);
    if (!t) return;
    const W = t.pageW, H = t.pageH;
    let m = Object.assign({}, t.margins);
    let lpb = t.lastPageBottom || 0;
    const mm = (pt) => LS.round(LS.pt2mm(pt));
    const body = document.createElement('div');
    body.className = 'calib';
    body.innerHTML = `<div class="calib-stage"><svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
        <image href="${LS.blobUrl(t.bg)}" width="${W}" height="${H}" preserveAspectRatio="none"/>
        ${(t.overlays || []).map((o) => `<image href="${LS.blobUrl(o.src)}" x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" opacity=".85"/>`).join('')}
        ${(t.zones || []).map((z) => `<rect class="g-zone" x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}"/>`).join('')}
        <rect id="cFrame" class="g-frame"/>
        <line id="cLpb" class="g-sig"/>
        <line class="h-line" id="lT"/><line class="h-line" id="lB"/><line class="h-line" id="lL"/><line class="h-line" id="lR"/>
        <line class="h-grab" data-e="top" id="gT"/><line class="h-grab" data-e="bottom" id="gB"/><line class="v-grab" data-e="left" id="gL"/><line class="v-grab" data-e="right" id="gR"/>
      </svg></div>
      <div class="calib-side">
        <p class="muted small">Drag the blue lines (or type the numbers) so the text area sits clear of the logo and footer. Red areas are protected. This becomes the default for every letter on this letterhead.</p>
        <div class="form-grid">
          ${t.builtin ? '' : `<label class="fld"><span>Name</span><input type="text" id="cName" value="${esc(t.name)}"></label>`}
          <label class="fld half"><span>Top (mm)</span><input type="number" step="1" data-m="top"></label>
          <label class="fld half"><span>Bottom (mm)</span><input type="number" step="1" data-m="bottom"></label>
          <label class="fld half"><span>Left (mm)</span><input type="number" step="1" data-m="left"></label>
          <label class="fld half"><span>Right (mm)</span><input type="number" step="1" data-m="right"></label>
          ${t.builtin ? '' : `<label class="fld"><span>Keep free at the bottom of the last page (mm)</span><input type="number" step="1" id="cLpbIn" value="${lpb ? mm(lpb) : 0}"><small class="help">Use this if the design has a printed signature area. 0 = not needed.</small></label>
          <label class="check" style="grid-column:span 2"><input type="checkbox" id="cSig" ${t.hasSignature ? 'checked' : ''}> This design already contains a signature or stamp</label>`}
        </div>
        <div class="btn-row">${t.builtin ? '<button class="btn ghost sm" data-act="reset">Reset to original</button>' : '<button class="btn ghost sm" data-act="detect">Detect automatically</button><button class="btn link" data-act="delete" style="color:var(--err)">Delete letterhead</button>'}</div>
      </div>`;
    const svg = body.querySelector('svg');
    const set = (id, a) => { const el = svg.querySelector('#' + id); Object.entries(a).forEach(([k, v]) => el.setAttribute(k, v)); };
    const draw = () => {
      set('cFrame', { x: m.left, y: m.top, width: Math.max(1, W - m.left - m.right), height: Math.max(1, H - m.top - m.bottom) });
      [['lT', 'gT', m.top, true], ['lB', 'gB', H - m.bottom, true], ['lL', 'gL', m.left, false], ['lR', 'gR', W - m.right, false]].forEach(([l, g, v, hz]) => {
        const a = hz ? { x1: 0, x2: W, y1: v, y2: v } : { x1: v, x2: v, y1: 0, y2: H };
        set(l, a); set(g, a);
      });
      if (lpb) set('cLpb', { x1: m.left, x2: W - m.right, y1: H - lpb, y2: H - lpb }); else set('cLpb', { x1: 0, x2: 0, y1: 0, y2: 0 });
      body.querySelectorAll('[data-m]').forEach((inp) => { if (document.activeElement !== inp) inp.value = mm(m[inp.dataset.m]); });
    };
    draw();
    let drag = null;
    svg.addEventListener('pointerdown', (e) => { const g = e.target.closest('[data-e]'); if (!g) return; drag = g.dataset.e; svg.setPointerCapture(e.pointerId); });
    svg.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY;
      const q = p.matrixTransform(svg.getScreenCTM().inverse());
      const cl = (v, a, b) => Math.min(b, Math.max(a, v));
      if (drag === 'top') m.top = cl(q.y, 5, H - m.bottom - 60);
      if (drag === 'bottom') m.bottom = cl(H - q.y, 5, H - m.top - 60);
      if (drag === 'left') m.left = cl(q.x, 5, W - m.right - 100);
      if (drag === 'right') m.right = cl(W - q.x, 5, W - m.left - 100);
      draw();
    });
    svg.addEventListener('pointerup', () => { drag = null; });
    body.addEventListener('input', (e) => {
      if (e.target.dataset.m) { const v = parseFloat(e.target.value); if (!isNaN(v)) { m[e.target.dataset.m] = LS.mm2pt(v); draw(); } }
      if (e.target.id === 'cLpbIn') { const v = parseFloat(e.target.value) || 0; lpb = v > 0 ? LS.mm2pt(v) : 0; draw(); }
    });
    let modal;
    body.addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.act === 'reset') { m = Object.assign({}, LS.BUILTIN_TEMPLATE.margins); draw(); }
      if (b.dataset.act === 'detect') {
        const img = new Image(); img.src = t.bg; await img.decode();
        const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; cv.getContext('2d').drawImage(img, 0, 0);
        m = LS.autoDetectMargins(cv, W, H); draw();
      }
      if (b.dataset.act === 'delete') {
        const ok = await LS.confirm('Delete this letterhead?', `“${esc(t.name)}” will be removed from this computer. Letters you already downloaded are not affected.`, { ok: 'Delete', danger: true });
        if (!ok) return;
        await LS.db.del('templates', t.id);
        templates.delete(t.id);
        if (S.templateId === t.id) { S.templateId = 'iece'; S.overlays = { stamp: true, signature: true }; }
        modal.close(); renderStep1(); doRefresh();
      }
    });
    modal = LS.modal({
      title: t.builtin ? 'Text area — IECE letterhead' : 'Letterhead settings', body, wide: true,
      actions: [{ label: 'Cancel' }, {
        label: 'Save', primary: true, fn: async () => {
          if (t.builtin) {
            const ov = LS.store.get('tplOverrides', {}); ov.iece = { margins: m }; LS.store.set('tplOverrides', ov); buildBuiltin();
          } else {
            t.margins = m; t.lastPageBottom = lpb || null;
            const nm = body.querySelector('#cName'); if (nm && nm.value.trim()) t.name = nm.value.trim();
            const sg = body.querySelector('#cSig'); t.hasSignature = !!(sg && sg.checked);
            await LS.db.put('templates', t);
          }
          if (S.templateId === id) S.style.margins = null;
          renderStep1(); doRefresh();
          LS.toast('Letterhead text area saved.', { type: 'ok' });
        },
      }],
    });
  }
  async function uploadTemplate(file) {
    try {
      LS.toast('Reading the letterhead…', { timeout: 2000 });
      const t = await LS.loadTemplateFile(file);
      await LS.db.put('templates', t);
      templates.set(t.id, t);
      S.templateId = t.id; S.overlays = {};
      renderStep1();
      if (t.pages > 1) LS.toast(`The PDF has ${t.pages} pages — only the first page is used as the letterhead.`, { timeout: 8000 });
      openCalibrate(t.id);
    } catch (e) { console.error(e); LS.toast(e.message || 'Could not read the file.', { type: 'error', timeout: 9000 }); }
  }

  /* ================= draft autosave ================= */
  function saveDraft() {
    if (!S.typeId) return;
    const d = Object.assign({}, S, { batch: null, html: editor.innerHTML, mode: S.mode === 'batch' ? 'single' : S.mode, savedAt: Date.now() });
    // very large documents (many big pictures) do not fit in the browser's draft storage
    if (!LS.store.set('draft', d) && !draftWarned) {
      draftWarned = true;
      LS.toast(`This ${word()} is too large to keep as an automatic draft (big pictures). Download it before closing the page.`, { type: 'error', timeout: 10000 });
    }
  }
  const saveDraftSoon = LS.debounce(saveDraft, 500);
  function restoreDraft() {
    const d = LS.store.get('draft', null);
    if (!d || !d.typeId) return false;
    Object.assign(S, d);
    S.batch = null; S.mode = 'single';
    if (!templates.has(S.templateId)) S.templateId = 'iece';
    if (!getType(S.typeId)) S.typeId = 'import';
    S.style = Object.assign(LS.clone(LS.DEFAULT_STYLE), d.style || {});
    setEditorHtml(d.html);
    return true;
  }
  async function newLetter(keepType) {
    if (!keepType && S.typeId && S.dirtyText) {
      const ok = await LS.confirm('Start a new letter?', 'The current letter is cleared. (Letters you already downloaded are kept in the register.)', { ok: 'Start new' });
      if (!ok) return;
    }
    const t = keepType ? getType(S.typeId) : null;
    S.values = {};
    S.batch = null; S.mode = 'single'; S.importNotes = null; S.filenameAuto = true;
    hist.undo = []; hist.redo = [];
    if (t && t.id !== 'import') { applyType(t); S.maxStep = 3; goStep(3); return; }
    S.typeId = null; S.extraDefs = {}; S.dirtyText = false;
    if (S.letterOverlays) { S.overlays = S.letterOverlays; S.letterOverlays = null; }
    S.saveRegister = true;
    S.style = LS.clone(LS.DEFAULT_STYLE);
    setEditorHtml('<p><br></p>');
    S.maxStep = 2;
    LS.store.del('draft');
    goStep(2);
  }

  /* ================= events ================= */
  function bind() {
    $('#stepper').addEventListener('click', (e) => { const b = e.target.closest('button[data-go]'); if (b && !b.disabled) goStep(+b.dataset.go); });
    $('#btnBack').onclick = () => goStep(Math.max(1, S.step - 1));
    $('#btnNext').onclick = () => {
      if (S.step === 2 && !S.typeId) { LS.toast('Pick a letter type first.'); return; }
      goStep(Math.min(5, S.step + 1));
    };
    $('#btnNew').onclick = () => newLetter(false);
    $('#btnRegister').onclick = openRegister;
    $('#btnSettings').onclick = openSettings;
    $('#btnHelp').onclick = openHelp;

    // step 1
    $('#main').addEventListener('click', (e) => {
      const cal = e.target.closest('[data-calib]');
      if (cal) { e.stopPropagation(); openCalibrate(cal.dataset.calib); return; }
      const v = e.target.closest('[data-variant]');
      if (v) {
        const vv = LS.BUILTIN_VARIANTS.find((x) => x.key === v.dataset.variant);
        S.templateId = 'iece'; S.overlays = Object.assign({}, vv.overlays);
        renderStep1(); saveDraftSoon(); return;
      }
      const ct = e.target.closest('[data-tpl]');
      if (ct) { S.templateId = ct.dataset.tpl; S.overlays = {}; renderStep1(); saveDraftSoon(); return; }
      if (e.target.closest('#addTpl')) { $('#fileTpl').click(); return; }
      // step 2
      const rn = e.target.closest('[data-rename]');
      if (rn) { e.stopPropagation(); renameType(rn.dataset.rename); return; }
      const dl = e.target.closest('[data-deltype]');
      if (dl) { e.stopPropagation(); deleteType(dl.dataset.deltype); return; }
      const tc = e.target.closest('[data-type]');
      if (tc) { chooseType(tc.dataset.type); return; }
      const imp = e.target.closest('[data-import]');
      if (imp) { importAsDoc = imp.dataset.import === 'doc'; $('#fileDocx').click(); return; }
      // step 3
      const tab = e.target.closest('.tabs button');
      if (tab) { setTab(tab.dataset.tab); return; }
      const mode = e.target.closest('#modeSwitch button');
      if (mode) { S.mode = mode.dataset.mode; if (S.mode === 'single') S.batch = S.batch; renderForm(); refreshChips(); doRefresh(); return; }
      const act = e.target.closest('[data-act]');
      if (act) {
        const a = act.dataset.act;
        if (a === 'totext') setTab('text');
        if (a === 'urn') { S.values.urn = suggestUrn(); renderForm(); valuesChanged('urn'); }
        if (a === 'sample') downloadSampleSheet();
        if (a === 'upload') $('#fileSheet').click();
        if (a === 'clear-batch') { S.batch = null; renderForm(); refreshChips(); doRefresh(); }
        if (a === 'close-notes') { S.importNotes = null; renderImportNotes(); }
        if (a === 'undo-auto' && S.importNotes) { setEditorHtml(S.importNotes.rawHtml); S.importNotes.auto = null; renderImportNotes(); editorChanged(); }
        if (a === 'another') newLetter(true);
        if (a === 'new') newLetter(false);
        if (a === 'back-export') { $('#doneState').hidden = true; $('#exportPanel').hidden = false; }
        return;
      }
      const row = e.target.closest('[data-row]');
      if (row && S.batch) { S.batch.pick = +row.dataset.row; $$('.rows-list button').forEach((b) => b.classList.toggle('on', b === row)); refreshChips(); doRefresh(); return; }
      const go = e.target.closest('[data-go]');
      if (go && go.closest('#summary')) { goStep(+go.dataset.go); }
    });
    $('#main').addEventListener('change', (e) => {
      const ov = e.target.dataset.ov;
      if (ov) { S.overlays[ov] = e.target.checked; renderStep1(); saveDraftSoon(); return; }
      if (e.target.dataset.mapcol !== undefined && S.batch) { const k = e.target.dataset.mapcol; S.batch.map[k] = { col: e.target.value, value: S.values[k] || '' }; renderBatch(); refreshChips(); doRefresh(); return; }
      if (e.target.dataset.urnmode !== undefined && S.batch) {
        const v = e.target.value;
        if (v === 'auto') S.batch.urnAuto = true; else { S.batch.urnAuto = false; S.batch.map.urn = { col: v.slice(4), value: '' }; }
        renderBatch(); refreshChips(); doRefresh(); return;
      }
    });
    $('#main').addEventListener('input', (e) => {
      const k = e.target.dataset.k;
      if (k) { S.values[k] = e.target.value; valuesChanged(k); return; }
      const fx = e.target.dataset.fixed;
      if (fx && S.batch) { S.batch.map[fx] = { col: '', value: e.target.value }; S.values[fx] = e.target.value; refreshChips(); refresh(); return; }
      if (e.target.dataset.urnstart !== undefined && S.batch) { S.batch.urnStart = Math.max(1, parseInt(e.target.value, 10) || 1); refreshChips(); refresh(); }
    });
    $('#main').addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.card[role=button]')) { e.preventDefault(); e.target.click(); }
    });

    $('#fileDocx').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importWord(f, importAsDoc); });
    $('#fileTpl').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) uploadTemplate(f); });
    $('#fileSheet').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) loadSheet(f); });
    $('#fileBackup').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) restoreBackup(f); });
    $('#fileImg').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) insertPicture(f); });
    $('#btnSaveType').onclick = saveAsType;

    // preview tools
    $('#pvGuides').onchange = doRefresh;
    $('#pvHl').onchange = doRefresh;
    $('#pvZoom').onchange = applyZoom;
    $('#pvStatus').addEventListener('click', (e) => { if (e.target.closest('[data-go-checks]')) goStep(4); });

    // step 4
    $('#stFamily').onchange = (e) => setStyle({ family: e.target.value });
    $('#stFit').onchange = (e) => setStyle({ fitOnePage: e.target.checked });
    $('#pagePanel').addEventListener('click', (e) => {
      const b = e.target.closest('.seg[data-pg] button');
      if (!b) return;
      const key = b.closest('.seg').dataset.pg;
      const patch = { ['pg.' + key]: b.dataset.v };
      // choosing the clear IECE watermark switches the watermark on if it was off
      if (key === 'wmLook' && pageOf().wm === 'none') patch['pg.wm'] = 'all';
      setStyle(patch);
    });
    $('#pgLogo').onchange = (e) => setStyle({ 'pg.logo': e.target.checked });
    $('#pgNumbers').onchange = (e) => setStyle({ 'pg.numbers': e.target.value });
    $('#pgNumFormat').onchange = (e) => setStyle({ 'pg.numFormat': e.target.value });
    $('#pgSkipFirst').onchange = (e) => setStyle({ 'pg.numSkipFirst': e.target.checked });
    $('#stAlign').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setBodyAlign(b.dataset.align); });
    $('#btnUp').onclick = () => { const m = marginsMm(); if (m.top - 2 < 5) return; setStyle({ 'm.top': m.top - 2 }); };
    $('#btnDown').onclick = () => { const m = marginsMm(); setStyle({ 'm.top': m.top + 2 }); };
    $('#btnStUndo').onclick = () => histStep(hist.undo, hist.redo);
    $('#btnStRedo').onclick = () => histStep(hist.redo, hist.undo);
    $('#btnStReset').onclick = () => { pushHist(); S.style = typeStyle(getType(S.typeId)); doRefresh(); syncControls(); LS.toast('Back to the IECE standard layout.', { action: { label: 'Undo', fn: () => histStep(hist.undo, hist.redo) } }); };
    $('#presetSel').onchange = (e) => {
      const p = LS.store.get('presets', [])[+e.target.value];
      if (p) { pushHist(); S.style = Object.assign(LS.clone(LS.DEFAULT_STYLE), p.style); doRefresh(); syncControls(); LS.toast(`Preset “${p.name}” applied.`); }
      e.target.value = '';
    };
    $('#btnSavePreset').onclick = async () => {
      const name = await LS.prompt('Save formatting preset', 'Preset name', '', { placeholder: 'e.g. Long letters — 11 pt' });
      if (!name) return;
      const list = LS.store.get('presets', []).filter((p) => p.name !== name);
      list.push({ name, style: LS.clone(S.style) });
      LS.store.set('presets', list); renderPresets();
      LS.toast('Preset saved.', { type: 'ok' });
    };

    // step 5
    $('#fmtCards').addEventListener('change', (e) => { S.formats[e.target.value] = e.target.checked; settings.formats = LS.clone(S.formats); LS.store.set('settings', settings); });
    $('#saveReg').onchange = (e) => { S.saveRegister = e.target.checked; };
    $('#fileName').addEventListener('input', (e) => { S.filename = e.target.value; S.filenameAuto = false; });
    $('#btnAutoName').onclick = () => { S.filenameAuto = true; renderExport(); };
    $('#btnDownload').onclick = () => (S.mode === 'batch' && S.batch ? downloadBatch() : downloadSingle(false));
    $('#btnPrint').onclick = () => downloadSingle(true);

    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey && e.key.toLowerCase() === 'z' && S.step === 4 && !e.target.closest('input,textarea,[contenteditable]')) { e.preventDefault(); histStep(hist.undo, hist.redo); }
    });
  }
  async function renameType(id) {
    const list = myTypes(); const t = list.find((x) => x.id === id); if (!t) return;
    const name = await LS.prompt('Rename letter type', 'New name', t.name);
    if (!name) return;
    t.name = name; t.short = LS.slug(name) || t.short; LS.store.set('myTypes', list); renderStep2();
  }
  async function deleteType(id) {
    const list = myTypes(); const t = list.find((x) => x.id === id); if (!t) return;
    const ok = await LS.confirm('Delete letter type?', `“${esc(t.name)}” will be removed. Letters already made with it are not affected.`, { ok: 'Delete', danger: true });
    if (!ok) return;
    LS.store.set('myTypes', list.filter((x) => x.id !== id)); renderStep2();
  }

  /* ================= start ================= */
  async function init() {
    if (!window.PDFLib || !window.LS_ASSETS) {
      document.body.innerHTML = '<p style="padding:40px;font:16px sans-serif">Some program files are missing. Please keep the whole “IECE Letter Studio” folder together and open index.html again.</p>';
      return;
    }
    buildBuiltin();
    try {
      for (const t of await LS.db.all('templates')) templates.set(t.id, t);
    } catch (e) { console.warn(e); }
    await loadRegister();
    setupEditor();
    bind();
    applyZoom();
    const restored = restoreDraft();
    if (restored) {
      goStep(Math.min(Math.max(S.step || 3, 3), 4));
      LS.toast('Welcome back — your last letter was restored.', { timeout: 6000, action: { label: 'Start new', fn: () => newLetter(false) } });
    } else goStep(1);
    if (!LS.db.ok) LS.toast('This browser is not allowing saved data. The register and uploaded letterheads will not be kept. Use Chrome or Edge.', { type: 'error', timeout: 10000 });
  }
  init();
})(window.LS);
