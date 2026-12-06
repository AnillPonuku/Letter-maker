/* IECE Letter Studio — layout engine.
   One engine measures and places every line; the on-screen preview, the PDF and the Word page breaks
   all come from the same result, so what you see is what you export. Units: PDF points, origin top-left. */
(function (LS) {
  'use strict';

  LS.FAMILIES = {
    sans: { r: 'Helvetica', b: 'Helvetica-Bold', i: 'Helvetica-Oblique', bi: 'Helvetica-BoldOblique', css: "Arial, Helvetica, 'Liberation Sans', sans-serif", docx: 'Arial', label: 'Arial' },
    serif: { r: 'Times-Roman', b: 'Times-Bold', i: 'Times-Italic', bi: 'Times-BoldItalic', css: "'Times New Roman', Times, 'Liberation Serif', serif", docx: 'Times New Roman', label: 'Times New Roman' },
  };
  const ASC = 0.905, DESC = 0.212, SINGLE = 1.15; // Arial / Times "single" line metrics (as Word uses them)
  LS.LINE_SINGLE = SINGLE;
  LS.ASC = ASC; LS.DESC = DESC;
  const TAB = 36;
  // superscript / subscript: smaller text, raised or lowered (close to what Word does)
  const VA = { sup: { k: 0.65, dy: -0.33 }, sub: { k: 0.65, dy: 0.14 } };
  LS.VA = VA;

  /* ---------- glyph metrics (from the PDF standard fonts, no kerning — exactly what the PDF draws) ---------- */
  const embedders = {};
  const widthCache = {};
  function embedder(fontName) {
    if (!embedders[fontName]) embedders[fontName] = PDFLib.StandardFontEmbedder.for(fontName);
    return embedders[fontName];
  }
  const encCache = new Map();
  function encodable(ch) {
    if (encCache.has(ch)) return encCache.get(ch);
    let ok = true;
    try { embedder('Helvetica').encoding.encodeUnicodeCodePoint(ch.codePointAt(0)); } catch (e) { ok = false; }
    encCache.set(ch, ok);
    return ok;
  }
  function charWidth(fontName, ch) {
    const tbl = widthCache[fontName] || (widthCache[fontName] = new Map());
    let w = tbl.get(ch);
    if (w === undefined) {
      const e = embedder(fontName);
      try { w = e.font.getWidthOfGlyph(e.encoding.encodeUnicodeCodePoint(ch.codePointAt(0)).name) || 500; } catch (er) { w = 500; }
      tbl.set(ch, w);
    }
    return w;
  }
  function measurer(family, size) {
    const fam = LS.FAMILIES[family] || LS.FAMILIES.sans;
    return (text, st, va) => {
      const fn = fam[st] || fam.r;
      let w = 0;
      for (const ch of text) w += charWidth(fn, ch);
      return (w * size * (va && VA[va] ? VA[va].k : 1)) / 1000;
    };
  }

  /* ---------- characters the standard PDF fonts can't print ---------- */
  const SUBST = { '₹': 'Rs.', '‐': '-', '‑': '-', '‒': '-', '−': '-', '⁃': '-', '′': "'", '″': '"', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', '­': '', '●': '•', '▪': '•', '∙': '•', '✓': 'v', '✔': 'v', '·': '·' };
  LS.sanitizeText = (text, replaced) => {
    let out = '';
    for (const ch of text) {
      if (ch === '\t') { out += ch; continue; }
      if (SUBST[ch] !== undefined && !(ch === '·')) { out += SUBST[ch]; if (ch !== ' ' && ch !== '­' && replaced) replaced.set(ch, SUBST[ch]); continue; }
      if (encodable(ch)) { out += ch; continue; }
      out += '?';
      if (replaced) replaced.set(ch, '?');
    }
    return out;
  };
  function sanitizeRuns(runs, replaced) {
    return runs.map((r) => (r.br ? r : Object.assign({}, r, { text: LS.sanitizeText(r.text || '', replaced) })));
  }

  /* ---------- tokenising and line breaking ---------- */
  const stKey = (r, bold) => ((r.b || bold) && r.i ? 'bi' : (r.b || bold) ? 'b' : r.i ? 'i' : 'r');

  function tokenize(runs, bold) {
    const toks = [];
    let cur = null;
    for (const r of runs) {
      if (r.br) { cur = null; toks.push({ t: 'br' }); continue; }
      const st = stKey(r, bold);
      const va = r.va && VA[r.va] ? r.va : null;
      const parts = String(r.text || '').split(/(\t| +)/);
      for (const p of parts) {
        if (!p) continue;
        if (p === '\t') { cur = null; toks.push({ t: 'tab' }); }
        else if (p[0] === ' ') { cur = null; const last = toks[toks.length - 1]; if (!last || last.t !== 's') toks.push({ t: 's', st, u: r.u, hl: r.hl }); }
        else {
          if (!cur) { cur = { t: 'w', pieces: [] }; toks.push(cur); }
          cur.pieces.push({ text: p, st, u: !!r.u, hl: r.hl || null, va });
        }
      }
    }
    return toks;
  }

  /* Word squeezes justified lines: a word still goes on the line if the spaces can shrink by up to 25 % to make room,
     but not when only a short last word would stick out (overshoot over 0.355 × the word and its space), and never on
     the last line of a paragraph (it is not justified). Measured against Word 2013+ with Times New Roman and Arial. */
  const SQUEEZE = 0.25, SQUEEZE_WORD = 0.355;
  function breakRuns(runs, avail, M, bold, justify) {
    const lines = [];
    let items = [], x = 0, pending = null;
    const flush = (hard) => {
      while (items.length && items[items.length - 1].space) items.pop();
      const last = items[items.length - 1];
      lines.push({ items, width: last ? last.x + last.w : 0, hard });
      items = []; x = 0; pending = null;
    };
    const toks = tokenize(runs, bold);
    // is another word coming before the end of the paragraph or a line break?
    const moreAfter = new Array(toks.length).fill(false);
    for (let i = toks.length - 2, more = false; i >= 0; i--) {
      const nx = toks[i + 1];
      more = nx.t === 'br' ? false : nx.t === 'w' || nx.t === 'tab' ? true : more;
      moreAfter[i] = more;
    }
    const squeezes = (over, ww, sw, ti) => {
      if (!justify || !moreAfter[ti] || items.some((it) => it.tab)) return false;
      const spaces = items.reduce((s, it) => s + (it.space ? it.w : 0), 0) + sw;
      return over <= SQUEEZE * spaces + 0.01 && over <= SQUEEZE_WORD * (ww + sw) + 0.01;
    };
    toks.forEach((tk, ti) => {
      if (tk.t === 'br') { flush(true); return; }
      if (tk.t === 'tab') {
        pending = null;
        let nx = (Math.floor(x / TAB + 1e-6) + 1) * TAB;
        if (nx > avail + 0.01) { flush(false); nx = TAB; }
        items.push({ tab: true, text: '', st: 'r', x, w: nx - x });
        x = nx;
        return;
      }
      if (tk.t === 's') { if (items.length) pending = tk; return; }
      const pieces = tk.pieces.map((p) => Object.assign({}, p, { w: M(p.text, p.st, p.va) }));
      const ww = pieces.reduce((s, p) => s + p.w, 0);
      const sw = pending ? M(' ', pending.st) : 0;
      const over = x + sw + ww - avail;
      if (items.length && over > 0.01 && !squeezes(over, ww, sw, ti)) flush(false);
      if (items.length && pending) { items.push({ text: ' ', st: pending.st, u: !!pending.u, hl: pending.hl || null, x, w: sw, space: true }); x += sw; }
      pending = null;
      if (ww > avail + 0.01) {
        // a single word wider than the line: break it by characters
        for (const p of pieces) {
          let buf = '', bw = 0;
          for (const ch of p.text) {
            const cw = M(ch, p.st, p.va);
            if (x + bw + cw > avail + 0.01 && (buf || items.length)) {
              if (buf) { items.push(Object.assign({}, p, { text: buf, x, w: bw })); x += bw; }
              flush(false); buf = ''; bw = 0;
            }
            buf += ch; bw += cw;
          }
          if (buf) { items.push(Object.assign({}, p, { text: buf, x, w: bw })); x += bw; }
        }
        return;
      }
      for (const p of pieces) { items.push({ text: p.text, st: p.st, u: p.u, hl: p.hl, va: p.va, x, w: p.w }); x += p.w; }
    });
    flush(true);
    return lines;
  }

  const CLOSING_RE = /^(with\s+(kind|warm|best)\s+regards|kind\s+regards|warm\s+regards|best\s+regards|regards|yours\s+(sincerely|faithfully|truly)|sincerely|thanking\s+you|thanks\s+and\s+regards)/i;

  function runsText(runs) { return runs.map((r) => (r.br ? '\n' : r.text || '')).join(''); }

  // per-size line metrics
  function metrics(c, size) {
    const pitch = size * SINGLE * c.lineSpacing;
    return { size, pitch, baseOff: (pitch - (ASC + DESC) * size) / 2 + ASC * size, M: c.Mfor(size) };
  }

  /* contents page: one line per heading — "heading text ........ page" */
  function tocBoxes(b, bi, c) {
    const out = [];
    const hm = metrics(c, c.heads.heading);
    const titleW = hm.M('Contents', 'b');
    out.push({ kind: 'para', bi, lines: [{ items: [{ text: 'Contents', st: 'b', x: 0, w: titleW }], width: titleW, hard: true }], indent: 0, marker: null, align: 'center', list: false, keepWithNext: true, closing: false, size: hm.size, pitch: hm.pitch, baseOff: hm.baseOff, M: hm.M, spaceBefore: 0, toc: true });
    const m = metrics(c, c.size);
    const dotW = m.M('.', 'r');
    (c.tocEntries || []).forEach((e) => {
      const indent = e.level === 'sub' ? 18 : 0;
      const num = e.page ? String(e.page) : '';
      const nw = m.M(num, 'r');
      const maxText = c.W - indent - nw - 6 * dotW;
      let text = e.text, tw = m.M(text, 'r');
      if (tw > maxText) {
        while (text.length > 4 && m.M(text + '…', 'r') > maxText) text = text.slice(0, -1);
        text = text.replace(/\s+$/, '') + '…';
        tw = m.M(text, 'r');
      }
      const items = [{ text, st: 'r', x: indent, w: tw }];
      const gapL = indent + tw + dotW, gapR = c.W - nw - dotW;
      const n = Math.max(0, Math.floor((gapR - gapL) / dotW));
      if (n > 1) items.push({ text: '.'.repeat(n), st: 'r', x: gapR - n * dotW, w: n * dotW });
      if (num) items.push({ text: num, st: 'r', x: c.W - nw, w: nw });
      out.push({ kind: 'para', bi, lines: [{ items, width: c.W, hard: true }], indent: 0, marker: null, align: 'left', list: false, keepWithNext: false, closing: false, size: m.size, pitch: m.pitch, baseOff: m.baseOff, M: m.M, spaceBefore: 0, toc: true, tocLine: true });
    });
    return out;
  }

  function measureBlocks(blocks, c) {
    const boxes = [];
    blocks.forEach((b, bi) => {
      if (b.type === 'pagebreak') { boxes.push({ kind: 'pagebreak', bi }); return; }
      if (b.type === 'table') { boxes.push(measureTable(b, c, bi)); return; }
      if (b.type === 'toc') { boxes.push(...tocBoxes(b, bi, c)); return; }
      if (b.type === 'img') {
        let w = Math.min(b.w || 300, c.W), h = w * (b.ratio || 0.75);
        if (h > c.maxImgH) { w *= c.maxImgH / h; h = c.maxImgH; }
        const x = b.align === 'center' ? (c.W - w) / 2 : b.align === 'right' ? c.W - w : 0;
        // a picture line is exactly as tall as the picture (as Word lays it out)
        boxes.push({ kind: 'img', bi, w, h, x, src: b.src, extra: 0 });
        return;
      }
      const text = runsText(b.runs);
      if (!text.replace(/[\s\t]/g, '')) { boxes.push({ kind: 'blank', bi }); return; }
      const hs = b.hs && c.heads[b.hs] ? b.hs : null;
      const m = metrics(c, hs ? c.heads[hs] : c.size);
      let indent = 0, marker = null;
      if (b.list) {
        const lv = b.level || 0;
        indent = 24 + lv * 18;
        const mt = b.list === 'ol' ? `${b.num || 1}.` : lv % 2 ? '-' : '•';
        const mw = m.M(mt, 'r');
        marker = { text: mt, st: 'r', w: mw, x: b.list === 'ol' ? indent - 6 - mw : indent - 18 }; // bullets sit where Word puts them
      }
      const lines = breakRuns(b.runs, c.W - indent, m.M, !!hs, b.align === 'justify');
      const trimmed = text.trim();
      const allBold = !!hs || b.runs.every((r) => r.br || !String(r.text || '').trim() || r.b);
      boxes.push({
        kind: 'para', bi, lines, indent, marker, align: b.align || 'left', list: !!b.list, hs,
        keepWithNext: !!hs || (allBold && lines.length <= 2) || /:$/.test(trimmed),
        closing: CLOSING_RE.test(trimmed),
        size: m.size, pitch: m.pitch, baseOff: m.baseOff, M: m.M,
        spaceBefore: hs && hs !== 'title' ? Math.round(m.size * 0.5) : 0,
      });
    });
    // keep the line before a closing ("With kind regards") together with it
    for (let i = 1; i < boxes.length; i++) {
      if (boxes[i].closing) {
        for (let j = i - 1; j >= 0; j--) { if (boxes[j].kind === 'para') { boxes[j].keepWithNext = true; break; } if (boxes[j].kind !== 'blank') break; }
      }
    }
    // spacing after each box
    boxes.forEach((bx, i) => {
      const nx = boxes[i + 1];
      if (bx.kind === 'blank') bx.spaceAfter = 0;
      else if (bx.list && nx && nx.list) bx.spaceAfter = Math.min(c.paraSpacing, Math.max(2, c.paraSpacing * 0.35));
      else if (bx.tocLine && nx && nx.tocLine) bx.spaceAfter = Math.min(c.paraSpacing, 4);
      else bx.spaceAfter = c.paraSpacing;
    });
    // never let trailing blank lines create an extra page
    while (boxes.length && boxes[boxes.length - 1].kind === 'blank') boxes.pop();
    return boxes;
  }

  function measureTable(b, c, bi) {
    const pad = 5, padY = 3;
    const M = c.Mfor(c.size);
    const n = Math.max(1, ...b.rows.map((r) => r.length));
    const nat = new Array(n).fill(2 * pad), minw = new Array(n).fill(2 * pad + 12);
    b.rows.forEach((r) => r.forEach((cell, j) => {
      breakRuns(cell.runs, 1e6, M).forEach((l) => { nat[j] = Math.max(nat[j], l.width + 2 * pad); });
      tokenize(cell.runs).forEach((t) => { if (t.t === 'w') minw[j] = Math.max(minw[j], t.pieces.reduce((s, p) => s + M(p.text, p.st, p.va), 0) + 2 * pad); });
    }));
    const W = c.W;
    const tot = nat.reduce((a, v) => a + v, 0);
    let widths;
    if (tot <= W) widths = nat.map((v) => v + ((W - tot) * v) / tot);
    else {
      const mt = minw.reduce((a, v) => a + v, 0);
      if (mt >= W) widths = minw.map((v) => (v * W) / mt);
      else {
        const ex = nat.map((v, j) => Math.max(0, v - minw[j]));
        const se = ex.reduce((a, v) => a + v, 0) || 1;
        widths = minw.map((v, j) => v + ((W - mt) * ex[j]) / se);
      }
    }
    const rows = b.rows.map((r) => {
      let x = 0;
      const cells = widths.map((w, j) => {
        const cell = r[j] || { runs: [] };
        const lines = breakRuns(cell.runs, w - 2 * pad, M);
        const o = { x, w, lines };
        x += w;
        return o;
      });
      const h = Math.max(1, ...cells.map((cc) => cc.lines.length)) * c.pitch + 2 * padY;
      return { cells, h };
    });
    return { kind: 'table', bi, rows, widths, pad, padY, borders: b.borders !== false };
  }

  /* ---------- placing lines ---------- */
  function lineSegs(line, align, x0, avail, M) {
    let off = 0, extra = 0;
    const hasTab = line.items.some((i) => i.tab);
    const a = hasTab ? 'left' : align;
    if (a === 'center') off = (avail - line.width) / 2;
    else if (a === 'right') off = avail - line.width;
    else if (a === 'justify' && !line.hard) {
      const n = line.items.filter((i) => i.space).length;
      if (n) extra = (avail - line.width) / n; // negative when Word would squeeze the line
    }
    const segs = [];
    let shift = 0;
    for (const it of line.items) {
      if (it.tab) continue;
      const ax = x0 + off + it.x + shift;
      if (it.space) shift += extra;
      const va = it.va || null;
      const last = segs[segs.length - 1];
      if (last && last.st === it.st && last.u === !!it.u && last.hl === (it.hl || null) && last.va === va && Math.abs(last.x + last.w - ax) < 0.01) {
        last.text += it.text; last.w += it.w;
      } else segs.push({ text: it.text, st: it.st, u: !!it.u, hl: it.hl || null, va, x: ax, w: it.w });
    }
    segs.forEach((s) => {
      const trail = s.text.length - s.text.replace(/ +$/, '').length;
      s.uw = s.w - trail * M(' ', s.st, s.va);
    });
    return segs;
  }

  function paginate(boxes, c, limits) {
    const pages = [];
    let page, y, prevGap;
    const bottomFor = (pi) => Math.min(c.bottomFor(pi), limits[pi] != null ? limits[pi] : Infinity);
    const newPage = (forced) => {
      if (page) page.endY = y;
      const index = pages.length;
      page = { items: [], index, firstBlock: null, firstIsCont: false, forced: !!forced, top: c.topFor(index), bottom: c.bottomFor(index) };
      pages.push(page); y = page.top; prevGap = 0;
    };
    const empty = () => page.items.length === 0 && y === page.top;
    const mark = (bi, cont) => { if (page.firstBlock == null) { page.firstBlock = bi; page.firstIsCont = !!cont; } };
    const tm = metrics(c, c.size); // table text
    newPage();

    const placeLines = (box, from, to, gap) => {
      y += gap;
      for (let k = from; k < to; k++) {
        const ln = box.lines[k];
        const base = y + box.baseOff;
        const x0 = c.left + box.indent;
        const segs = lineSegs(ln, box.align, x0, c.W - box.indent, box.M);
        if (k === 0 && box.marker) segs.unshift({ text: box.marker.text, st: 'r', u: false, hl: null, va: null, x: c.left + box.marker.x, w: box.marker.w, uw: 0, mk: true });
        page.items.push({ t: 'line', y: base, top: y, h: box.pitch, size: box.size, segs, bi: box.bi, toc: !!box.toc });
        y += box.pitch;
      }
    };

    for (let i = 0; i < boxes.length; i++) {
      if (pages.length > 200) break; // safety
      const box = boxes[i];
      if (box.kind === 'pagebreak') { if (!empty()) newPage(true); else page.forced = page.index > 0 || page.forced; continue; }
      if (box.kind === 'blank') {
        if (empty() && page.index > 0) continue;
        const gap = empty() ? 0 : prevGap;
        if (y + gap + c.blankH > bottomFor(page.index) + 0.01) { newPage(); continue; }
        mark(box.bi);
        y += gap + c.blankH; prevGap = 0;
        page.items.push({ t: 'blank', top: y - c.blankH, h: c.blankH, bi: box.bi });
        continue;
      }
      if (box.kind === 'img') {
        let gap = empty() ? 0 : prevGap;
        if (y + gap + box.h + box.extra > bottomFor(page.index) + 0.01 && !empty()) { newPage(); gap = 0; }
        mark(box.bi);
        page.items.push({ t: 'img', x: c.left + box.x, y: y + gap, w: box.w, h: box.h, src: box.src, bi: box.bi });
        y += gap + box.h + box.extra;
        prevGap = c.paraSpacing;
        continue;
      }
      if (box.kind === 'table') {
        let gap = empty() ? 0 : prevGap;
        box.rows.forEach((row, ri) => {
          if (y + gap + row.h > bottomFor(page.index) + 0.01 && !empty()) { newPage(); gap = 0; }
          mark(box.bi, ri > 0);
          const top = y + gap;
          const x0 = c.left;
          const xr = x0 + box.widths.reduce((a, v) => a + v, 0);
          if (box.borders) {
            page.items.push({ t: 'rule', x1: x0, y1: top, x2: xr, y2: top });
            page.items.push({ t: 'rule', x1: x0, y1: top + row.h, x2: xr, y2: top + row.h });
            page.items.push({ t: 'rule', x1: x0, y1: top, x2: x0, y2: top + row.h });
          }
          let cx = x0;
          row.cells.forEach((cell) => {
            cx += cell.w;
            if (box.borders) page.items.push({ t: 'rule', x1: cx, y1: top, x2: cx, y2: top + row.h });
            cell.lines.forEach((ln, k) => {
              const lt = top + box.padY + k * c.pitch;
              const segs = lineSegs(ln, 'left', x0 + cell.x + box.pad, cell.w - 2 * box.pad, tm.M);
              page.items.push({ t: 'line', y: lt + tm.baseOff, top: lt, h: c.pitch, size: c.size, segs, bi: box.bi, row: ri });
            });
          });
          if (!box.borders) page.items.push({ t: 'cell', top, h: row.h, bi: box.bi, row: ri });
          y = top + row.h; gap = 0;
        });
        prevGap = c.paraSpacing;
        continue;
      }
      // paragraph
      const L = box.lines.length;
      let start = 0;
      let guard = 0;
      while (start < L && guard++ < 400) {
        const bottom = bottomFor(page.index);
        const isEmpty = empty();
        // Word uses the larger of "space after" (previous paragraph) and "space before" (this one), not both
        const gap = isEmpty ? 0 : start === 0 ? Math.max(prevGap, box.spaceBefore || 0) : prevGap;
        const avail = bottom - (y + gap);
        const fitN = Math.floor((avail + 0.01) / box.pitch);
        const remaining = L - start;
        let kwn = 0;
        if (start === 0 && box.keepWithNext) {
          const nx = boxes.slice(i + 1).find((b) => b.kind !== 'blank');
          if (nx && nx.kind === 'para') kwn = Math.max(box.spaceAfter, nx.spaceBefore || 0) + nx.pitch * Math.min(2, nx.lines.length);
          else if (nx && nx.kind === 'table') kwn = box.spaceAfter + nx.rows[0].h;
          else if (nx && nx.kind === 'img') kwn = box.spaceAfter + nx.h + nx.extra;
        }
        if (remaining <= fitN && (kwn === 0 || remaining * box.pitch + kwn <= avail + 0.01 || isEmpty)) {
          mark(box.bi, start > 0);
          placeLines(box, start, L, gap);
          start = L;
          break;
        }
        if (isEmpty) {
          let n = Math.max(1, Math.min(fitN, remaining));
          if (remaining - n === 1 && n > 2) n -= 1;
          mark(box.bi, start > 0);
          placeLines(box, start, start + n, 0);
          start += n;
          if (start < L) newPage();
          continue;
        }
        if (start === 0 && (remaining <= 3 || box.keepWithNext)) { newPage(); continue; }
        let n = Math.min(fitN, remaining);
        if (remaining - n < 2) n = remaining - 2;
        if (n < 2) { newPage(); continue; }
        mark(box.bi, start > 0);
        placeLines(box, start, start + n, gap);
        start += n;
        newPage();
      }
      prevGap = box.spaceAfter;
    }
    page.endY = y;
    // the last page's real content end (ignore trailing blank lines)
    pages.forEach((p) => {
      let end = p.top;
      p.items.forEach((it) => {
        if (it.t === 'line' || it.t === 'cell') end = Math.max(end, it.top + it.h);
        if (it.t === 'rule') end = Math.max(end, it.y2);
        if (it.t === 'img') end = Math.max(end, it.y + it.h);
      });
      p.contentEnd = end;
    });
    // drop an empty trailing page (can happen after a forced break at the very end)
    while (pages.length > 1 && !pages[pages.length - 1].items.length) pages.pop();
    return pages;
  }

  // which page each heading lands on (for the contents page)
  function headingPages(blocks, pages) {
    const first = {};
    pages.forEach((p, pi) => p.items.forEach((it) => { if (it.t === 'line' && !it.toc && first[it.bi] == null) first[it.bi] = pi + 1; }));
    return blocks.map((b, bi) => (b.type === 'p' && (b.hs === 'heading' || b.hs === 'sub') ? { text: runsText(b.runs).replace(/\s+/g, ' ').trim(), level: b.hs, page: first[bi] || 0, bi } : null)).filter((e) => e && e.text);
  }

  function layoutPass(blocks, s, frame) {
    const pitch = s.size * SINGLE * s.lineSpacing;
    const mcache = {};
    const k = s.size / (s.baseSize || s.size);
    const heads = {};
    Object.entries(s.heads || {}).forEach(([key, v]) => { heads[key] = Math.round(v * k * 2) / 2; });
    const c = {
      family: s.family, Mfor: (size) => mcache[size] || (mcache[size] = measurer(s.family, size)),
      M: measurer(s.family, s.size), size: s.size, pitch, lineSpacing: s.lineSpacing, paraSpacing: s.paraSpacing, heads,
      blankH: pitch * (s.blankScale == null ? 1 : s.blankScale), // height of an empty line
      topFor: frame.topFor, bottomFor: frame.bottomFor, left: frame.left, W: frame.W, maxImgH: frame.maxImgH,
    };
    const hasToc = blocks.some((b) => b.type === 'toc');
    if (hasToc) c.tocEntries = headingPages(blocks, []);
    let boxes = measureBlocks(blocks, c);
    const limits = {};
    let pages = paginate(boxes, c, limits);
    if (hasToc) {
      // second pass with the real page numbers (each contents line is one line, so pages do not move)
      c.tocEntries = headingPages(blocks, pages);
      boxes = measureBlocks(blocks, c);
      pages = paginate(boxes, c, limits);
    }
    // the last page may have less room: the signature & stamp, or a footer printed on the last page only.
    // Text that does not fit there moves to a new page (which then is the last page).
    const lastLimit = (pi) => Math.min(frame.sigTop != null ? frame.sigTop : Infinity, frame.lastBottom(pi));
    for (let k2 = 0; k2 < 6; k2++) {
      const last = pages.length - 1;
      const lim = lastLimit(last);
      if (lim >= c.bottomFor(last) - 0.01 || pages[last].contentEnd <= lim + 0.01) break;
      if (limits[last] != null && limits[last] <= lim + 0.01) break; // one item taller than the room: nothing more to do
      limits[last] = lim;
      pages = paginate(boxes, c, limits);
    }
    if (hasToc && Object.keys(limits).length) {
      c.tocEntries = headingPages(blocks, pages);
      boxes = measureBlocks(blocks, c);
      pages = paginate(boxes, c, limits);
    }
    const tableWidths = {};
    boxes.forEach((b) => { if (b.kind === 'table') tableWidths[b.bi] = b.widths; });
    return { pages, pitch, limits, tableWidths, heads, toc: hasToc ? c.tocEntries : null };
  }

  /* what is printed on page pi (0-based); last = index of the last page (leave it out while the page count is not known yet:
     then no page counts as the last one) */
  const onPage = (opt, pi, last) => opt === 'all' || (opt === 'first' && pi === 0) || (opt === 'rest' && pi > 0)
    || (opt === 'last' && pi === last) || (opt === 'firstlast' && (pi === 0 || pi === last));
  LS.pageDeco = (page, pi, last) => {
    const header = onPage(page.header, pi, last);
    return { header, footer: onPage(page.footer, pi, last), wm: onPage(page.wm, pi, last), logo: pi === 0 && !!page.logo && !header, number: page.numbers !== 'none' && !(page.numSkipFirst && pi === 0) };
  };
  LS.sameDeco = (a, b) => ['header', 'footer', 'wm', 'logo', 'number'].every((k) => a[k] === b[k]);

  /** Lay out a whole letter or document.
   *  args: {blocks (already resolved), style, template, overlaysOn}
   *  returns {pages, eff (style actually used), frame, adjustments[], replaced(Map), fitFailed, page (design), …} */
  LS.layoutDocument = ({ blocks, style, template, overlaysOn }) => {
    const pageW = template.pageW, pageH = template.pageH;
    const m = style.margins
      ? { top: LS.mm2pt(style.margins.top), bottom: LS.mm2pt(style.margins.bottom), left: LS.mm2pt(style.margins.left), right: LS.mm2pt(style.margins.right) }
      : template.margins;
    const pg = Object.assign({}, LS.DEFAULT_PAGE, style.page || {});
    const active = (template.overlays || []).filter((o) => overlaysOn && overlaysOn[o.id]);
    let sigTop = null;
    if (active.length) sigTop = Math.min(...active.map((o) => o.y)) - (template.signGap || 10);
    else if (template.lastPageBottom) sigTop = pageH - template.lastPageBottom;

    // page numbers: just below the text area when the footer artwork is printed, otherwise near the page edge
    const NUM_SIZE = 10;
    const numY = (d) => (d.footer ? pageH - m.bottom + 18 : pageH - LS.mm2pt(12));
    const coverTop = LS.COVER_LOGO_BOX.y + LS.COVER_LOGO_BOX.h + 4;
    // text area of a page from what is printed on it
    const topOf = (d) => (d.header ? m.top : Math.max(LS.mm2pt(pg.topPlain), d.logo ? coverTop : 0));
    const bottomOf = (d) => {
      let b = d.footer ? pageH - m.bottom : pageH - LS.mm2pt(pg.bottomPlain);
      if (d.number && !d.footer) b = Math.min(b, numY(d) - NUM_SIZE - 8);
      return b;
    };
    // while paginating no page is known to be the last; lastBottom = the bottom of page pi if it turns out to be the last page
    const topFor = (pi) => topOf(LS.pageDeco(pg, pi));
    const bottomFor = (pi) => bottomOf(LS.pageDeco(pg, pi));
    const lastBottom = (pi) => bottomOf(LS.pageDeco(pg, pi, pi));
    const W = pageW - m.left - m.right;
    const maxImgH = 0.9 * Math.min(bottomFor(0) - topFor(0), bottomFor(1) - topFor(1), lastBottom(0) - topFor(0), lastBottom(1) - topFor(1));
    const frame = { top: topFor(0), bottom: bottomFor(0), left: m.left, right: m.right, W, sigTop, pageW, pageH, margins: m, topFor, bottomFor, lastBottom, topOf, bottomOf, maxImgH };

    const replaced = new Map();
    const clean = blocks.map((b) => {
      if (b.type === 'p') return Object.assign({}, b, { runs: sanitizeRuns(b.runs, replaced) });
      if (b.type === 'table') return Object.assign({}, b, { rows: b.rows.map((r) => r.map((cc) => ({ runs: sanitizeRuns(cc.runs, replaced) }))) });
      return b;
    });

    const heads = Object.assign({}, LS.DEFAULT_STYLE.heads, style.heads || {});
    let eff = { family: style.family, size: style.size, lineSpacing: style.lineSpacing, paraSpacing: style.paraSpacing, blankScale: 1, heads, baseSize: style.size };
    let res = layoutPass(clean, eff, frame);
    const adjustments = [];
    let fitFailed = false;
    if (style.fitOnePage && res.pages.length === 2) {
      // order: paragraph gaps → empty lines → line spacing → text size (text size last, and never below minSize)
      const minPS = Math.min(style.paraSpacing, Math.max(4, Math.round(style.paraSpacing * 0.4)));
      const hasBlank = clean.some((b) => b.type === 'p' && !b.runs.some((r) => String(r.text || '').trim()));
      const minBS = hasBlank ? 0.5 : 1;
      const minSize = Math.min(style.size, style.minSize || 11);
      const tries = [];
      for (let ps = style.paraSpacing - 1; ps >= minPS; ps -= 1) tries.push({ paraSpacing: ps });
      if (hasBlank) for (let bs = 0.9; bs >= minBS - 1e-9; bs -= 0.1) tries.push({ paraSpacing: minPS, blankScale: Math.round(bs * 10) / 10 });
      for (let ls = style.lineSpacing - 0.02; ls >= 0.999; ls -= 0.02) tries.push({ paraSpacing: minPS, blankScale: minBS, lineSpacing: Math.round(ls * 100) / 100 });
      for (let sz = style.size - 0.5; sz >= minSize - 1e-9; sz -= 0.5) tries.push({ paraSpacing: minPS, blankScale: minBS, lineSpacing: Math.min(1, style.lineSpacing), size: sz });
      let found = null;
      for (const t of tries) {
        const e2 = Object.assign({}, eff, t);
        const r2 = layoutPass(clean, e2, frame);
        if (r2.pages.length === 1) { found = { e2, r2 }; break; }
      }
      if (found) {
        if (found.e2.paraSpacing !== eff.paraSpacing) adjustments.push(`paragraph spacing ${eff.paraSpacing} → ${found.e2.paraSpacing} pt`);
        if (found.e2.blankScale !== eff.blankScale) adjustments.push(`empty lines ${Math.round(found.e2.blankScale * 100)}% high`);
        if (found.e2.lineSpacing !== eff.lineSpacing) adjustments.push(`line spacing ${eff.lineSpacing} → ${found.e2.lineSpacing}`);
        if (found.e2.size !== eff.size) adjustments.push(`font size ${eff.size} → ${found.e2.size} pt`);
        eff = found.e2; res = found.r2;
      } else fitFailed = true;
    }
    eff.headSizes = res.heads;

    // what is printed on each page, and the page numbers
    const n = res.pages.length;
    res.pages.forEach((p, pi) => {
      p.deco = LS.pageDeco(pg, pi, n - 1);
      p.top = topOf(p.deco);
      p.bottom = bottomOf(p.deco);
      if (p.deco.number) {
        const right = pg.numbers === 'br';
        p.number = { text: LS.numberText(pg.numFormat, pi + 1, n), y: numY(p.deco), x: right ? m.left + W : m.left + W / 2, align: right ? 'right' : 'center', size: NUM_SIZE };
        const Mn = measurer(style.family, NUM_SIZE);
        p.number.w = Mn(LS.sanitizeText(p.number.text), 'r');
      }
    });
    return { pages: res.pages, pitch: res.pitch, eff, frame, adjustments, replaced, fitFailed, pageW, pageH, activeOverlays: active, limits: res.limits, tableWidths: res.tableWidths, page: pg, toc: res.toc, numSize: NUM_SIZE, numYFor: numY };
  };

  /* the letterhead pieces to print on one page, top to bottom: bands of the letterhead image (y0–y1), the clear watermark, the cover logo */
  LS.pageLayers = (tpl, deco, page) => {
    const H = tpl.pageH, W = tpl.pageW;
    const bands = LS.templateBands(tpl);
    const faint = page.wmLook !== 'clear';
    const parts = [];
    if (deco.header) parts.push([0, bands.header]);
    if (deco.wm && faint) parts.push([bands.header, bands.footer]);
    if (deco.footer) parts.push([bands.footer, H]);
    const out = [];
    parts.forEach(([a, b]) => { const last = out[out.length - 1]; if (last && Math.abs(last.y1 - a) < 0.01) last.y1 = b; else out.push({ kind: 'bg', y0: a, y1: b }); });
    if (deco.wm && !faint) {
      const bw = LS.WATERMARK_BOX;
      out.push({ kind: 'wm', x: (W - bw.w) / 2, y: (H - bw.h) / 2, w: bw.w, h: bw.h });
    }
    if (deco.logo) {
      const lb = LS.COVER_LOGO_BOX;
      out.push({ kind: 'logo', x: (W - lb.w) / 2, y: lb.y, w: lb.w, h: lb.h });
    }
    return out;
  };

  LS.lineBox = (it) => {
    const segs = it.segs.filter((s) => s.text.trim());
    if (!segs.length) return null;
    const size = it.size;
    const x1 = Math.min(...segs.map((s) => s.x));
    const x2 = Math.max(...segs.map((s) => s.x + s.uw));
    return { x1, x2, y1: it.y - ASC * size, y2: it.y + DESC * size };
  };
  LS.measureText = (text, st, family, size) => measurer(family, size)(text, st);
})(window.LS);
