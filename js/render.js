/* IECE Letter Studio — on-screen page preview (SVG, same coordinates as the PDF) */
(function (LS) {
  'use strict';
  const f2 = (n) => Math.round(n * 100) / 100;
  const A = () => window.LS_ASSETS || {};

  /** the letterhead layers of one page (header / watermark / footer bands, clear watermark, cover logo) */
  function layersSvg(lay, p, tpl) {
    const W = lay.pageW, H = lay.pageH;
    let s = '';
    LS.pageLayers(tpl, p.deco, lay.page).forEach((L) => {
      if (L.kind === 'bg') {
        if (L.y0 <= 0.01 && L.y1 >= H - 0.01) s += `<image href="${LS.blobUrl(tpl.bg)}" x="0" y="0" width="${f2(W)}" height="${f2(H)}" preserveAspectRatio="none"/>`;
        else s += `<svg x="0" y="${f2(L.y0)}" width="${f2(W)}" height="${f2(L.y1 - L.y0)}" viewBox="0 ${f2(L.y0)} ${f2(W)} ${f2(L.y1 - L.y0)}" preserveAspectRatio="none"><image href="${LS.blobUrl(tpl.bg)}" x="0" y="0" width="${f2(W)}" height="${f2(H)}" preserveAspectRatio="none"/></svg>`;
      } else {
        const src = L.kind === 'wm' ? A().watermark : A().logo;
        if (src) s += `<image href="${LS.blobUrl(src)}" x="${f2(L.x)}" y="${f2(L.y)}" width="${f2(L.w)}" height="${f2(L.h)}" preserveAspectRatio="none"/>`;
      }
    });
    return s;
  }

  /** Build the SVG markup for one page of a layout result */
  LS.pageSvg = (lay, pi, tpl, opts = {}) => {
    const W = lay.pageW, H = lay.pageH;
    const p = lay.pages[pi];
    const isLast = pi === lay.pages.length - 1;
    const fam = LS.FAMILIES[lay.eff.family] || LS.FAMILIES.sans;
    let s = `<svg class="page-svg" viewBox="0 0 ${f2(W)} ${f2(H)}" xmlns="http://www.w3.org/2000/svg" xml:space="preserve" role="img" aria-label="Page ${pi + 1}">`;
    s += `<rect width="${f2(W)}" height="${f2(H)}" fill="#fff"/>`;
    s += layersSvg(lay, p, tpl);
    if (isLast) lay.activeOverlays.forEach((o) => { s += `<image href="${LS.blobUrl(o.src)}" x="${f2(o.x)}" y="${f2(o.y)}" width="${f2(o.w)}" height="${f2(o.h)}" preserveAspectRatio="none"/>`; });

    if (opts.guides) {
      const fr = lay.frame;
      (tpl.zones || []).forEach((z) => {
        if ((z.layer === 'header' && !p.deco.header) || (z.layer === 'footer' && !p.deco.footer)) return;
        s += `<rect class="g-zone" x="${f2(z.x)}" y="${f2(z.y)}" width="${f2(z.w)}" height="${f2(z.h)}"><title>Protected: ${LS.esc(z.label)}</title></rect>`;
      });
      if (isLast) lay.activeOverlays.forEach((o) => { s += `<rect class="g-zone sig" x="${f2(o.x)}" y="${f2(o.y)}" width="${f2(o.w)}" height="${f2(o.h)}"><title>Protected: ${LS.esc(o.label)}</title></rect>`; });
      s += `<rect class="g-frame" x="${f2(fr.left)}" y="${f2(p.top)}" width="${f2(fr.W)}" height="${f2(p.bottom - p.top)}"/>`;
      const lim = lay.limits && lay.limits[pi];
      if (lim != null) s += `<line class="g-sig" x1="${f2(fr.left)}" x2="${f2(fr.left + fr.W)}" y1="${f2(lim)}" y2="${f2(lim)}"/><text class="g-label" x="${f2(fr.left + 2)}" y="${f2(lim - 3)}">Text stops here — space kept for signature &amp; stamp</text>`;
      s += `<text class="g-label" x="${f2(fr.left + 2)}" y="${f2(p.top - 4)}">Text area</text>`;
    }

    if (opts.highlight !== false) {
      p.items.forEach((it) => {
        if (it.t !== 'line') return;
        const size = it.size;
        it.segs.forEach((sg) => {
          if (!sg.hl || !sg.text.trim()) return;
          s += `<rect class="hl-${sg.hl}" x="${f2(sg.x - 1)}" y="${f2(it.y - size * 0.93)}" width="${f2(sg.uw + 2)}" height="${f2(size * 1.2)}" rx="1.5"/>`;
        });
      });
    }

    p.items.forEach((it) => { if (it.t === 'img') s += `<image href="${LS.blobUrl(it.src)}" x="${f2(it.x)}" y="${f2(it.y)}" width="${f2(it.w)}" height="${f2(it.h)}" preserveAspectRatio="none"/>`; });

    s += `<g class="txt" font-family="${LS.esc(fam.css)}" fill="#000">`;
    p.items.forEach((it) => {
      if (it.t === 'rule') { s += `<line x1="${f2(it.x1)}" y1="${f2(it.y1)}" x2="${f2(it.x2)}" y2="${f2(it.y2)}" stroke="#000" stroke-width="0.6"/>`; return; }
      if (it.t !== 'line') return;
      const size = it.size;
      it.segs.forEach((sg) => {
        if (!sg.text) return;
        const bold = sg.st === 'b' || sg.st === 'bi';
        const ital = sg.st === 'i' || sg.st === 'bi';
        const va = sg.va && LS.VA[sg.va];
        const fs = va ? size * va.k : size;
        const y = va ? it.y + size * va.dy : it.y;
        const tl = sg.text.trim().length > 1 ? ` textLength="${f2(sg.w)}" lengthAdjust="spacing"` : '';
        s += `<text x="${f2(sg.x)}" y="${f2(y)}" font-size="${f2(fs)}"${bold ? ' font-weight="700"' : ''}${ital ? ' font-style="italic"' : ''}${tl}>${LS.esc(sg.text)}</text>`;
        if (sg.u && sg.uw > 0) s += `<line x1="${f2(sg.x)}" x2="${f2(sg.x + sg.uw)}" y1="${f2(y + fs * 0.11)}" y2="${f2(y + fs * 0.11)}" stroke="#000" stroke-width="${f2(fs * 0.055)}"/>`;
      });
    });
    if (p.number) {
      const nb = p.number;
      s += `<text x="${f2(nb.align === 'right' ? nb.x - nb.w : nb.x - nb.w / 2)}" y="${f2(nb.y)}" font-size="${f2(nb.size)}">${LS.esc(nb.text)}</text>`;
    }
    s += '</g></svg>';
    return s;
  };

  /** Render all pages into a host element */
  LS.renderPreview = (host, lay, tpl, opts = {}) => {
    const n = lay.pages.length;
    let html = '';
    lay.pages.forEach((p, pi) => {
      html += `<div class="page-wrap"><div class="page">${LS.pageSvg(lay, pi, tpl, opts)}</div><div class="page-label">Page ${pi + 1} of ${n}${pi === n - 1 && lay.activeOverlays.length ? ' · ' + lay.activeOverlays.map((o) => o.label).join(' & ') : ''}</div></div>`;
    });
    host.innerHTML = html;
  };
})(window.LS);
