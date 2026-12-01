// PO Recap's reading of a PDF that is a picture of the document: a printed or scanned copy with no text in it. Each
// page is drawn, cleaned to black letters on white, and its letters read off it (Tesseract, in the browser: nothing
// leaves the PC), then put back together as the positioned pieces of text the PO readers take. ink() and group() touch
// no page, so node runs tests/ocr.test.js against them; index.html loads this as window.Ocr.
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.Ocr = make();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CFG = {
    script: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',
    lang: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int',
    scale: 4,    // a page is read at four times its size: a PO's small print needs it
    probe: 2,    // and looked over at twice its size, to tell which way up it is
  };

  /* ============================== a page's ink ============================== */
  // rgba: a drawn page's pixels (4 bytes each, W x H), scale: how many pixels a point is. Gives W x H bytes, 1 where
  // there is a letter's ink. Ink is a dark pixel, or a light one on a gray bar (a form's headings are white on gray;
  // the bar itself, and a row's light shading, are background). Then long straight runs go: they are a form's rules and
  // boxes, which sit so close to the figures in them that the letters can't be read with them there.
  function ink(rgba, W, H, scale) {
    const N = W * H, L = new Uint8Array(N);
    for (let i = 0, p = 0; p < N; i += 4, p++) L[p] = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    // how much of the square around a pixel is the gray of a heading bar, from a summed table
    const sums = new Uint32Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) {
      let row = 0;
      for (let x = 0; x < W; x++) {
        const v = L[y * W + x];
        row += v >= 108 && v <= 142 ? 1 : 0;
        sums[(y + 1) * (W + 1) + x + 1] = sums[y * (W + 1) + x + 1] + row;
      }
    }
    const R = Math.max(2, Math.round(1.75 * scale));
    const onBar = (x, y) => {
      const x0 = Math.max(0, x - R), y0 = Math.max(0, y - R), x1 = Math.min(W, x + R + 1), y1 = Math.min(H, y + R + 1);
      return (sums[y1 * (W + 1) + x1] - sums[y0 * (W + 1) + x1] - sums[y1 * (W + 1) + x0] + sums[y0 * (W + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    };
    const bits = new Uint8Array(N);
    for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) {
      const v = L[p];
      if (v < 90) bits[p] = 1;
      else if (v < 150) bits[p] = onBar(x, y) < 0.15 ? 1 : 0;
      else if (v > 200) bits[p] = onBar(x, y) > 0.4 ? 1 : 0;
    }
    // rules and boxes: runs of ink longer than any letter's stroke, across or down
    const run = Math.round(15 * scale), out = bits.slice();
    for (let y = 0; y < H; y++) {
      let s = -1;
      for (let x = 0; x <= W; x++) {
        const on = x < W && bits[y * W + x];
        if (on && s < 0) s = x;
        if (!on && s >= 0) { if (x - s >= run) out.fill(0, y * W + s, y * W + x); s = -1; }
      }
    }
    for (let x = 0; x < W; x++) {
      let s = -1;
      for (let y = 0; y <= H; y++) {
        const on = y < H && bits[y * W + x];
        if (on && s < 0) s = y;
        if (!on && s >= 0) { if (y - s >= run) for (let k = s; k < y; k++) out[k * W + x] = 0; s = -1; }
      }
    }
    return out;
  }

  // Which way a page's lines of text run, from its ink (W x H bytes): how sharply the ink comes and goes from one row
  // of pixels to the next, over the same from one column to the next. Lines of text make stripes across the page, so
  // it's about 1 or more for text the right way up (a form's columns pull it down a little) and well under 1 for text
  // lying on its side.
  function stripes(bits, W, H) {
    const rows = new Float64Array(H), cols = new Float64Array(W);
    for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) if (bits[p]) { rows[y]++; cols[x]++; }
    const jump = a => { let d = 0, t = 0; for (let k = 1; k < a.length; k++) { d += Math.abs(a[k] - a[k - 1]); t += a[k]; } return t ? d / t : 0; };
    const across = jump(rows), down = jump(cols);
    return down ? across / down : across ? Infinity : 1;
  }

  /* ============================== words into pieces of text ============================== */
  // words: [{ s, b: { x0, y0, x1, y1 } }] in the drawn page's pixels (y down), H: its height, scale: pixels per point.
  // Gives [{ s, x, y, w }] as a PDF's own text comes: words on one line and no further apart than a space joined into
  // one piece, positions in points, y up from the bottom of the page.
  function group(words, H, scale) {
    const list = words.filter(w => w.s).slice().sort((a, b) => a.b.y1 - b.b.y1 || a.b.x0 - b.b.x0);
    const rows = [];
    for (const w of list) {
      const r = rows.find(r => Math.abs(r.y - w.b.y1) <= Math.max(6, (w.b.y1 - w.b.y0) * 0.35));
      if (r) r.ws.push(w); else rows.push({ y: w.b.y1, ws: [w] });
    }
    const items = [];
    for (const r of rows) {
      r.ws.sort((a, b) => a.b.x0 - b.b.x0);
      let cur = null;
      for (const w of r.ws) {
        const h = w.b.y1 - w.b.y0;
        if (cur && w.b.x0 - cur.x1 <= Math.max(10, 0.65 * Math.max(h, cur.h))) { cur.s += ' ' + w.s; cur.x1 = w.b.x1; cur.h = Math.max(cur.h, h); cur.y1 = Math.max(cur.y1, w.b.y1); }
        else { if (cur) items.push(cur); cur = { s: w.s, x0: w.b.x0, x1: w.b.x1, y1: w.b.y1, h }; }
      }
      if (cur) items.push(cur);
    }
    return items.map(i => ({ s: i.s, x: i.x0 / scale, y: (H - i.y1) / scale, w: (i.x1 - i.x0) / scale }));
  }

  /* ============================== in the browser ============================== */
  // The readers: one for every two of the PC's cores, three at most, each reading its own pages. They stay for the visit.
  let lanes = null;
  function workers() {
    if (!lanes) lanes = (async () => {
      if (!self.Tesseract) await new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = CFG.script; s.onload = res;
        s.onerror = () => rej(new Error("the tool that reads letters off a picture couldn't be downloaded (check the connection, then drop the file again)"));
        document.head.appendChild(s);
      });
      const n = Math.max(1, Math.min(3, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
      return Promise.all(Array.from({ length: n }, () => self.Tesseract.createWorker('eng', 1, { langPath: CFG.lang })));
    })().catch(e => { lanes = null; throw e; });
    return lanes;
  }
  // A page drawn at a scale, turned by rot degrees from how the PDF holds it, as black ink on white
  async function drawn(doc, n, scale, rot) {
    const page = await doc.getPage(n), vp = page.getViewport({ scale, rotation: ((page.rotate || 0) + rot) % 360 });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    // drawn as for printing: drawing for the screen waits on the browser's next frame, which never comes while the
    // tab isn't the one in front, and a long read would stop until someone came back to it
    await page.render({ canvasContext: g, viewport: vp, intent: 'print' }).promise;
    const im = g.getImageData(0, 0, c.width, c.height), d = im.data, bits = ink(d, c.width, c.height, scale);
    for (let p = 0, i = 0; p < bits.length; p++, i += 4) { d[i] = d[i + 1] = d[i + 2] = bits[p] ? 0 : 255; d[i + 3] = 255; }
    g.putImageData(im, 0, 0);
    c.bits = bits;
    return c;
  }
  // mode 11 finds text wherever it is on a page (a form, not paragraphs); 7 reads one line. The picture goes as a PNG
  // made here and now: handed a canvas, the tool asks the browser for one later, which waits on the tab being in front.
  async function letters(w, canvas, mode) {
    await w.setParameters({ tessedit_pageseg_mode: mode });
    return (await w.recognize(canvas.toDataURL('image/png'))).data;
  }
  const realWords = data => data.words.filter(x => x.confidence > 80 && /^[A-Za-z]{4,}$/.test(x.text)).length;
  // Which way up the document is, from its first page: the first turn that reads as words, else the one that reads best
  async function wayUp(w, doc) {
    let best = null;
    // lines running down the page as it is held: it's on its side, so those two turns are tried first
    const held = await drawn(doc, 1, CFG.probe, 0), side = stripes(held.bits, held.width, held.height) < 0.7;
    for (const rot of side ? [90, 270, 0, 180] : [0, 180, 90, 270]) {
      const data = await letters(w, rot ? await drawn(doc, 1, CFG.probe, rot) : held, '11'), good = realWords(data);
      if (good >= 12 && data.confidence >= 65) return rot;
      if (!best || good > best.good) best = { rot, good };
    }
    if (best.good < 3) throw new Error('no letters could be read off its pages');
    return best.rot;
  }
  // One page's pieces of text. A page full of marks with no real word among them is text the other way up (the terms
  // behind a PO printed sideways) or not text at all: it's left empty, so its noise never reaches a reader. Page 1 is
  // the page the way up was told from, and is always kept.
  async function readPage(w, doc, n, rot) {
    // told before the long read is spent on it: its lines run down the page, and the middle of it reads as no words
    if (n > 1) {
      const pc = await drawn(doc, n, CFG.probe, rot);
      if (stripes(pc.bits, pc.width, pc.height) < 0.6) {
        const z = document.createElement('canvas'); z.width = Math.round(pc.width * 0.4); z.height = Math.round(pc.height * 0.4);
        z.getContext('2d').drawImage(pc, Math.round(pc.width * 0.3), Math.round(pc.height * 0.3), z.width, z.height, 0, 0, z.width, z.height);
        if (realWords(await letters(w, z, '11')) < 3) return [];
      }
    }
    const c = await drawn(doc, n, CFG.scale, rot), data = await letters(w, c, '11');
    if (n > 1 && data.words.length >= 15 && realWords(data) < 3) return [];
    const words = data.words.filter(x => x.text.trim()).map(x => ({ s: x.text.trim(), b: x.bbox, conf: x.confidence }));
    // figures and codes it isn't sure of are read again on their own at three times the size, and the surer reading kept
    // (never one with fewer figures in it: "5pc" read again as "Spc" is no better)
    const doubt = words.filter(x => (x.conf < 85 && /[\d/]/.test(x.s)) || (x.conf < 40 && x.s.length <= 4)).slice(0, 80);
    for (const x of doubt) {
      const pad = 10, cw = x.b.x1 - x.b.x0 + 2 * pad, ch = x.b.y1 - x.b.y0 + 2 * pad, k = 3;
      const z = document.createElement('canvas'); z.width = cw * k; z.height = ch * k;
      const g = z.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, z.width, z.height);
      g.drawImage(c, x.b.x0 - pad, x.b.y0 - pad, cw, ch, 0, 0, cw * k, ch * k);
      const again = await letters(w, z, '7'), t = again.text.trim();
      const figures = v => (v.match(/\d/g) || []).length;
      if (t && !/\s/.test(t) && again.confidence > x.conf && figures(t) >= figures(x.s)) { x.s = t; x.conf = again.confidence; }
    }
    return group(words, c.height, CFG.scale);
  }
  // Every page's pieces of text, [[{ s, x, y, w }]]. opts.check() is called between pages and may throw to stop;
  // opts.step(done, of) says how far it is (0 while getting ready).
  async function read(doc, opts) {
    opts = opts || {};
    const check = opts.check || (() => {}), step = opts.step || (() => {});
    step(0, doc.numPages);
    const ws = await workers();
    check();
    const rot = await wayUp(ws[0], doc);
    const out = new Array(doc.numPages);
    let next = 1, done = 0;
    const lane = async w => {
      for (;;) {
        const n = next++;
        if (n > doc.numPages) return;
        check();
        out[n - 1] = await readPage(w, doc, n, rot);
        step(++done, doc.numPages);
      }
    };
    await Promise.all(ws.map(lane));
    return out;
  }

  return { CFG, ink, stripes, group, read };
});
