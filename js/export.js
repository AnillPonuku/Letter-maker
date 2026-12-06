/* IECE Letter Studio — PDF and Word export */
(function (LS) {
  'use strict';
  const A = () => window.LS_ASSETS || {};
  const isPng = (src) => /^data:image\/png/i.test(src);

  /* ---------------- PDF ---------------- */
  LS.buildPdf = async ({ lay, template, meta }) => {
    const { PDFDocument, rgb, pushGraphicsState, popGraphicsState, rectangle, clip, endPath } = PDFLib;
    const pdf = await PDFDocument.create();
    const fam = LS.FAMILIES[lay.eff.family] || LS.FAMILIES.sans;
    const fonts = {};
    for (const st of ['r', 'b', 'i', 'bi']) fonts[st] = await pdf.embedFont(fam[st]);
    const W = lay.pageW, H = lay.pageH;

    // letterhead: the original PDF design is embedded as vector art when possible
    let bgPage = null, bgImg = null;
    const needBg = lay.pages.some((p) => LS.pageLayers(template, p.deco, lay.page).some((L) => L.kind === 'bg'));
    if (needBg && template.pdfBytes && template.pdfBytes.byteLength <= 3 * 1024 * 1024) {
      try { [bgPage] = await pdf.embedPdf(template.pdfBytes, [0]); } catch (e) { bgPage = null; }
    }
    if (needBg && !bgPage) {
      const bytes = LS.dataUrlToBytes(template.bg);
      bgImg = /png/.test(template.bgMime || template.bg.slice(0, 30)) ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
    }
    const imgCache = new Map();
    const embed = async (src) => {
      if (!imgCache.has(src)) imgCache.set(src, isPng(src) ? await pdf.embedPng(LS.dataUrlToBytes(src)) : await pdf.embedJpg(LS.dataUrlToBytes(src)));
      return imgCache.get(src);
    };
    const ovs = [];
    for (const o of lay.activeOverlays) ovs.push({ o, img: await embed(o.src) });

    const black = rgb(0, 0, 0);
    for (let pi = 0; pi < lay.pages.length; pi++) {
      const p = lay.pages[pi];
      const page = pdf.addPage([W, H]);
      for (const L of LS.pageLayers(template, p.deco, lay.page)) {
        if (L.kind === 'bg') {
          const full = L.y0 <= 0.01 && L.y1 >= H - 0.01;
          if (!full) page.pushOperators(pushGraphicsState(), rectangle(0, H - L.y1, W, L.y1 - L.y0), clip(), endPath());
          if (bgPage) page.drawPage(bgPage, { x: 0, y: 0, width: W, height: H });
          else page.drawImage(bgImg, { x: 0, y: 0, width: W, height: H });
          if (!full) page.pushOperators(popGraphicsState());
        } else {
          const src = L.kind === 'wm' ? A().watermark : A().logo;
          if (src) page.drawImage(await embed(src), { x: L.x, y: H - L.y - L.h, width: L.w, height: L.h });
        }
      }
      if (pi === lay.pages.length - 1) ovs.forEach(({ o, img }) => page.drawImage(img, { x: o.x, y: H - o.y - o.h, width: o.w, height: o.h }));
      for (const it of p.items) {
        if (it.t === 'img') page.drawImage(await embed(it.src), { x: it.x, y: H - it.y - it.h, width: it.w, height: it.h });
      }
      p.items.forEach((it) => {
        if (it.t === 'rule') { page.drawLine({ start: { x: it.x1, y: H - it.y1 }, end: { x: it.x2, y: H - it.y2 }, thickness: 0.6, color: black }); return; }
        if (it.t !== 'line') return;
        it.segs.forEach((sg) => {
          const va = sg.va && LS.VA[sg.va];
          const fs = va ? it.size * va.k : it.size;
          const y = va ? it.y + it.size * va.dy : it.y;
          if (sg.text) page.drawText(sg.text, { x: sg.x, y: H - y, size: fs, font: fonts[sg.st] || fonts.r, color: black });
          if (sg.u && sg.uw > 0) {
            const uy = H - y - fs * 0.11;
            page.drawLine({ start: { x: sg.x, y: uy }, end: { x: sg.x + sg.uw, y: uy }, thickness: fs * 0.055, color: black });
          }
        });
      });
      if (p.number) {
        const nb = p.number;
        const text = LS.sanitizeText(nb.text);
        page.drawText(text, { x: nb.align === 'right' ? nb.x - nb.w : nb.x - nb.w / 2, y: H - nb.y, size: nb.size, font: fonts.r, color: black });
      }
    }
    pdf.setTitle(meta.title || 'IECE Letter');
    pdf.setAuthor(meta.author || 'IECE');
    if (meta.subject) pdf.setSubject(meta.subject);
    if (meta.keywords) pdf.setKeywords(meta.keywords);
    pdf.setCreator('IECE Letter Studio');
    pdf.setProducer('IECE Letter Studio');
    pdf.setCreationDate(new Date());
    pdf.setModificationDate(new Date());
    return pdf.save();
  };

  /* ---------------- Word (.docx) ---------------- */
  const twip = (pt) => Math.round(pt * 20);
  const emu = (pt) => Math.round(pt * 12700);
  const px = (pt) => (pt * 96) / 72;

  function isBlank(b) {
    return b.type === 'p' && !b.runs.some((r) => !r.br && String(r.text || '').trim()) && !b.runs.some((r) => r.br);
  }

  // a horizontal slice of the letterhead image (header or footer artwork on its own)
  const bandCache = new Map();
  async function cropBand(tpl, y0, y1) {
    const key = `${tpl.id}:${y0}:${y1}:${tpl.bg.length}`;
    if (bandCache.has(key)) return bandCache.get(key);
    const img = new Image();
    img.src = tpl.bg;
    await img.decode();
    const k = img.naturalHeight / tpl.pageH;
    const cv = document.createElement('canvas');
    cv.width = img.naturalWidth;
    cv.height = Math.max(1, Math.round((y1 - y0) * k));
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(img, 0, -Math.round(y0 * k));
    const url = cv.toDataURL('image/jpeg', 0.92);
    bandCache.set(key, url);
    return url;
  }

  LS.buildDocx = async ({ blocks, lay, template, meta }) => {
    await LS.loadScript('js/lib/docx.iife.js');
    const D = window.docx;
    const eff = lay.eff;
    const fam = LS.FAMILIES[eff.family] || LS.FAMILIES.sans;
    const heads = eff.headSizes || {};
    const fr = lay.frame;
    const W = lay.pageW, H = lay.pageH;
    const pg = lay.page;
    const sizeOf = (b) => (b.type === 'p' && b.hs && heads[b.hs]) || eff.size;
    const pitchOf = (sz) => sz * LS.LINE_SINGLE * eff.lineSpacing;
    const pitch = lay.pitch;
    const exact = (pt) => ({ line: twip(pt), lineRule: D.LineRuleType.EXACT });

    // which blocks start a new page in our layout → explicit page breaks so Word paginates like the preview
    const breakBefore = new Set();
    lay.pages.forEach((p, pi) => { if (pi > 0 && p.firstBlock != null && !p.firstIsCont) breakBefore.add(p.firstBlock); });

    // a paragraph that runs from a shortened page (room left for the signature or a last-page footer) onto the next page:
    // Word would pull its lines back onto the shortened page, so the split is forced with a page break after the same word
    const forcedSplit = {};
    lay.pages.forEach((p, pi) => {
      const lim = lay.limits && lay.limits[pi - 1];
      if (pi === 0 || !p.firstIsCont || lim == null || lim >= fr.bottomFor(pi - 1) - 0.01) return;
      const bi = p.firstBlock;
      if (!blocks[bi] || blocks[bi].type !== 'p') return;
      let words = 0;
      lay.pages.slice(0, pi).forEach((pp) => pp.items.forEach((it) => {
        if (it.t === 'line' && it.bi === bi) words += (it.segs.filter((s) => !s.mk).map((s) => s.text).join('').match(/\S+/g) || []).length;
      }));
      if (words) forcedSplit[bi] = words;
    });

    // last page printed differently from the pages before it (e.g. footer on the last page only) → it gets its own Word section
    const N = lay.pages.length;
    const decoMid = LS.pageDeco(pg, 1); // pages 2, 3, … (not the last)
    const lastP = lay.pages[N - 1];
    let lastSec = N >= 2 && lastP.firstBlock != null && !LS.sameDeco(lastP.deco, decoMid);
    const secBlock = lastSec ? lastP.firstBlock : -1;
    let secRow = 0; // a table running onto the last page is cut in two before this row
    if (lastSec && lastP.firstIsCont && blocks[secBlock] && blocks[secBlock].type === 'table') {
      const rows = lastP.items.filter((it) => it.bi === secBlock && it.row != null).map((it) => it.row);
      secRow = rows.length ? Math.min(...rows) : 0;
    }
    const childAt = {};
    let secChild = null;

    const AL = { left: D.AlignmentType.LEFT, center: D.AlignmentType.CENTER, right: D.AlignmentType.RIGHT, justify: D.AlignmentType.JUSTIFIED };
    const mkRuns = (runs, size, bold) => {
      const out = [];
      const s2 = Math.round(size * 2);
      runs.forEach((r) => {
        if (r.br) { out.push(new D.TextRun({ break: 1 })); return; }
        const parts = String(r.text || '').split('\t');
        parts.forEach((part, k) => {
          const children = [];
          if (k > 0) children.push(new D.Tab());
          if (part) children.push(part);
          if (!children.length) return;
          out.push(new D.TextRun({
            children, bold: !!(r.b || bold), italics: !!r.i, underline: r.u ? {} : undefined, font: fam.docx, size: s2,
            superScript: r.va === 'sup' || undefined, subScript: r.va === 'sub' || undefined,
          }));
        });
      });
      return out;
    };

    const children = [];
    let lastPara = null;
    let first = true;
    let prevTable = false;
    blocks.forEach((b, bi) => {
      childAt[bi] = children.length;
      if (b.type === 'pagebreak') return;
      const pb = breakBefore.has(bi);
      const atTop = pb || first;
      first = false;
      // a Word table has no "space after", so the paragraph that follows it carries the gap instead
      const afterTable = prevTable && !atTop ? eff.paraSpacing : 0;
      // a table with lines ends with its 0.5 pt bottom border, which Word adds below the last row
      const edge = prevTable === 'lines' && !atTop ? 0.5 : 0;
      prevTable = b.type === 'table' ? (b.borders === false ? 'plain' : 'lines') : false;
      if (b.type === 'table') {
        if (pb) children.push(new D.Paragraph({ children: [new D.PageBreak()], spacing: Object.assign({ before: 0, after: 0 }, exact(1)) }));
        const widths = (lay.tableWidths && lay.tableWidths[bi]) || b.rows[0].map(() => fr.W / b.rows[0].length);
        const none = { style: D.BorderStyle.NONE, size: 0, color: 'auto' };
        const mkTable = (rows) => {
          const opts = {
            width: { size: twip(widths.reduce((a, v) => a + v, 0)), type: D.WidthType.DXA },
            columnWidths: widths.map(twip),
            rows: rows.map((r) => new D.TableRow({
              cantSplit: true,
              children: widths.map((w, j) => new D.TableCell({
                width: { size: twip(w), type: D.WidthType.DXA },
                // Word adds each row's 0.5 pt border line to the row height, so the space above the text is 0.5 pt less
                margins: { top: twip(b.borders === false ? 3 : 2.5), bottom: twip(3), left: twip(5), right: twip(5) },
                borders: b.borders === false ? { top: none, bottom: none, left: none, right: none } : undefined,
                children: [new D.Paragraph({ children: mkRuns((r[j] || { runs: [] }).runs, eff.size), spacing: Object.assign({ before: 0, after: 0 }, exact(pitch)) })],
              })),
            })),
          };
          if (b.borders === false) opts.borders = { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none };
          return new D.Table(opts);
        };
        if (bi === secBlock && secRow > 0 && secRow < b.rows.length) {
          // the rows on the last page become a second table that starts the last page's section
          children.push(mkTable(b.rows.slice(0, secRow)));
          secChild = children.length;
          children.push(mkTable(b.rows.slice(secRow)));
        } else children.push(mkTable(b.rows));
        lastPara = null;
        return;
      }
      if (b.type === 'img') {
        const it = lay.pages.flatMap((p) => p.items).find((x) => x.t === 'img' && x.bi === bi);
        if (!it) return;
        const para = { opts: {
          alignment: AL[b.align] || D.AlignmentType.LEFT, keepNext: false, pageBreakBefore: pb || undefined,
          spacing: { before: twip(Math.max(0, afterTable - edge)), after: twip(eff.paraSpacing) },
          children: [new D.ImageRun({ data: LS.dataUrlToBytes(it.src), transformation: { width: px(it.w), height: px(it.h) }, altText: { name: 'Picture', description: 'Picture', title: 'Picture' } })],
        } };
        children.push(para); lastPara = para;
        return;
      }
      if (b.type === 'toc') {
        const entries = lay.toc || [];
        const hs = heads.heading || eff.size;
        children.push({ opts: { alignment: D.AlignmentType.CENTER, keepNext: true, pageBreakBefore: pb || undefined, spacing: Object.assign({ before: twip(Math.max(0, afterTable - edge)), after: twip(eff.paraSpacing) }, exact(pitchOf(hs))), children: mkRuns([{ text: 'Contents' }], hs, true) } });
        entries.forEach((e, k) => {
          const runs = [new D.TextRun({ children: [e.text, new D.Tab(), String(e.page || '')], font: fam.docx, size: Math.round(eff.size * 2) })];
          children.push({ opts: {
            spacing: Object.assign({ before: 0, after: twip(k === entries.length - 1 ? eff.paraSpacing : Math.min(eff.paraSpacing, 4)) }, exact(pitch)),
            indent: e.level === 'sub' ? { left: twip(18) } : undefined,
            tabStops: [{ type: D.TabStopType.RIGHT, position: twip(fr.W), leader: D.LeaderType.DOT }],
            children: runs,
          } });
        });
        lastPara = children[children.length - 1];
        return;
      }
      const nx = blocks[bi + 1];
      const blank = isBlank(b);
      const size = sizeOf(b);
      let after = eff.paraSpacing;
      if (blank) after = 0;
      else if (b.list && nx && nx.type === 'p' && nx.list) after = Math.min(eff.paraSpacing, Math.max(2, eff.paraSpacing * 0.35));
      const before = Math.max(0, Math.max(afterTable, !blank && !atTop && b.hs && b.hs !== 'title' ? Math.round(size * 0.5) : 0) - edge);
      // empty lines may have been made shorter to fit the letter on one page
      const lineH = blank ? pitch * (eff.blankScale == null ? 1 : eff.blankScale) : pitchOf(size);
      const opts = {
        alignment: AL[b.align] || D.AlignmentType.LEFT,
        spacing: Object.assign({ before: twip(before), after: twip(after) }, exact(lineH)),
        pageBreakBefore: pb || undefined,
        widowControl: true,
      };
      const parts = forcedSplit[bi] != null ? splitRunsAt(b.runs, forcedSplit[bi]) : null;
      let runs = parts ? mkRuns(parts[0], size, !!b.hs).concat([new D.PageBreak()], mkRuns(parts[1], size, !!b.hs)) : mkRuns(b.runs, size, !!b.hs);
      if (b.list) {
        const lv = b.level || 0;
        const indent = 24 + lv * 18;
        const marker = b.list === 'ol' ? `${b.num || 1}.` : lv % 2 ? '–' : '•';
        opts.indent = { left: twip(indent), hanging: twip(18) };
        runs = [new D.TextRun({ children: [marker, new D.Tab()], font: fam.docx, size: Math.round(size * 2) })].concat(runs);
      }
      const text = b.runs.map((r) => r.text || '').join('').trim();
      const allBold = b.runs.every((r) => r.br || !String(r.text || '').trim() || r.b);
      if (text && (b.hs || (allBold && text.length < 120) || /:$/.test(text))) opts.keepNext = true;
      opts.children = runs;
      const para = { opts };
      children.push(para);
      lastPara = para;
    });

    // signature & stamp: floating images anchored in the last paragraph (which sits on the last page)
    if (lay.activeOverlays.length) {
      if (!lastPara) { lastPara = { opts: { children: [], spacing: { before: 0, after: 0 } } }; children.push(lastPara); }
      lay.activeOverlays.forEach((o) => {
        lastPara.opts.children.push(new D.ImageRun({
          data: LS.dataUrlToBytes(o.src),
          transformation: { width: px(o.w), height: px(o.h) },
          floating: {
            horizontalPosition: { relative: D.HorizontalPositionRelativeFrom.PAGE, offset: emu(o.x) },
            verticalPosition: { relative: D.VerticalPositionRelativeFrom.PAGE, offset: emu(o.y) },
            allowOverlap: true, behindDocument: false, lockAnchor: true,
            wrap: { type: D.TextWrappingType.NONE },
          },
          altText: { name: o.label, description: o.label, title: o.label },
        }));
      });
    }

    const body = children.map((c) => (c && c.opts ? new D.Paragraph(c.opts) : c));

    /* Headers and footers. Word has a "first page" and a "default" (other pages) version, which is exactly what
       the page design needs: header, footer, watermark and page numbers can differ between page 1 and the rest.
       The letterhead pieces are floating pictures behind the text, anchored in the header.
       Different text areas for page 1 and the other pages are made with an invisible spacer in the header/footer
       (Word starts the text below the header and stops it above the footer). */
    const HD = 6, FD = 6;
    const sec1 = [lay.pages[0].deco, decoMid]; // first page, other pages
    const tops = sec1.map((d) => fr.topOf(d)), bots = sec1.map((d) => H - fr.bottomOf(d));
    const marginTop = Math.min(...tops), marginBottom = Math.min(...bots);
    const floating = (data, x, y, w, h, name) => new D.ImageRun({
      data, transformation: { width: px(w), height: px(h) },
      floating: {
        horizontalPosition: { relative: D.HorizontalPositionRelativeFrom.PAGE, offset: emu(x) },
        verticalPosition: { relative: D.VerticalPositionRelativeFrom.PAGE, offset: emu(y) },
        behindDocument: true, allowOverlap: true, lockAnchor: true,
      },
      altText: { name, description: name, title: name },
    });
    const numPara = (deco) => {
      if (!deco.number) return null;
      const size = lay.numSize || 10;
      const lineH = size * LS.LINE_SINGLE;
      const y = lay.numYFor(deco) - ((lineH - (LS.ASC + LS.DESC) * size) / 2 + LS.ASC * size);
      const C = D.PageNumber.CURRENT, T = D.PageNumber.TOTAL_PAGES;
      const parts = pg.numFormat === 'page' ? ['Page ', C] : pg.numFormat === 'pageof' ? ['Page ', C, ' of ', T] : pg.numFormat === 'dash' ? ['– ', C, ' –'] : [C];
      return new D.Paragraph({
        alignment: pg.numbers === 'br' ? D.AlignmentType.RIGHT : D.AlignmentType.CENTER,
        spacing: Object.assign({ before: 0, after: 0 }, exact(lineH)),
        frame: { type: 'absolute', position: { x: twip(fr.left), y: twip(y) }, width: twip(fr.W), height: twip(lineH), anchor: { horizontal: D.FrameAnchorType.PAGE, vertical: D.FrameAnchorType.PAGE }, rule: 'exact', wrap: 'none' },
        children: [new D.TextRun({ children: parts, font: fam.docx, size: size * 2 })],
      });
    };
    // deco = what is printed on the page, top = where its text starts, mTop = the section's top margin
    const headerFor = async (deco, top, mTop) => {
      const imgs = [];
      for (const L of LS.pageLayers(template, deco, pg)) {
        if (L.kind === 'bg') {
          const full = L.y0 <= 0.01 && L.y1 >= H - 0.01;
          const data = LS.dataUrlToBytes(full ? template.bg : await cropBand(template, L.y0, L.y1));
          imgs.push(floating(data, 0, L.y0, W, L.y1 - L.y0, full ? 'Letterhead' : L.y0 < 1 ? 'Letterhead header' : L.y1 > H - 1 ? 'Letterhead footer' : 'Letterhead watermark'));
        } else {
          const src = L.kind === 'wm' ? A().watermark : A().logo;
          if (src) imgs.push(floating(LS.dataUrlToBytes(src), L.x, L.y, L.w, L.h, L.kind === 'wm' ? 'IECE watermark' : 'IECE logo'));
        }
      }
      const spacer = Math.max(1, top - HD);
      const paras = [new D.Paragraph({ children: imgs, spacing: Object.assign({ before: 0, after: 0 }, exact(top > mTop + 0.5 ? spacer : 1)) })];
      const np = numPara(deco);
      if (np) paras.push(np);
      return new D.Header({ children: paras });
    };
    // bot = room below the text, mBot = the section's bottom margin
    const footerFor = (bot, mBot) => {
      const need = bot > mBot + 0.5 ? bot - FD : 1;
      return new D.Footer({ children: [new D.Paragraph({ children: [], spacing: Object.assign({ before: 0, after: 0 }, exact(need)) })] });
    };
    const pageProps = (mTop, mBot, extra) => Object.assign({
      page: {
        size: { width: twip(W), height: twip(H), orientation: D.PageOrientation.PORTRAIT },
        margin: { top: twip(mTop), bottom: twip(mBot), left: twip(fr.left), right: twip(fr.right), header: twip(HD), footer: twip(FD) },
      },
    }, extra);

    if (lastSec && secChild == null) secChild = childAt[secBlock];
    if (lastSec && !(secChild >= 0 && secChild < body.length)) lastSec = false;
    const sections = [{
      properties: pageProps(marginTop, marginBottom, { titlePage: true }),
      headers: { first: await headerFor(sec1[0], tops[0], marginTop), default: await headerFor(sec1[1], tops[1], marginTop) },
      footers: { first: footerFor(bots[0], marginBottom), default: footerFor(bots[1], marginBottom) },
      children: lastSec ? body.slice(0, secChild) : body,
    }];
    if (lastSec) {
      // Word gives a page the header & footer of the section it starts in, so this section starts right at the
      // beginning of the last page ("continuous" keeps the text flowing; a table cut in two needs a new page)
      const dL = lastP.deco, tL = fr.topOf(dL), bL = H - fr.bottomOf(dL);
      sections.push({
        properties: pageProps(tL, bL, { type: secRow > 0 ? D.SectionType.NEXT_PAGE : D.SectionType.CONTINUOUS }),
        headers: { default: await headerFor(dL, tL, tL) },
        footers: { default: footerFor(bL, bL) },
        children: body.slice(secChild),
      });
    }

    const doc = new D.Document({
      creator: meta.author || 'IECE',
      title: meta.title || 'IECE Letter',
      description: meta.subject || '',
      styles: { default: { document: { run: { font: fam.docx, size: Math.round(eff.size * 2) } } } },
      sections,
    });
    let blob = await D.Packer.toBlob(doc);
    if (lastSec) blob = await fixSectionBreaks(blob);
    return fixDocxMedia(blob);
  };

  /* split paragraph runs before word number n+1 (words = runs of non-space characters, as in the layout) */
  function splitRunsAt(runs, n) {
    let count = 0, inWord = false;
    for (let ri = 0; ri < runs.length; ri++) {
      const r = runs[ri];
      if (r.br || r.img) { inWord = false; continue; }
      const t = String(r.text || '');
      for (let k = 0; k < t.length; k++) {
        if (/\s/.test(t[k])) { inWord = false; continue; }
        if (inWord) continue;
        if (count === n) {
          const before = runs.slice(0, ri).concat(k ? [Object.assign({}, r, { text: t.slice(0, k) })] : []);
          while (before.length && before[before.length - 1].br) before.pop(); // no empty line before the page break
          return [before, [Object.assign({}, r, { text: t.slice(k) })].concat(runs.slice(ri + 1))];
        }
        count++; inWord = true;
      }
    }
    return null;
  }

  /* docx.js ends a section with an extra empty paragraph that holds the section break. Word would give it a full
     line, which can push it onto a page of its own, so the break moves into the paragraph before it; after a table
     the paragraph stays but is made 1 pt high. */
  async function fixSectionBreaks(blob) {
    const WNS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const zip = await JSZip.loadAsync(blob);
    const xml = await zip.file('word/document.xml').async('string');
    const dom = new DOMParser().parseFromString(xml, 'application/xml');
    if (dom.getElementsByTagName('parsererror').length) return blob;
    const body = dom.getElementsByTagNameNS(WNS, 'body')[0];
    const kid = (el, name) => Array.from(el.children).find((c) => c.localName === name);
    const mk = (name, attrs) => {
      const e = dom.createElementNS(WNS, 'w:' + name);
      Object.entries(attrs || {}).forEach(([k, v]) => e.setAttributeNS(WNS, 'w:' + k, v));
      return e;
    };
    Array.from(body.children).forEach((p) => {
      if (p.localName !== 'p') return;
      const pPr = kid(p, 'pPr');
      const sect = pPr && kid(pPr, 'sectPr');
      if (!sect || Array.from(p.children).some((c) => c.localName !== 'pPr')) return;
      const prev = p.previousElementSibling;
      if (prev && prev.localName === 'p') {
        let pp = kid(prev, 'pPr');
        if (!pp) { pp = mk('pPr'); prev.insertBefore(pp, prev.firstChild); }
        pp.appendChild(sect);
        p.parentNode.removeChild(p);
      } else {
        const rPr = mk('rPr');
        rPr.appendChild(mk('sz', { val: '2' }));
        pPr.insertBefore(mk('spacing', { before: '0', after: '0', line: '20', lineRule: 'exact' }), sect);
        pPr.insertBefore(rPr, sect);
      }
    });
    let out = new XMLSerializer().serializeToString(dom);
    if (!/^<\?xml/.test(out)) out = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' + out;
    zip.file('word/document.xml', out);
    return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', compression: 'DEFLATE' });
  }

  /* docx.js names every image *.png — rename JPEG data to .jpeg so Word & LibreOffice read it correctly */
  async function fixDocxMedia(blob) {
    const zip = await JSZip.loadAsync(blob);
    const renames = {};
    const media = Object.keys(zip.files).filter((n) => /^word\/media\/.+\.png$/i.test(n));
    for (const name of media) {
      const head = await zip.file(name).async('uint8array');
      if (head[0] === 0xff && head[1] === 0xd8) {
        const nn = name.replace(/\.png$/i, '.jpeg');
        zip.file(nn, head);
        zip.remove(name);
        renames[name.replace('word/', '')] = nn.replace('word/', '');
      }
    }
    if (!Object.keys(renames).length) return blob;
    for (const relName of Object.keys(zip.files).filter((n) => /^word\/_rels\/.+\.rels$/.test(n))) {
      let xml = await zip.file(relName).async('string');
      Object.entries(renames).forEach(([a, b]) => { xml = xml.split(a).join(b); });
      zip.file(relName, xml);
    }
    let ct = await zip.file('[Content_Types].xml').async('string');
    if (!/Extension="jpeg"/i.test(ct)) ct = ct.replace(/<Types([^>]*)>/, '<Types$1><Default Extension="jpeg" ContentType="image/jpeg"/>');
    zip.file('[Content_Types].xml', ct);
    return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', compression: 'DEFLATE' });
  }
})(window.LS);
