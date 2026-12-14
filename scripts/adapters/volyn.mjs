// Волиньобленерго: PNG-таблиця з API inneti (api-voe-poweron.inneti.net) -> fact.data[<доба>][GPVx.y][1..24].
// День беремо з архіву (dateGraph того ж файлу), не з ключа «today» і не з тексту картинки. Картинку читаємо за кольорами клітинок:
// #b9c8d7 - світло є, #446e9b - немає. Інший колір клітинки або несподівана сітка = помилка (існуючі дані не затираються).
import fs from 'node:fs/promises';
import path from 'node:path';
import { decodePng } from './png.mjs';
import { kyivParts, kyivMidnight, hoursFromHalves } from './kyiv.mjs';

const BASE = 'https://api-voe-poweron.inneti.net';
const UA = { 'user-agent': 'outage-data-import (github.com/AlexSoft132/outage-data)' };
const LIGHT = [185, 200, 215], DARK = [68, 110, 155];
const near = (c, t) => Math.abs(c[0] - t[0]) <= 4 && Math.abs(c[1] - t[1]) <= 4 && Math.abs(c[2] - t[2]) <= 4;
const classify = c => (near(c, LIGHT) ? 1 : near(c, DARK) ? 2 : 0);

async function getBuf(url, max) {
  if (process.env.EXTERNAL_BASE_DIR) {
    const name = url.includes('archive_gpv_graphs') ? 'volyn-archive.json' : path.basename(url.split('?')[0]);
    return await fs.readFile(path.join(process.env.EXTERNAL_BASE_DIR, name));
  }
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length > max) throw new Error('відповідь завелика');
  return b;
}

function runs(len, kind, minLen) {   // суцільні відрізки клітинок довші за minLen
  const out = []; let s = -1;
  for (let i = 0; i <= len; i++) {
    const k = i < len ? kind(i) : 0;
    if (k && s < 0) s = i;
    if (!k && s >= 0) { if (i - s >= minLen) out.push([s, i - 1]); s = -1; }
  }
  return out;
}


// PNG -> { "GPV1.1": {"1": "yes", ...}, ... }; кидає помилку, якщо сітка не така, як очікується
export function parseGrid(img) {
  const { w, h } = img;
  // колонки даних: перший рядок нижче шапки, де підряд 25-27 клітинок завширшки 55..70 пікселів (підписи черги + 24 години); беремо останні 24
  let xs = null;
  for (let y = 250; y < h && !xs; y += 7) {
    const r = runs(w, x => classify(img.at(x, y)), 55).filter(([a, b]) => b - a + 1 <= 70);
    if (r.length >= 25 && r.length <= 27) xs = r.slice(-24);
  }
  if (!xs) throw new Error('не знайдено колонки годин');
  if (xs.some(([a, b]) => b - a + 1 < 55 || b - a + 1 > 70)) throw new Error('несподівана ширина клітинок');
  // рядки: вертикальне сканування через центр другої колонки даних
  const xc = Math.round((xs[1][0] + xs[1][1]) / 2);
  // клітинки даних мають висоту 54..62, клітинки шапки (години) вищі: їх відкидаємо
  const ys = runs(h, y => classify(img.at(xc, y)), 40).filter(([a, b]) => b - a + 1 >= 54 && b - a + 1 <= 62);
  if (ys.length !== 24) throw new Error('рядків клітинок ' + ys.length + ' замість 24');
  const slots = {};   // група -> 48 півгодин (true = немає світла)
  for (let r = 0; r < 24; r++) {
    const q = r % 12, g = 'GPV' + (Math.floor(q / 2) + 1) + '.' + ((q % 2) + 1);
    const yc = Math.round((ys[r][0] + ys[r][1]) / 2);
    slots[g] = slots[g] || new Array(48);
    for (let c = 0; c < 24; c++) {
      const k = classify(img.at(Math.round((xs[c][0] + xs[c][1]) / 2), yc));
      if (!k) throw new Error(`клітинка ${r}/${c}: невідомий колір`);
      slots[g][(r < 12 ? 0 : 24) + c] = k === 2;
    }
  }
  const res = {};
  for (const g of Object.keys(slots).sort((a, b) => parseFloat(a.slice(3)) - parseFloat(b.slice(3)))) res[g] = hoursFromHalves(slots[g]);
  return res;
}

export async function loadVolyn() {
  const now = Date.now();
  const today = kyivParts(now).date, yesterday = kyivParts(now - 86400e3).date;
  const arch = JSON.parse((await getBuf(`${BASE}/api/archive_gpv_graphs?dateGraph[after]=${yesterday}`, 2_000_000)).toString('utf8'));
  const items = Array.isArray(arch?.['hydra:member']) ? arch['hydra:member'] : null;
  if (!items) throw new Error('архів: немає hydra:member');
  const best = new Map();   // дата -> запис з найбільшим id (остання версія)
  for (const it of items) {
    const date = /^(\d{4}-\d{2}-\d{2})T/.exec(String(it?.dateGraph))?.[1];
    const url = it?.imageUrl?.contentUrl;
    if (!date || date < today || !Number.isInteger(it.id) || typeof url !== 'string' || !/^\/media\/[\w\/.-]+\.png$/i.test(url)) continue;
    if (!best.has(date) || best.get(date).id < it.id) best.set(date, it);
  }
  const dates = [...best.keys()].sort().slice(0, 2);   // сьогодні і завтра
  if (!dates.length) throw new Error('в архіві немає графіка на сьогодні чи завтра');
  const data = {};
  let created = '';
  for (const d of dates) {
    const it = best.get(d);
    const img = decodePng(await getBuf(BASE + it.imageUrl.contentUrl, 3_000_000));
    if (img.w !== 1750 || img.h !== 2250) throw new Error(`несподіваний розмір картинки ${img.w}x${img.h}`);
    data[String(kyivMidnight(d))] = parseGrid(img);
    if (String(it.dateCreate) > created) created = String(it.dateCreate);
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(created);   // dateCreate: київський час із позначкою UTC
  const keys = Object.keys(data).sort();
  return { fact: { data, update: m ? `${m[3]}.${m[2]}.${m[1]} ${m[4]}` : '', today: Number(keys[0]) } };
}
