// Сумиобленерго: графік публікується картинкою в новинах (https://www.soe.com.ua/press-service/news, категорія «ГПВ»).
// Поле date новини = доба, на яку діє графік; найновіша (за createdAt) новина на добу перемагає.
// Картинку розбирає sumy-table.mjs; нерозпізнана цифра чи незвична сітка = помилка, наявні дані не затираються.
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseSumyPng } from './sumy-table.mjs';
import { kyivParts, kyivMidnight, hoursFromHalves } from './kyiv.mjs';

const NEWS = 'https://www.soe.com.ua/press-service/news';
const UA = { 'user-agent': 'outage-data-import (github.com/AlexSoft132/outage-data)' };
const TPL = JSON.parse(await fs.readFile(new URL('./sumy-glyphs.json', import.meta.url), 'utf8'));
const IMG_RE = /uploads\/public\/news\/([0-9a-f]{32})\.png/;

async function getBuf(url, max, fixture) {
  if (process.env.EXTERNAL_BASE_DIR) return await fs.readFile(path.join(process.env.EXTERNAL_BASE_DIR, fixture));
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length > max) throw new Error('відповідь завелика');
  return b;
}

// Сторінка новин (Next.js): новини зі змістом або вбудованим, або як посилання "$NN" на окремий фрагмент потоку
export function parseNews(raw) {
  const s = raw.replace(/\\"/g, '"').replace(/\\u003c/g, '<').replace(/\\u003e/g, '>').replace(/\\n/g, '\n');
  const items = [];
  const re = /\{"id":(\d+),"categories":\[[^\]]*?"name":"ГПВ".*?"title":"([^"]*)".*?"content":\{"content":"([\s\S]*?)"\},"createdAt":"([^"]+)","updatedAt":"[^"]*","date":"(\d{4}-\d{2}-\d{2})"/g;
  let m;
  while ((m = re.exec(s))) {
    let body = m[3];
    const ref = /^\$([0-9a-f]+)$/.exec(body);
    if (ref) {
      const hdr = new RegExp('(?<![0-9A-Za-z])' + ref[1] + ':T[0-9a-f]+,').exec(s);
      if (!hdr) continue;
      const rest = s.slice(hdr.index + hdr[0].length);
      const next = /(?<![0-9A-Za-z])[0-9a-f]+:T[0-9a-f]+,/.exec(rest);
      body = next ? rest.slice(0, next.index) : rest.slice(0, 8000);
    }
    const img = IMG_RE.exec(body);
    if (img) items.push({ id: +m[1], title: m[2], createdAt: m[4], date: m[5], hash: img[1] });
  }
  return items;
}

export async function loadSumy() {
  const today = kyivParts(Date.now()).date;
  const raw = (await getBuf(NEWS, 3_000_000, 'sumy-news.html')).toString('utf8');
  const items = parseNews(raw);
  const byDay = new Map();
  for (const it of items) {
    if (it.date < today) continue;
    if (!byDay.has(it.date) || byDay.get(it.date).createdAt < it.createdAt) byDay.set(it.date, it);
  }
  const dates = [...byDay.keys()].sort().slice(0, 2);
  if (!dates.length) throw new Error('на сайті немає графіка на сьогодні чи завтра');
  const data = {};
  let upd = '';
  for (const d of dates) {
    const it = byDay.get(d);
    const png = await getBuf(`https://www.soe.com.ua/uploads/public/news/${it.hash}.png`, 4_000_000, `sumy-${it.hash}.png`);
    const table = parseSumyPng(png, TPL);
    const day = {};
    for (let a = 1; a <= 6; a++) for (let b = 1; b <= 2; b++) {
      const g = `GPV${a}.${b}`, halves = new Array(48).fill(false);
      for (const [x, y] of table[g] || []) for (let i = x / 30; i < y / 30; i++) halves[i] = true;
      day[g] = hoursFromHalves(halves);
    }
    data[String(kyivMidnight(d))] = day;
    if (it.createdAt > upd) upd = it.createdAt;
  }
  const keys = Object.keys(data).sort();
  return { fact: { data, update: kyivParts(Date.parse(upd)).stamp, today: Number(keys[0]) } };
}
