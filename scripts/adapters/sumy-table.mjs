// Сумиобленерго публікує графік картинкою (таблиця «Підчерга | Діапазони відключень», у кожній клітинці «14:00 - 18:00»).
// Розбираємо без OCR-бібліотек: знаходимо клітинки за кольором, ріжемо рядок часу на окремі символи й порівнюємо цифри
// з еталонами (sumy-glyphs.json, зняті з реальної картинки). Цифра, що не схожа на жоден еталон (інша, ніж у еталонах), = помилка:
// краще не оновити дані, ніж записати вгадане.
import { decodePng } from './png.mjs';

const GW = 12, GH = 16;
const lum = c => (c[0] + c[1] + c[2]) / 3;

export function findBoxes(img) {
  const { w, h } = img;
  const isBox = (x, y) => { const c = img.at(x, y); return c[0] >= 235 && c[1] >= 235; };
  const bands = []; let s = -1;
  for (let y = 225; y <= h; y++) {
    let n = 0;
    if (y < h) for (let x = 195; x < w - 36; x++) if (isBox(x, y)) n++;
    const on = y < h && n >= 100;
    if (on && s < 0) s = y;
    if (!on && s >= 0) { if (y - s >= 60) bands.push([s, y - 1]); s = -1; }
  }
  return bands.map(([y0, y1]) => {
    const cols = []; let sx = -1;
    for (let x = 195; x <= w - 36; x++) {
      const on = x < w - 36 && isBox(x, y0 + 4);
      if (on && sx < 0) sx = x;
      if (!on && sx >= 0) { if (x - sx >= 100) cols.push([sx, x - 1]); sx = -1; }
    }
    return { y0, y1, cols };
  });
}

// Символи рядка часу клітинки: [{bbox, grid}], де grid - бітова сітка GWxGH
export function glyphsOf(img, y0, y1, x0, x1) {
  const dark = (x, y) => lum(img.at(x, y)) < 110;
  const yEnd = y0 + Math.round((y1 - y0 + 1) * 0.6);
  const runs = []; let rs = -1;
  for (let x = x0 + 4; x <= x1 - 4 + 1; x++) {
    let any = false;
    if (x <= x1 - 4) for (let y = y0 + 4; y < yEnd; y++) if (dark(x, y)) { any = true; break; }
    if (any && rs < 0) rs = x;
    if (!any && rs >= 0) { runs.push([rs, x - 1]); rs = -1; }
  }
  return runs.map(([a, z]) => {
    let ys = 1e9, ye = -1;
    for (let y = y0 + 4; y < yEnd; y++) for (let x = a; x <= z; x++) if (dark(x, y)) { ys = Math.min(ys, y); ye = Math.max(ye, y); }
    const gw = z - a + 1, gh = ye - ys + 1;
    let bits = '';
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      let n = 0, t = 0;
      const xa = a + Math.floor(i * gw / GW), xb = a + Math.max(Math.floor((i + 1) * gw / GW), Math.floor(i * gw / GW) + 1);
      const ya = ys + Math.floor(j * gh / GH), yb = ys + Math.max(Math.floor((j + 1) * gh / GH), Math.floor(j * gh / GH) + 1);
      for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) { t++; if (dark(x, y)) n++; }
      bits += n * 2 >= t ? '1' : '0';
    }
    return { w: gw, h: gh, bits };
  });
}

const dist = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++; return d; };

// 11 символів «HH:MM - HH:MM» -> [початок, кінець] у хвилинах
export function readTime(gl, tpl) {
  if (gl.length !== 11) throw new Error('у клітинці ' + gl.length + ' символів замість 11');
  const maxH = Math.max(...gl.map(g => g.h));
  const digitAt = i => {
    const g = gl[i];
    if (g.h < maxH * 0.8) throw new Error('символ ' + i + ' не схожий на цифру');
    let best = null, bd = 1e9, second = 1e9;
    for (const [d, t] of Object.entries(tpl)) {
      const dd = dist(g.bits, t.bits) + Math.abs(g.w - t.w) * 3;
      if (dd < bd) { second = bd; bd = dd; best = d; } else if (dd < second) second = dd;
    }
    if (bd > 14 || second - bd < 12) throw new Error('цифру не розпізнано (відстань ' + bd + ')');
    return +best;
  };
  const num = i => digitAt(i) * 10 + digitAt(i + 1);
  const start = [num(0), digitAt(3) * 10 + digitAt(4)], end = [num(6), digitAt(9) * 10 + digitAt(10)];
  const a = start[0] * 60 + start[1], b = end[0] === 0 && !end[1] ? 1440 : end[0] * 60 + end[1];
  if (a >= b || a % 30 || b % 30 || b > 1440) throw new Error(`дивний інтервал ${start.join(':')}-${end.join(':')}`);
  return [a, b];
}

// PNG -> { "GPV1.1": [[початок, кінець], ...], ... }
export function parseSumyPng(buf, tpl) {
  const img = decodePng(buf);
  const rows = findBoxes(img);
  if (rows.length !== 12) throw new Error('рядків ' + rows.length + ' замість 12');
  const out = {};
  rows.forEach((r, i) => {
    out[`GPV${Math.floor(i / 2) + 1}.${(i % 2) + 1}`] = r.cols.map(([x0, x1]) => readTime(glyphsOf(img, r.y0, r.y1, x0, x1), tpl));
  });
  return out;
}
