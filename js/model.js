/* IECE Letter Studio — document model: editor HTML <-> blocks, field substitution, smart formatting */
(function (LS) {
  'use strict';

  const BLOCK = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'TABLE', 'BLOCKQUOTE', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'CENTER', 'PRE', 'ADDRESS', 'HR', 'FORM', 'FIGURE', 'DL', 'DT', 'DD']);
  const SKIP = new Set(['SCRIPT', 'STYLE', 'META', 'TITLE', 'LINK', 'NOSCRIPT', 'TEMPLATE', 'XML', 'O:P', 'HEAD']);
  const CONTAINER = new Set(['DIV', 'BLOCKQUOTE', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'CENTER', 'FORM', 'FIGURE', 'DL']);

  const sameFmt = (a, b) => !!a.b === !!b.b && !!a.i === !!b.i && !!a.u === !!b.u && (a.va || null) === (b.va || null);
  const newPara = (align) => ({ type: 'p', align: align || 'left', runs: [] });
  const HEAD = { H1: 'title', H2: 'heading', H3: 'sub', H4: 'sub', H5: 'sub', H6: 'sub' };
  const HEAD_TAG = { title: 'h1', heading: 'h2', sub: 'h3' };
  LS.HEAD_TAG = HEAD_TAG;
  const TEXT_W = 481; // pt — typical text width, used to show pictures at the right size in the editor

  /* a picture in the editor: <img src="data:…" data-wpt="width in pt" data-ratio="height ÷ width"> */
  function imgRun(el) {
    const src = el.getAttribute('src') || '';
    if (!/^data:image\/(png|jpe?g|gif|webp|bmp)/i.test(src)) return null;
    let w = parseFloat(el.dataset ? el.dataset.wpt : '') || 0;
    let ratio = parseFloat(el.dataset ? el.dataset.ratio : '') || 0;
    const aw = parseFloat(el.getAttribute('width')), ah = parseFloat(el.getAttribute('height'));
    if (!w && aw) w = aw * 0.75;
    if (!ratio && aw && ah) ratio = ah / aw;
    if (!ratio && el.naturalWidth) ratio = el.naturalHeight / el.naturalWidth;
    return { img: { src, w: Math.max(20, Math.min(w || 300, 800)), ratio: ratio || 0.75 } };
  }
  LS.imgHtml = (im, align) => `<p class="pic"${align && align !== 'left' ? ` style="text-align:${align}"` : ''}><img src="${im.src}" data-wpt="${LS.round(im.w, 1)}" data-ratio="${LS.round(im.ratio, 4)}" style="width:${Math.min(100, LS.round((im.w / TEXT_W) * 100, 1))}%" alt=""></p>`;
  // a paragraph that holds pictures becomes: text before · picture · text after
  function splitImgs(p) {
    if (!p.runs.some((r) => r.img)) return [p];
    const out = [];
    let cur = [];
    const flush = () => {
      while (cur.length && cur[0].br) cur.shift();
      while (cur.length && cur[cur.length - 1].br) cur.pop();
      if (cur.some((r) => r.field || String(r.text || '').trim())) out.push(Object.assign({}, p, { runs: cur }));
      cur = [];
    };
    p.runs.forEach((r) => {
      if (r.img) { flush(); out.push({ type: 'img', src: r.img.src, w: r.img.w, ratio: r.img.ratio, align: p.align || 'left' }); }
      else cur.push(r);
    });
    flush();
    return out;
  }
  LS.splitImgs = splitImgs;

  function alignOf(el) {
    if (!el || el.nodeType !== 1) return null;
    let a = (el.style && el.style.textAlign) || el.getAttribute('align') || '';
    if (el.tagName === 'CENTER') a = 'center';
    a = a.toLowerCase();
    if (a === 'center' || a === '-webkit-center') return 'center';
    if (a === 'right' || a === 'end' || a === '-webkit-right') return 'right';
    if (a === 'justify') return 'justify';
    if (a === 'left' || a === 'start' || a === '-webkit-left') return 'left';
    return null;
  }

  function fmtOf(el, fmt) {
    const f = { b: fmt.b, i: fmt.i, u: fmt.u, va: fmt.va || null };
    const t = el.tagName;
    // headings are bold through their paragraph style, so the text itself is not marked bold
    if (t === 'B' || t === 'STRONG' || t === 'TH') f.b = true;
    if (t === 'I' || t === 'EM' || t === 'CITE' || t === 'VAR' || t === 'DFN') f.i = true;
    if (t === 'U' || t === 'INS') f.u = true;
    if (t === 'SUP') f.va = 'sup';
    if (t === 'SUB') f.va = 'sub';
    const st = el.style;
    if (st) {
      const fw = st.fontWeight;
      if (fw) { if (fw === 'bold' || fw === 'bolder' || +fw >= 600) f.b = true; else if (fw === 'normal' || +fw <= 500) f.b = false; }
      if (st.fontStyle === 'italic' || st.fontStyle === 'oblique') f.i = true; else if (st.fontStyle === 'normal') f.i = false;
      const td = st.textDecorationLine || st.textDecoration || '';
      if (/underline/.test(td)) f.u = true; else if (td === 'none') f.u = false;
      const va = st.verticalAlign;
      if (va === 'super') f.va = 'sup'; else if (va === 'sub') f.va = 'sub';
    }
    return f;
  }

  function inline(node, fmt, runs, notes) {
    if (node.nodeType === 3) {
      const t = node.nodeValue.replace(/[\r\n]+/g, ' ').replace(/[​‌‍﻿]/g, '').replace(/ /g, ' ');
      if (t) runs.push(fmt.va ? { text: t, b: !!fmt.b, i: !!fmt.i, u: !!fmt.u, va: fmt.va } : { text: t, b: !!fmt.b, i: !!fmt.i, u: !!fmt.u });
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toUpperCase();
    if (SKIP.has(tag)) return;
    if (tag === 'BR') { runs.push({ br: true }); return; }
    if (tag === 'IMG' && !(notes && notes.dropImages)) {
      const r = imgRun(node);
      if (r) { runs.push(r); return; }
    }
    if (tag === 'IMG' || tag === 'SVG' || tag === 'CANVAS' || tag === 'VIDEO' || tag === 'IFRAME' || tag === 'OBJECT') { if (notes) notes.images = (notes.images || 0) + 1; return; }
    if (node.classList && node.classList.contains('chip') && node.dataset.f) {
      const f = fmtOf(node, fmt);
      runs.push({ field: node.dataset.f, b: !!f.b, i: !!f.i, u: !!f.u, va: f.va || undefined });
      return;
    }
    // Word's pasted list markers
    const style = node.getAttribute && (node.getAttribute('style') || '');
    if (/mso-list:\s*ignore/i.test(style)) { if (notes) notes.listMarker = true; return; }
    const f = fmtOf(node, fmt);
    const isBlock = BLOCK.has(tag);
    if (isBlock && runs.length && !runs[runs.length - 1].br) runs.push({ br: true });
    node.childNodes.forEach((c) => inline(c, f, runs, notes));
    if (isBlock && runs.length && !runs[runs.length - 1].br) runs.push({ br: true });
  }

  function finishRuns(runs) {
    // merge neighbours with the same formatting
    const out = [];
    for (const r of runs) {
      const last = out[out.length - 1];
      if (last && !last.br && !r.br && !last.field && !r.field && !last.img && !r.img && sameFmt(last, r)) last.text += r.text;
      else out.push(Object.assign({}, r));
    }
    // a single trailing <br> is not displayed by browsers — drop it
    if (out.length && out[out.length - 1].br) out.pop();
    return out;
  }

  function hasBlockChild(el) {
    for (const c of el.childNodes) if (c.nodeType === 1 && BLOCK.has(c.tagName)) return true;
    return false;
  }

  function listBlocks(listEl, level, out, notes) {
    const type = listEl.tagName === 'OL' ? 'ol' : 'ul';
    let n = parseInt(listEl.getAttribute('start') || '1', 10) || 1;
    for (const li of listEl.children) {
      if (li.tagName === 'UL' || li.tagName === 'OL') { listBlocks(li, level + 1, out, notes); continue; }
      const p = { type: 'p', align: alignOf(li) || 'left', runs: [], list: type, level, num: n++ };
      const nested = [];
      li.childNodes.forEach((c) => {
        if (c.nodeType === 1 && (c.tagName === 'UL' || c.tagName === 'OL')) nested.push(c);
        else inline(c, {}, p.runs, notes);
      });
      p.runs = finishRuns(dropImgs(p.runs, notes));
      out.push(p);
      nested.forEach((nl) => listBlocks(nl, level + 1, out, notes));
    }
  }

  // pictures are not supported inside lists and table cells
  function dropImgs(runs, notes) {
    if (!runs.some((r) => r.img)) return runs;
    if (notes) notes.images = (notes.images || 0) + runs.filter((r) => r.img).length;
    return runs.filter((r) => !r.img);
  }

  function tableBlock(tbl, notes) {
    const rows = [];
    // "nb" = no lines (layout tables, e.g. two columns of text)
    const borders = !(tbl.classList && tbl.classList.contains('nb'));
    for (const tr of tbl.rows || []) {
      const row = [];
      for (const td of tr.cells) {
        const tmp = [];
        walk(td, tmp, {}, notes);
        const runs = [];
        tmp.forEach((b, i) => {
          if (b.type === 'img') { if (notes) notes.images = (notes.images || 0) + 1; return; }
          if (i && runs.length) runs.push({ br: true });
          if (b.runs) runs.push(...b.runs);
          else if (b.type === 'table') b.rows.forEach((r) => r.forEach((c) => { if (runs.length) runs.push({ br: true }); runs.push(...c.runs); }));
        });
        if (td.tagName === 'TH') runs.forEach((r) => { if (!r.br) r.b = true; });
        row.push({ runs: finishRuns(runs) });
        if ((td.colSpan || 1) > 1) { for (let k = 1; k < td.colSpan; k++) row.push({ runs: [] }); if (notes) notes.merged = true; }
      }
      if (row.length) rows.push(row);
    }
    const cols = Math.max(0, ...rows.map((r) => r.length));
    rows.forEach((r) => { while (r.length < cols) r.push({ runs: [] }); });
    return borders ? { type: 'table', rows } : { type: 'table', rows, borders: false };
  }

  function walk(container, out, inh, notes) {
    let implicit = null;
    const flush = () => {
      if (!implicit) return;
      implicit.runs = finishRuns(implicit.runs);
      if (implicit.runs.length || implicit.forced) { delete implicit.forced; out.push(...splitImgs(implicit)); }
      implicit = null;
    };
    container.childNodes.forEach((node) => {
      if (node.nodeType === 3) {
        const v = node.nodeValue;
        if (!implicit && !v.replace(/[\s​]/g, '')) return;
        implicit = implicit || newPara(inh.align);
        inline(node, inh, implicit.runs, notes);
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = node.tagName.toUpperCase();
      if (SKIP.has(tag)) return;
      if (tag === 'BR') {
        if (implicit) { implicit.forced = true; flush(); } else out.push(newPara(inh.align));
        return;
      }
      if (!BLOCK.has(tag)) {
        implicit = implicit || newPara(inh.align);
        inline(node, inh, implicit.runs, notes);
        return;
      }
      flush();
      if (tag === 'HR') { if (node.classList.contains('pb')) out.push({ type: 'pagebreak' }); return; }
      if (tag === 'DIV' && node.classList.contains('toc')) { out.push({ type: 'toc' }); return; }
      if (tag === 'UL' || tag === 'OL') { listBlocks(node, 0, out, notes); return; }
      if (tag === 'TABLE') { const t = tableBlock(node, notes); if (t.rows.length) out.push(t); return; }
      const align = alignOf(node) || inh.align;
      if (CONTAINER.has(tag) && hasBlockChild(node)) {
        walk(node, out, Object.assign({}, inh, fmtOf(node, inh), { align }), notes);
        return;
      }
      const p = newPara(align);
      if (HEAD[tag]) p.hs = HEAD[tag];
      else if (/MsoTitle/i.test(node.className || '')) p.hs = 'title';
      const st = node.getAttribute('style') || '';
      if (/mso-list/i.test(st) || /MsoListParagraph/i.test(node.className || '')) { p.list = 'ul'; p.level = 0; p.num = 1; }
      const n2 = notes || {};
      const before = n2.listMarker;
      n2.listMarker = false;
      node.childNodes.forEach((c) => inline(c, fmtOf(node, inh), p.runs, n2));
      if (n2.listMarker) { p.list = p.list || 'ul'; p.level = 0; }
      n2.listMarker = before;
      p.runs = finishRuns(p.runs);
      if (tag === 'LI') { p.list = 'ul'; p.level = 0; p.num = 1; p.runs = dropImgs(p.runs, notes); }
      if (p.list) delete p.hs;
      out.push(...splitImgs(p));
    });
    flush();
  }

  /** Editor DOM → blocks */
  LS.fromDom = (root, notes) => {
    const out = [];
    walk(root, out, {}, notes || {});
    // number consecutive ordered list items
    let counters = [];
    out.forEach((b) => {
      if (b.list === 'ol') { counters[b.level] = (counters[b.level] || 0) + 1; counters.length = b.level + 1; b.num = counters[b.level]; }
      else if (!b.list) counters = [];
    });
    return out;
  };

  /** HTML string → blocks (for paste & imports) */
  LS.htmlToBlocks = (html, notes) => {
    const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}</body>`, 'text/html');
    return LS.fromDom(doc.body, notes);
  };

  /* ---------- blocks → editor HTML ---------- */
  LS.TOC_HTML = '<div class="toc" contenteditable="false">Contents — made automatically from your headings, with page numbers</div>';
  LS.chipHtml = (key) => `<span class="chip" contenteditable="false" data-f="${LS.esc(key)}">${LS.esc(key)}</span>`;
  LS.templateToHtml = (tpl) => String(tpl).replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (m, k) => LS.chipHtml(k));

  function runsHtml(runs) {
    let h = '';
    runs.forEach((r) => {
      if (r.br) { h += '<br>'; return; }
      let s = r.field ? LS.chipHtml(r.field) : LS.esc(r.text);
      if (r.va === 'sup') s = `<sup>${s}</sup>`;
      if (r.va === 'sub') s = `<sub>${s}</sub>`;
      if (r.u) s = `<u>${s}</u>`;
      if (r.i) s = `<i>${s}</i>`;
      if (r.b) s = `<b>${s}</b>`;
      h += s;
    });
    if (runs.length && runs[runs.length - 1].br) h += '<br>';
    return h || '<br>';
  }

  LS.blocksToHtml = (blocks) => {
    let h = '';
    const stack = []; // open lists: {type, level}
    const top = () => stack[stack.length - 1];
    const closeTo = (level) => { while (stack.length && top().level >= level) h += `</li></${stack.pop().type}>`; };
    blocks.forEach((b) => {
      if (b.type === 'p' && b.list) {
        const lv = b.level || 0;
        while (stack.length && top().level > lv) h += `</li></${stack.pop().type}>`;
        if (stack.length && top().level === lv) {
          if (top().type === b.list) h += '</li>';
          else { h += `</li></${stack.pop().type}><${b.list}>`; stack.push({ type: b.list, level: lv }); }
        } else { h += `<${b.list}>`; stack.push({ type: b.list, level: lv }); }
        const al = b.align && b.align !== 'left' ? ` style="text-align:${b.align}"` : '';
        h += `<li${al}>${runsHtml(b.runs)}`;
        return;
      }
      closeTo(0);
      if (b.type === 'pagebreak') { h += '<hr class="pb" contenteditable="false">'; return; }
      if (b.type === 'toc') { h += LS.TOC_HTML; return; }
      if (b.type === 'img') { h += LS.imgHtml(b, b.align); return; }
      if (b.type === 'table') {
        h += `<table class="tbl${b.borders === false ? ' nb' : ''}"><tbody>` + b.rows.map((r) => '<tr>' + r.map((c) => `<td>${runsHtml(c.runs)}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
        return;
      }
      const al = b.align && b.align !== 'left' ? ` style="text-align:${b.align}"` : '';
      const tag = (b.hs && HEAD_TAG[b.hs]) || 'p';
      h += `<${tag}${al}>${runsHtml(b.runs)}</${tag}>`;
    });
    closeTo(0);
    return h || '<p><br></p>';
  };

  /* ---------- field substitution ---------- */
  LS.prettyKey = (k) => String(k).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  LS.formatFieldValue = (def, v, settings) => {
    if (v == null) return '';
    if (def && def.type === 'date') return LS.fmtDate(v, settings.dateFormat);
    return String(v);
  };

  /** Replace field chips with their values.
   *  opts: {values, defs (key→def), settings, preview, highlight} → {blocks, missing:Set, used:Set} */
  LS.resolveBlocks = (blocks, opts) => {
    const missing = new Set();
    const used = new Set();
    const resolveRuns = (runs) => {
      // resolve, remembering which lines became empty only because a field was blank
      const lines = [[]];
      const lineHadField = [false];
      const lineHadText = [false];
      runs.forEach((r) => {
        if (r.br) { lines.push([]); lineHadField.push(false); lineHadText.push(false); return; }
        const li = lines.length - 1;
        if (!r.field) { lines[li].push(r); if (String(r.text || '').trim()) lineHadText[li] = true; return; }
        used.add(r.field);
        const def = opts.defs[r.field] || { label: LS.prettyKey(r.field), type: 'text' };
        const val = LS.formatFieldValue(def, opts.values[r.field], opts.settings);
        lineHadField[li] = true;
        if (!val.trim()) {
          if (def.required !== false) missing.add(r.field);
          if (opts.preview) { lines[li].push({ text: `[${def.label}]`, b: r.b, i: r.i, u: r.u, va: r.va, hl: 'missing', field: r.field }); lineHadText[li] = true; }
          return;
        }
        val.split(/\r?\n/).forEach((ln, k) => {
          if (k) { lines.push([]); lineHadField.push(true); lineHadText.push(false); }
          const L = lines.length - 1;
          lines[L].push({ text: ln, b: r.b, i: r.i, u: r.u, va: r.va, hl: opts.highlight ? 'filled' : null, field: r.field });
          if (ln.trim()) lineHadText[L] = true;
        });
      });
      const out = [];
      let first = true;
      lines.forEach((ln, i) => {
        if (lineHadField[i] && !lineHadText[i] && lines.length > 1) return; // drop lines that only held an empty field
        if (!first) out.push({ br: true });
        first = false;
        out.push(...ln);
      });
      // tidy double spaces created by empty fields ("Dear  Ms." → "Dear Ms.")
      return out;
    };
    const out = blocks.map((b) => {
      if (b.type === 'p') return Object.assign({}, b, { runs: resolveRuns(b.runs) });
      if (b.type === 'table') return Object.assign({}, b, { rows: b.rows.map((r) => r.map((c) => ({ runs: resolveRuns(c.runs) }))) });
      return b;
    });
    return { blocks: out, missing, used };
  };

  LS.blockText = (b, labelFn) => {
    const rt = (runs) => runs.map((r) => (r.br ? '\n' : r.field ? (labelFn ? labelFn(r.field) : `{${r.field}}`) : r.text)).join('');
    if (b.type === 'p') return rt(b.runs);
    if (b.type === 'table') return b.rows.map((r) => r.map((c) => rt(c.runs)).join('\t')).join('\n');
    return '';
  };
  LS.plainText = (blocks) => blocks.map((b) => LS.blockText(b)).join('\n');

  /* ---------- smart (house-style) formatting — changes formatting only, never wording ---------- */
  function setAllBold(b) { let ch = false; b.runs.forEach((r) => { if (!r.br && !r.b) { r.b = true; ch = true; } }); return ch; }
  function boldPrefix(b, n) {
    // make the first n characters bold (splitting a run if needed)
    let count = 0, changed = false;
    const out = [];
    for (const r of b.runs) {
      if (count >= n || r.br) { out.push(r); continue; }
      if (r.field) { if (!r.b) { r.b = true; changed = true; } out.push(r); count += 1; continue; }
      const len = r.text.length;
      if (count + len <= n) { if (!r.b) changed = true; out.push(Object.assign({}, r, { b: true })); count += len; continue; }
      const k = n - count;
      const a = r.text.slice(0, k), c = r.text.slice(k);
      if (!r.b) changed = true;
      out.push(Object.assign({}, r, { text: a, b: true }));
      out.push(Object.assign({}, r, { text: c }));
      count = n;
    }
    b.runs = out;
    return changed;
  }
  function setAlign(b, a) { if (b.align !== a) { b.align = a; return true; } return false; }

  LS.autoFormat = (blocks, opts = {}) => {
    const bodyAlign = opts.bodyAlign || 'left';
    const labelFn = opts.labelFn;
    const res = LS.clone(blocks);
    let changed = 0;
    const notes = [];
    res.forEach((b) => {
      if (b.type !== 'p' || b.list || b.hs) return;
      const text = LS.blockText(b, labelFn).trim();
      if (!text) return;
      const oneLine = !text.includes('\n');
      let ch = false;
      if (oneLine && /^(unique\s+reference\s+(number|no\.?)|urn\b|ref(erence)?\.?\s*(no\.?|number)?\s*[:\-]|our\s+ref)/i.test(text)) {
        ch = setAlign(b, 'center') | setAllBold(b); if (ch) notes.push('reference number centred & bold');
      } else if (oneLine && /^date\s*[:\-]/i.test(text) && text.length < 45) {
        ch = setAlign(b, 'right') | setAllBold(b); if (ch) notes.push('date aligned right');
      } else if (/^(sub|subject|re)\s*[:\-–.]/i.test(text) && text.length < 160) {
        ch = setAlign(b, 'center') | setAllBold(b); if (ch) notes.push('subject centred & bold');
      } else if (oneLine && text.length <= 60 && /[A-Z]/.test(text) && text === text.toUpperCase() && text.split(/\s+/).length <= 8 && !/^(TO|DEAR)\b/.test(text)) {
        ch = setAlign(b, 'center') | setAllBold(b); if (ch) notes.push('title centred');
      } else if (oneLine && text.length <= 120 && !/^(dear|to|with|yours|regards|thank)/i.test(text)) {
        const m = /^([A-Za-z][A-Za-z0-9 ()&\/.,'’-]{1,45}?):\s*\S/.exec(text);
        if (m) { ch = boldPrefix(b, m[1].length + 1); if (ch) notes.push('labels bold'); }
      }
      if (!ch && text.length > 90 && (b.align === 'left' || b.align === 'justify') && b.align !== bodyAlign) {
        ch = setAlign(b, bodyAlign);
        if (ch) notes.push(bodyAlign === 'justify' ? 'paragraphs justified' : 'paragraphs aligned left');
      }
      if (ch) changed++;
    });
    return { blocks: res, changed, notes: Array.from(new Set(notes)) };
  };

  /* ---------- light-weight detection, used for the register & imports ---------- */
  LS.detectInfo = (text) => {
    const info = {};
    let m = /(?:URN\)?|Ref(?:erence)?\.?\s*(?:No\.?|Number)?)\s*[:\-]\s*([A-Z0-9][A-Z0-9\/\-_.]+)/i.exec(text);
    if (m) info.urn = m[1];
    m = /\bDear\s+((?:Mr|Ms|Mrs|Dr|Prof)\.?\s+)?([A-Z][A-Za-z.]*(?:\s+[A-Za-z][A-Za-z.]*){0,3})/.exec(text);
    if (m && !/^(Sir|Madam|Sir\/Madam|All|Team)$/i.test(m[2])) info.recipient = ((m[1] || '') + m[2]).trim();
    if (!info.recipient) {
      m = /(?:certify that|TO)\s*\n?\s*((?:Mr|Ms|Mrs|Dr|Prof)\.?\s+[A-Z][A-Za-z.]*(?:\s+[A-Za-z.]+){0,3})/.exec(text);
      if (m) info.recipient = m[1].trim();
    }
    if (!info.recipient) {
      // "To," followed by the addressee on the next line (e.g. "The Principal,")
      m = /^\s*To\s*,?\s*\n\s*([^\n]{2,60})/im.exec(text);
      if (m && !/^(whom|all)\b/i.test(m[1])) info.recipient = m[1].trim().replace(/[,.]$/, '');
    }
    m = /^(?:sub|subject)\s*[:\-–.]\s*(.+)$/im.exec(text);
    if (m) info.subject = m[1].trim().replace(/\.$/, '');
    m = /^\s*Date[d]?\s*[:\-]\s*(\d{1,2}[-\/.]\d{1,2}[-\/.]\d{2,4}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+,?\s+\d{4}|[A-Za-z]+\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})/im.exec(text);
    if (m) info.date = m[1].trim();
    return info;
  };
})(window.LS);
