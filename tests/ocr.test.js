const test = require('node:test');
const assert = require('node:assert/strict');
const Ocr = require('../ocr.js');

// a white page of W x H pixels, with rectangles of one gray painted on it
function page(W, H, rects) {
  const d = new Uint8Array(W * H * 4).fill(255);
  for (const [x0, y0, w, h, v] of rects) for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const i = (y * W + x) * 4; d[i] = d[i + 1] = d[i + 2] = v; }
  return d;
}
const at = (bits, W, x, y) => bits[y * W + x];

test('ink: letters stay, a form\'s rules and boxes go', () => {
  const W = 400, H = 200;
  // a box (rules 2 px thick, 300 across and 120 down) with a letter's stroke inside it, close to the rule
  const bits = Ocr.ink(page(W, H, [[40, 30, 300, 2, 0], [40, 150, 300, 2, 0], [40, 30, 2, 122, 0], [338, 30, 2, 122, 0], [60, 60, 6, 30, 0], [60, 60, 20, 6, 0]]), W, H, 4);
  assert.equal(at(bits, W, 200, 30), 0, 'the top rule');
  assert.equal(at(bits, W, 40, 90), 0, 'the left rule');
  assert.equal(at(bits, W, 62, 75), 1, 'the letter\'s upright');
  assert.equal(at(bits, W, 75, 62), 1, 'the letter\'s bar');
  assert.equal(at(bits, W, 100, 100), 0, 'white stays white');
});

test('ink: white headings on a gray bar are letters, the bar and a row\'s light shading are not', () => {
  const W = 400, H = 200;
  const bits = Ocr.ink(page(W, H, [[20, 20, 360, 40, 120], [60, 30, 8, 20, 255], [20, 120, 360, 40, 210], [60, 130, 8, 20, 0]]), W, H, 4);
  assert.equal(at(bits, W, 63, 40), 1, 'the white letter on the bar');
  assert.equal(at(bits, W, 200, 40), 0, 'the bar');
  assert.equal(at(bits, W, 63, 140), 1, 'the dark letter on the shading');
  assert.equal(at(bits, W, 200, 140), 0, 'the shading');
});

test('group: words a space apart on one line are one piece; positions in points, y up from the bottom', () => {
  const w = (s, x0, y0, x1, y1) => ({ s, b: { x0, y0, x1, y1 } });
  const items = Ocr.group([w('IF', 880, 100, 900, 128), w('CANCELLED', 736, 100, 868, 128), w('NOT', 912, 101, 960, 128), w('RECEIVED', 1016, 100, 1140, 128),
    w('4800', 2900, 1232, 2960, 1260), w('', 10, 10, 20, 20)], 2448, 4);
  assert.deepEqual(items.map(i => i.s), ['CANCELLED IF NOT', 'RECEIVED', '4800'], 'a wider gap starts a new piece, as a PDF\'s text runs do');
  assert.deepEqual([items[0].x, items[0].y, items[0].w], [184, 580, 56]);
  assert.deepEqual([items[2].x, items[2].y], [725, 297]);
});

test('stripes: lines of text across the page score high, the same lines on their side score low', () => {
  const W = 300, H = 300, lines = new Uint8Array(W * H), side = new Uint8Array(W * H);
  // ten lines of "text": bars of ink 8 pixels thick with gaps in them where words end
  for (let k = 0; k < 10; k++) for (let t = 0; t < 8; t++) for (let x = 20; x < 280; x++) if (x % 37 > 6) { lines[(20 + k * 26 + t) * W + x] = 1; side[x * W + (20 + k * 26 + t)] = 1; }
  assert.ok(Ocr.stripes(lines, W, H) > 2, 'across: ' + Ocr.stripes(lines, W, H));
  assert.ok(Ocr.stripes(side, W, H) < 0.5, 'on its side: ' + Ocr.stripes(side, W, H));
  assert.equal(Ocr.stripes(new Uint8Array(W * H), W, H), 1, 'a blank page says nothing either way');
});
