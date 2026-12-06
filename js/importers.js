/* IECE Letter Studio — importers: Word (.docx), CSV, Excel (.xlsx) and custom letterhead files */
(function (LS) {
  'use strict';
  const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

  const kids = (el, name) => Array.from(el ? el.childNodes : []).filter((n) => n.nodeType === 1 && (!name || n.localName === name));
  const kid = (el, name) => kids(el, name)[0] || null;
  const attr = (el, name) => (el ? el.getAttributeNS(W_NS, name) || el.getAttribute('w:' + name) : null);
  const onOff = (el) => { if (!el) return undefined; const v = attr(el, 'val'); return !(v === '0' || v === 'false' || v === 'off'); };

  function readRPr(rPr, base) {
    const f = Object.assign({}, base);
    if (!rPr) return f;
    const b = onOff(kid(rPr, 'b')); if (b !== undefined) f.b = b;
    const i = onOff(kid(rPr, 'i')); if (i !== undefined) f.i = i;
    const u = kid(rPr, 'u'); if (u) { const v = attr(u, 'val'); f.u = !!v && v !== 'none'; }
    const caps = onOff(kid(rPr, 'caps')); if (caps !== undefined) f.caps = caps;
    const vanish = onOff(kid(rPr, 'vanish')); if (vanish !== undefined) f.hidden = vanish;
    const sz = kid(rPr, 'sz'); if (sz && +attr(sz, 'val')) f.sz = +attr(sz, 'val') / 2;
    const va = kid(rPr, 'vertAlign'); if (va) { const v = attr(va, 'val'); f.va = v === 'superscript' ? 'sup' : v === 'subscript' ? 'sub' : null; }
    const rf = kid(rPr, 'rFonts'); if (rf && (attr(rf, 'ascii') || attr(rf, 'hAnsi'))) f.font = attr(rf, 'ascii') || attr(rf, 'hAnsi');
    return f;
  }
  // does a table / cell border element draw any line?
  const anyBorder = (el) => !!el && kids(el).some((b) => { const v = attr(b, 'val'); return v && v !== 'none' && v !== 'nil'; });

  function parseStyles(xml) {
    const map = {}; let defaults = {};
    if (!xml) return { map, defaults, resolve: () => ({}) };
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const dd = doc.getElementsByTagNameNS(W_NS, 'docDefaults')[0];
    if (dd) { const rPr = dd.getElementsByTagNameNS(W_NS, 'rPr')[0]; defaults = readRPr(rPr, {}); }
    Array.from(doc.getElementsByTagNameNS(W_NS, 'style')).forEach((s) => {
      const id = attr(s, 'styleId');
      const pPr = kid(s, 'pPr');
      const tblPr = kid(s, 'tblPr');
      map[id] = {
        type: attr(s, 'type'), basedOn: attr(kid(s, 'basedOn'), 'val'), name: String(attr(kid(s, 'name'), 'val') || ''),
        rPr: kid(s, 'rPr'), jc: pPr ? attr(kid(pPr, 'jc'), 'val') : null,
        numPr: pPr ? kid(pPr, 'numPr') : null, isDefault: attr(s, 'default') === '1',
        tblBorders: tblPr && kid(tblPr, 'tblBorders') ? anyBorder(kid(tblPr, 'tblBorders')) : undefined,
      };
    });
    const chain = (id) => { const out = []; let g = 0; while (id && map[id] && g++ < 20) { out.unshift(map[id]); id = map[id].basedOn; } return out; };
    const resolve = (id) => {
      let f = Object.assign({}, defaults), jc = null, numPr = null, name = '', tblBorders;
      chain(id).forEach((s) => { f = readRPr(s.rPr, f); if (s.jc) jc = s.jc; if (s.numPr) numPr = s.numPr; if (s.tblBorders !== undefined) tblBorders = s.tblBorders; });
      if (map[id]) name = map[id].name;
      return { fmt: f, jc, numPr, name, tblBorders };
    };
    const defPara = Object.keys(map).find((k) => map[k].type === 'paragraph' && map[k].isDefault);
    return { map, defaults, resolve, defPara };
  }

  function parseNumbering(xml) {
    const fmt = {};
    if (!xml) return (numId, ilvl) => 'ul';
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const abs = {};
    Array.from(doc.getElementsByTagNameNS(W_NS, 'abstractNum')).forEach((a) => {
      const id = attr(a, 'abstractNumId');
      abs[id] = {};
      kids(a, 'lvl').forEach((l) => { abs[id][attr(l, 'ilvl')] = attr(kid(l, 'numFmt'), 'val') || 'bullet'; });
    });
    Array.from(doc.getElementsByTagNameNS(W_NS, 'num')).forEach((n) => { fmt[attr(n, 'numId')] = abs[attr(kid(n, 'abstractNumId'), 'val')] || {}; });
    return (numId, ilvl) => { const f = (fmt[numId] || {})[ilvl || '0']; return !f || f === 'bullet' || f === 'none' ? 'ul' : 'ol'; };
  }

  const JC = { center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify', left: 'left', start: 'left' };

  /** Make any picture usable in the PDF and Word files: PNG or JPEG, at most 1800 px wide.
   *  input: data URL → {src, wpx, hpx} (or null if the browser cannot read it, e.g. old EMF drawings) */
  LS.prepareImage = async (dataUrl) => {
    const img = new Image();
    img.src = dataUrl;
    try { await img.decode(); } catch (e) { return null; }
    let w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) return null;
    const okType = /^data:image\/(png|jpe?g)/i.test(dataUrl);
    if (okType && w <= 1800 && dataUrl.length < 3e6) return { src: dataUrl, wpx: w, hpx: h };
    const k = Math.min(1, 1800 / w);
    const cv = document.createElement('canvas');
    cv.width = Math.round(w * k); cv.height = Math.round(h * k);
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
    // keep transparency for PNG/GIF drawings; photos become JPEG
    const png = /^data:image\/(png|gif|bmp|webp)/i.test(dataUrl) && cv.width * cv.height < 1.5e6;
    return { src: png ? cv.toDataURL('image/png') : cv.toDataURL('image/jpeg', 0.88), wpx: w, hpx: h };
  };

  const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const WP_NS = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
  const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', tif: 'image/tiff', tiff: 'image/tiff' };

  /** Import a .docx file → {blocks, notes, docStyle}
   *  opts.doc: importing a document (activity material) — keeps headings, text sizes and pictures */
  LS.importDocx = async (file, opts = {}) => {
    if (!/\.docx$/i.test(file.name)) {
      if (/\.doc$/i.test(file.name)) throw new Error('This is an old Word (.doc) file. Open it in Word and choose File → Save As → Word Document (.docx), then try again.');
      throw new Error('Please choose a Word .docx file.');
    }
    const zip = await JSZip.loadAsync(await LS.readFile(file));
    const docFile = zip.file('word/document.xml');
    if (!docFile) throw new Error('This file does not look like a Word document.');
    const [docXml, stylesXml, numXml] = await Promise.all([
      docFile.async('string'),
      zip.file('word/styles.xml') ? zip.file('word/styles.xml').async('string') : null,
      zip.file('word/numbering.xml') ? zip.file('word/numbering.xml').async('string') : null,
    ]);
    const styles = parseStyles(stylesXml);
    const listType = parseNumbering(numXml);
    const doc = new DOMParser().parseFromString(docXml, 'application/xml');
    const body = doc.getElementsByTagNameNS(W_NS, 'body')[0];
    const notes = { images: 0, keptImages: 0, textboxes: 0, merged: 0, removedBlank: 0, headerFooter: false, fields: 0, symbols: 0 };
    const blocks = [];
    // picture files of the document (relationship id → path in the zip)
    const rels = {};
    if (opts.doc && zip.file('word/_rels/document.xml.rels')) {
      const rx = new DOMParser().parseFromString(await zip.file('word/_rels/document.xml.rels').async('string'), 'application/xml');
      Array.from(rx.getElementsByTagName('Relationship')).forEach((r) => { rels[r.getAttribute('Id')] = r.getAttribute('Target'); });
    }
    const pictureRun = (n) => {
      if (!opts.doc) return null;
      const blip = n.getElementsByTagNameNS(A_NS, 'blip')[0];
      const rid = blip && (blip.getAttributeNS(R_NS, 'embed') || blip.getAttribute('r:embed'));
      if (!rid || !rels[rid]) return null;
      const anchor = n.getElementsByTagNameNS(WP_NS, 'anchor')[0];
      if (anchor && anchor.getAttribute('behindDoc') === '1') return { skip: 'behind' }; // backgrounds / old watermarks
      const ext = n.getElementsByTagNameNS(WP_NS, 'extent')[0];
      const cx = ext ? +ext.getAttribute('cx') : 0, cy = ext ? +ext.getAttribute('cy') : 0;
      return { img: { rid, w: cx ? cx / 12700 : 300, ratio: cx && cy ? cy / cx : 0.75 } };
    };

    const runContent = (r, fmt, runs, extra) => {
      kids(r).forEach((n) => {
        switch (n.localName) {
          case 't': {
            if (fmt.hidden) break;
            let t = n.textContent;
            if (fmt.caps) t = t.toUpperCase();
            if (t) {
              const run = { text: t, b: !!fmt.b, i: !!fmt.i, u: !!fmt.u };
              if (fmt.va) run.va = fmt.va;
              if (fmt.sz) run.sz = fmt.sz;
              if (fmt.font) run.font = fmt.font;
              runs.push(run);
            }
            break;
          }
          case 'tab': runs.push({ text: '\t', b: !!fmt.b, i: !!fmt.i, u: false }); break;
          case 'br': case 'cr':
            if (attr(n, 'type') === 'page') extra.pageBreak = true; else runs.push({ br: true });
            break;
          case 'noBreakHyphen': runs.push({ text: '-', b: !!fmt.b, i: !!fmt.i, u: !!fmt.u }); break;
          case 'sym': notes.symbols++; break;
          case 'drawing': case 'pict': case 'object': {
            const tb = n.getElementsByTagNameNS(W_NS, 'txbxContent');
            if (tb.length) { notes.textboxes++; extra.textboxes.push(tb[0]); break; }
            const pic = pictureRun(n);
            if (pic && pic.img) { runs.push(pic); break; }
            notes.images++;
            break;
          }
          case 'AlternateContent': {
            const choice = kid(n, 'Choice') || kid(n, 'Fallback');
            if (choice) runContent(choice, fmt, runs, extra);
            break;
          }
          default: break;
        }
      });
    };

    const paraRuns = (container, pFmt, pStyle, runs, extra) => {
      kids(container).forEach((n) => {
        const ln = n.localName;
        if (ln === 'r') {
          const rPr = kid(n, 'rPr');
          let fmt = Object.assign({}, pFmt);
          const rs = rPr && kid(rPr, 'rStyle');
          if (rs) fmt = Object.assign(fmt, styles.resolve(attr(rs, 'val')).fmt);
          fmt = readRPr(rPr, fmt);
          runContent(n, fmt, runs, extra);
        } else if (ln === 'hyperlink' || ln === 'ins' || ln === 'smartTag' || ln === 'fldSimple' || ln === 'customXml' || ln === 'bdo' || ln === 'dir') {
          paraRuns(n, pFmt, pStyle, runs, extra);
        } else if (ln === 'sdt') {
          paraRuns(kid(n, 'sdtContent'), pFmt, pStyle, runs, extra);
        } else if (ln === 'AlternateContent') {
          const choice = kid(n, 'Choice') || kid(n, 'Fallback');
          if (choice) paraRuns(choice, pFmt, pStyle, runs, extra);
        }
      });
    };

    const paragraph = (p, out) => {
      const pPr = kid(p, 'pPr');
      const pStyleId = pPr ? attr(kid(pPr, 'pStyle'), 'val') : styles.defPara;
      const st = styles.resolve(pStyleId || styles.defPara);
      let pFmt = st.fmt;
      if (pPr && kid(pPr, 'rPr')) { /* paragraph mark formatting — not applied to text */ }
      let jc = (pPr && attr(kid(pPr, 'jc'), 'val')) || st.jc;
      const numPr = (pPr && kid(pPr, 'numPr')) || st.numPr;
      const runs = [];
      const extra = { pageBreak: false, textboxes: [] };
      paraRuns(p, pFmt, pStyleId, runs, extra);
      const block = { type: 'p', align: JC[jc] || 'left', runs: mergeRuns(runs) };
      if (opts.doc) {
        // heading styles, and the main text size / font of this paragraph (decides headings and the body size later)
        const nm = (st.name || pStyleId || '').toLowerCase().replace(/\s+/g, '');
        if (nm === 'title') block.hs = 'title';
        else if (nm === 'heading1') block.hs = 'heading';
        else if (/^heading[2-9]$/.test(nm) || nm === 'subtitle') block.hs = 'sub';
        const sizes = {}, fonts = {};
        let len = 0;
        runs.forEach((r) => {
          if (r.br || r.img) return;
          const n = String(r.text || '').trim().length;
          if (!n) return;
          len += n;
          const sz = r.sz || pFmt.sz || styles.defaults.sz || 11;
          sizes[sz] = (sizes[sz] || 0) + n;
          const f = r.font || pFmt.font || styles.defaults.font || '';
          fonts[f] = (fonts[f] || 0) + n;
        });
        const top = (o) => Object.entries(o).sort((a, b) => b[1] - a[1])[0];
        block._len = len;
        if (len) { block._sz = +top(sizes)[0]; block._font = top(fonts)[0]; }
      }
      if (numPr) {
        const numId = attr(kid(numPr, 'numId'), 'val');
        if (numId && numId !== '0') { block.list = listType(numId, attr(kid(numPr, 'ilvl'), 'val')); block.level = +(attr(kid(numPr, 'ilvl'), 'val') || 0); block.num = 1; }
      }
      out.push(block);
      if (extra.pageBreak) out.push({ type: 'pagebreak' });
      extra.textboxes.forEach((tb) => kids(tb).forEach((c) => { if (c.localName === 'p') paragraph(c, out); }));
    };

    const table = (tbl, out) => {
      const rows = [];
      // lines: the table's own borders, else its table style; Word's plain "Normal Table" has none
      const tblPr = kid(tbl, 'tblPr');
      let borders;
      if (tblPr && kid(tblPr, 'tblBorders')) borders = anyBorder(kid(tblPr, 'tblBorders'));
      if (borders === undefined && tblPr && kid(tblPr, 'tblStyle')) borders = styles.resolve(attr(kid(tblPr, 'tblStyle'), 'val')).tblBorders;
      let cellLines = false;
      kids(tbl, 'tr').forEach((tr) => {
        const row = [];
        kids(tr, 'tc').forEach((tc) => {
          const tcPr = kid(tc, 'tcPr');
          if (tcPr && anyBorder(kid(tcPr, 'tcBorders'))) cellLines = true;
          const span = tcPr && kid(tcPr, 'gridSpan') ? +attr(kid(tcPr, 'gridSpan'), 'val') : 1;
          if (tcPr && (kid(tcPr, 'vMerge') || span > 1)) notes.merged++;
          const tmp = [];
          kids(tc).forEach((c) => { if (c.localName === 'p') paragraph(c, tmp); else if (c.localName === 'tbl') table(c, tmp); });
          const runs = [];
          tmp.forEach((b) => {
            let r = b.type === 'p' ? b.runs : b.type === 'table' ? b.rows.flat().flatMap((cc) => cc.runs) : [];
            if (r.some((x) => x.img)) { notes.images += r.filter((x) => x.img).length; r = r.filter((x) => !x.img); }
            if (!r.length) return;
            if (runs.length) runs.push({ br: true });
            runs.push(...r);
          });
          row.push({ runs });
          for (let k = 1; k < span; k++) row.push({ runs: [] });
        });
        if (row.length) rows.push(row);
      });
      const cols = Math.max(0, ...rows.map((r) => r.length));
      rows.forEach((r) => { while (r.length < cols) r.push({ runs: [] }); });
      if (borders === undefined) borders = cellLines;
      if (rows.length) out.push(borders ? { type: 'table', rows } : { type: 'table', rows, borders: false });
    };

    const walkBody = (el, out) => {
      kids(el).forEach((n) => {
        if (n.localName === 'p') paragraph(n, out);
        else if (n.localName === 'tbl') table(n, out);
        else if (n.localName === 'sdt') walkBody(kid(n, 'sdtContent'), out);
        else if (n.localName === 'customXml') walkBody(n, out);
        else if (n.localName === 'sectPr') { if (kids(n, 'headerReference').length || kids(n, 'footerReference').length) notes.headerFooter = true; }
      });
    };
    walkBody(body, blocks);
    if (doc.getElementsByTagNameNS(W_NS, 'instrText').length) notes.fields++;

    // pictures: read the image files, then give each picture its own block
    let all = blocks;
    if (opts.doc) {
      const srcOf = {};
      const rids = new Set();
      blocks.forEach((b) => (b.runs || []).forEach((r) => { if (r.img) rids.add(r.img.rid); }));
      for (const rid of rids) {
        const path = 'word/' + String(rels[rid]).replace(/^\/?word\//, '').replace(/^\.\//, '');
        const f = zip.file(path);
        if (!f) continue;
        const ext = (path.split('.').pop() || '').toLowerCase();
        if (!MIME[ext]) continue;
        const prep = await LS.prepareImage(`data:${MIME[ext]};base64,` + await f.async('base64'));
        if (prep) srcOf[rid] = prep.src;
      }
      all = [];
      blocks.forEach((b) => {
        if (b.type !== 'p' || !b.runs.some((r) => r.img)) { all.push(b); return; }
        b.runs = b.runs.filter((r) => {
          if (!r.img) return true;
          if (!srcOf[r.img.rid]) { notes.images++; return false; }
          r.img = { src: srcOf[r.img.rid], w: r.img.w, ratio: r.img.ratio };
          notes.keptImages++;
          return true;
        });
        all.push(...LS.splitImgs(b));
      });
      // body text size and font = the most used; clearly larger short lines become headings
      const tally = {}, ftally = {};
      all.forEach((b) => { if (b.type === 'p' && b._sz) { tally[b._sz] = (tally[b._sz] || 0) + b._len; ftally[b._font] = (ftally[b._font] || 0) + b._len; } });
      const bodySz = +((Object.entries(tally).sort((a, b) => b[1] - a[1])[0] || [12])[0]);
      const bodyFont = (Object.entries(ftally).sort((a, b) => b[1] - a[1])[0] || [''])[0];
      all.forEach((b) => {
        if (b.type !== 'p' || b.list || b.hs || !b._len || b._len > 160) return;
        const r = b._sz / bodySz;
        const bold = b.runs.every((x) => x.br || !String(x.text || '').trim() || x.b);
        if (r >= 1.36) b.hs = 'title';
        else if (r >= 1.18) b.hs = 'heading';
        else if (r >= 1.08 && bold) b.hs = 'sub';
      });
      const sizes = {};
      all.forEach((b) => { if (b.type === 'p' && b.hs && b._sz) sizes[b.hs] = Math.max(sizes[b.hs] || 0, b._sz); });
      const blanks = all.filter((b) => b.type === 'p' && !b.runs.some((r) => r.br || String(r.text || '').trim())).length;
      const texts = all.filter((b) => b.type === 'p' && b._len).length || 1;
      var docStyle = {
        size: Math.min(16, Math.max(9, Math.round(bodySz * 2) / 2)),
        family: /times|georgia|cambria|garamond|book antiqua|bookman|palatino|serif/i.test(bodyFont) ? 'serif' : 'sans',
        heads: { title: Math.round((sizes.title || bodySz * 1.43) * 2) / 2, heading: Math.round((sizes.heading || bodySz * 1.29) * 2) / 2, sub: Math.round((sizes.sub || bodySz * 1.14) * 2) / 2 },
        paraSpacing: blanks / texts > 0.3 ? 0 : 6,
      };
    }
    all.forEach((b) => { delete b._sz; delete b._len; delete b._font; (b.runs || []).forEach((r) => { delete r.sz; delete r.font; }); });

    // tidy blank lines: drop the empty lines at the start/end (often used to skip an old printed letterhead) and collapse runs of blanks
    const blank = (b) => b.type === 'p' && !b.runs.some((r) => r.br || String(r.text || '').trim());
    const tidy = [];
    all.forEach((b) => {
      if (blank(b)) {
        if (!tidy.length || blank(tidy[tidy.length - 1])) { notes.removedBlank++; return; }
      }
      tidy.push(b);
    });
    while (tidy.length && blank(tidy[tidy.length - 1])) { tidy.pop(); notes.removedBlank++; }
    while (tidy.length && tidy[tidy.length - 1].type === 'pagebreak') tidy.pop();
    // renumber ordered lists
    let counters = [];
    tidy.forEach((b) => {
      if (b.list === 'ol') { counters[b.level] = (counters[b.level] || 0) + 1; counters.length = b.level + 1; b.num = counters[b.level]; }
      else if (!b.list) counters = [];
    });
    return { blocks: tidy.length ? tidy : [{ type: 'p', align: 'left', runs: [] }], notes, docStyle: typeof docStyle === 'undefined' ? null : docStyle };
  };

  function mergeRuns(runs) {
    const out = [];
    runs.forEach((r) => {
      const last = out[out.length - 1];
      if (last && !last.br && !r.br && !last.img && !r.img && !!last.b === !!r.b && !!last.i === !!r.i && !!last.u === !!r.u && (last.va || null) === (r.va || null) && (last.sz || 0) === (r.sz || 0)) last.text += r.text;
      else out.push(Object.assign({}, r));
    });
    return out;
  }

  /* ---------------- CSV ---------------- */
  LS.parseCsv = (text) => {
    text = text.replace(/^﻿/, '');
    const first = text.split(/\r?\n/)[0] || '';
    const counts = { ',': (first.match(/,/g) || []).length, ';': (first.match(/;/g) || []).length, '\t': (first.match(/\t/g) || []).length };
    const d = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    const rows = [];
    let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === d) { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return tableToRecords(rows.filter((r) => r.some((c) => String(c).trim())));
  };

  function tableToRecords(rows) {
    if (!rows.length) return { headers: [], rows: [] };
    const headers = rows[0].map((h, i) => String(h || '').trim() || `Column ${i + 1}`);
    const recs = rows.slice(1).map((r) => { const o = {}; headers.forEach((h, i) => { o[h] = r[i] == null ? '' : String(r[i]).trim(); }); return o; });
    return { headers, rows: recs };
  }

  /* ---------------- Excel (.xlsx) — reads the first sheet ---------------- */
  LS.readXlsx = async (buf) => {
    const zip = await JSZip.loadAsync(buf);
    const S_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const parse = async (p) => (zip.file(p) ? new DOMParser().parseFromString(await zip.file(p).async('string'), 'application/xml') : null);
    const wb = await parse('xl/workbook.xml');
    if (!wb) throw new Error('This does not look like an Excel .xlsx file.');
    const rels = await parse('xl/_rels/workbook.xml.rels');
    const sheetEl = wb.getElementsByTagNameNS(S_NS, 'sheet')[0];
    let target = 'worksheets/sheet1.xml';
    if (sheetEl && rels) {
      const rid = sheetEl.getAttribute('r:id') || sheetEl.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      Array.from(rels.getElementsByTagName('Relationship')).forEach((r) => { if (r.getAttribute('Id') === rid) target = r.getAttribute('Target'); });
    }
    target = target.replace(/^\/?xl\//, '').replace(/^\//, '');
    const sheet = await parse('xl/' + target);
    if (!sheet) throw new Error('Could not read the first sheet.');
    const ssDoc = await parse('xl/sharedStrings.xml');
    const shared = ssDoc ? Array.from(ssDoc.getElementsByTagNameNS(S_NS, 'si')).map((si) => Array.from(si.getElementsByTagNameNS(S_NS, 't')).map((t) => t.textContent).join('')) : [];
    // which cell styles are dates
    const stDoc = await parse('xl/styles.xml');
    const dateStyles = new Set();
    if (stDoc) {
      const custom = {};
      Array.from(stDoc.getElementsByTagNameNS(S_NS, 'numFmt')).forEach((n) => { custom[n.getAttribute('numFmtId')] = n.getAttribute('formatCode') || ''; });
      const xfs = stDoc.getElementsByTagNameNS(S_NS, 'cellXfs')[0];
      if (xfs) Array.from(xfs.getElementsByTagNameNS(S_NS, 'xf')).forEach((xf, i) => {
        const id = +xf.getAttribute('numFmtId');
        const code = (custom[id] || '').replace(/"[^"]*"|\[[^\]]*\]/g, '');
        if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /[dmy]/i.test(code) && !/^[#0.,%]+$/.test(code)) dateStyles.add(i);
      });
    }
    const colIdx = (ref) => { const m = /^([A-Z]+)/.exec(ref || ''); if (!m) return 0; let n = 0; for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
    const grid = [];
    Array.from(sheet.getElementsByTagNameNS(S_NS, 'row')).forEach((row) => {
      const r = [];
      Array.from(row.getElementsByTagNameNS(S_NS, 'c')).forEach((c) => {
        const t = c.getAttribute('t');
        const vEl = c.getElementsByTagNameNS(S_NS, 'v')[0];
        let v = vEl ? vEl.textContent : '';
        if (t === 's') v = shared[+v] || '';
        else if (t === 'inlineStr') v = Array.from(c.getElementsByTagNameNS(S_NS, 't')).map((x) => x.textContent).join('');
        else if (t === 'b') v = v === '1' ? 'TRUE' : 'FALSE';
        else if (t !== 'str' && t !== 'e' && v !== '' && dateStyles.has(+c.getAttribute('s'))) {
          const d = new Date(Math.round((+v - 25569) * 86400000));
          if (!isNaN(d)) v = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
        }
        r[colIdx(c.getAttribute('r'))] = v;
      });
      grid.push(Array.from(r, (x) => (x == null ? '' : x)));
    });
    return tableToRecords(grid.filter((r) => r.some((c) => String(c).trim())));
  };

  LS.readSheetFile = async (file) => {
    if (/\.xlsx$/i.test(file.name)) return LS.readXlsx(await LS.readFile(file));
    if (/\.(csv|txt|tsv)$/i.test(file.name)) return LS.parseCsv(await LS.readFile(file, 'text'));
    if (/\.xls$/i.test(file.name)) throw new Error('Old Excel (.xls) files are not supported. In Excel choose File → Save As → Excel Workbook (.xlsx) or CSV.');
    throw new Error('Please choose an Excel (.xlsx) or CSV file.');
  };

  /* ---------------- custom letterhead upload ---------------- */
  async function ensurePdfJs() {
    await LS.loadScript('js/lib/pdf.min.js');
    await LS.loadScript('js/lib/pdf.worker.min.js'); // runs the PDF reader on the page itself (works when opened from a folder)
    const lib = window.pdfjsLib || window['pdfjs-dist/build/pdf'];
    lib.GlobalWorkerOptions.workerSrc = 'js/lib/pdf.worker.min.js';
    return lib;
  }

  function canvasToJpeg(canvas, q = 0.9) { return canvas.toDataURL('image/jpeg', q); }
  function thumbOf(canvas) {
    const t = document.createElement('canvas');
    const k = 420 / canvas.width;
    t.width = 420; t.height = Math.round(canvas.height * k);
    const ctx = t.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, t.width, t.height);
    return t.toDataURL('image/jpeg', 0.85);
  }

  /** Find the empty band between header and footer artwork → suggested margins in pt */
  LS.autoDetectMargins = (canvas, pageW, pageH) => {
    const w = 160, h = Math.round((canvas.height / canvas.width) * w);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d'); ctx.drawImage(canvas, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const ink = new Array(h).fill(false);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (Math.min(data[i], data[i + 1], data[i + 2]) < 200) { ink[y] = true; break; } }
    }
    const gapNeed = Math.round(h * 0.04);
    let top = 0, run = 0;
    for (let y = 0; y < h * 0.45; y++) { if (ink[y]) { top = y + 1; run = 0; } else if (++run >= gapNeed && top > 0) break; }
    let bot = h, run2 = 0;
    for (let y = h - 1; y > h * 0.55; y--) { if (ink[y]) { bot = y; run2 = 0; } else if (++run2 >= gapNeed && bot < h) break; }
    const k = pageH / h;
    const mm = LS.mm2pt;
    return {
      top: Math.max(mm(20), top * k + mm(8)),
      bottom: Math.max(mm(18), (h - bot) * k + mm(8)),
      left: mm(19), right: mm(19),
    };
  };

  LS.loadTemplateFile = async (file) => {
    const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
    const isImg = /\.(png|jpe?g)$/i.test(file.name) || /^image\/(png|jpeg)$/.test(file.type);
    if (!isPdf && !isImg) throw new Error('Please choose a PDF, PNG or JPG file.');
    const buf = await LS.readFile(file);
    let canvas, pageW = LS.A4.w, pageH = LS.A4.h, pages = 1, pdfBytes = null;
    if (isPdf) {
      const lib = await ensurePdfJs();
      const pdf = await lib.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
      pages = pdf.numPages;
      const page = await pdf.getPage(1);
      const vp1 = page.getViewport({ scale: 1 });
      pageW = vp1.width; pageH = vp1.height;
      const scale = Math.min(300 / 72, 3600 / Math.max(pageW, pageH));
      const vp = page.getViewport({ scale });
      canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      pdfBytes = new Uint8Array(buf.slice(0));
    } else {
      const url = await LS.readFile(file, 'dataurl');
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not read the image.')); i.src = url; });
      // A4 portrait at 300 dpi, image fills the page (cropped evenly if proportions differ slightly)
      canvas = document.createElement('canvas');
      canvas.width = 2480; canvas.height = 3508;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      const k = Math.max(canvas.width / img.width, canvas.height / img.height);
      const dw = img.width * k, dh = img.height * k;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
    }
    const margins = LS.autoDetectMargins(canvas, pageW, pageH);
    return {
      id: 'tpl-' + LS.uid(), name: file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim(), builtin: false,
      kind: isPdf ? 'pdf' : 'image', pageW, pageH, pages,
      bg: canvasToJpeg(canvas), bgMime: 'image/jpeg', thumb: thumbOf(canvas),
      pdfBytes, originalName: file.name, margins, hasSignature: false, lastPageBottom: null,
      overlays: [], zones: [], createdAt: new Date().toISOString(),
    };
  };
})(window.LS);
