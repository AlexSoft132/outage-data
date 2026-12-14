// Миколаївобленерго: JSON API off.energy.mk.ua -> формат fact.data (як у ДТЕК): fact.data[<доба>][GPVx.y][1..24].
// Три запити: черги, півгодинні слоти й активний графік. Усі дані недовірені: розмір відповіді обмежений, структура перевіряється суворо.
//   GET /api/outage-queue/by-type/3  -> [{id, name: "1.1"}, ...]            (id не підряд)
//   GET /api/schedule/time-series    -> [{id, start: "00:00:00", end: "00:30:00"}, ...]  (48 слотів)
//   GET /api/v2/schedule/active      -> [{from, to, series: [{time_series_id, outage_queue_id, type}]}, ...]  (один елемент = одна доба)
// type: OFF і SURE_OFF = немає світла, PROBABLY_OFF = можливо немає, ENABLE = є.
import fs from 'node:fs/promises';
import path from 'node:path';

const BASE = 'https://off.energy.mk.ua';
const MAX_BYTES = 2_000_000;
const OFF = new Set(['OFF', 'SURE_OFF']);

async function getJson(pathname) {
  if (process.env.EXTERNAL_BASE_DIR) {
    const name = 'mykolaiv-' + pathname.split('/').filter(Boolean).slice(-1)[0] + '.json';
    return JSON.parse(await fs.readFile(path.join(process.env.EXTERNAL_BASE_DIR, name), 'utf8'));
  }
  const r = await fetch(BASE + pathname, {
    headers: { 'user-agent': 'outage-data-import (github.com/AlexSoft132/outage-data)', accept: 'application/json' },
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error(`${pathname}: HTTP ${r.status}`);
  const text = await r.text();
  if (text.length > MAX_BYTES) throw new Error(`${pathname}: відповідь завелика`);
  return JSON.parse(text);
}

// "HH:MM:SS" -> номер півгодини 0..47 або -1
function slotIndex(start) {
  const m = /^(\d{2}):(\d{2})/.exec(String(start));
  if (!m) return -1;
  const h = +m[1], mi = +m[2];
  if (h > 23 || (mi !== 0 && mi !== 30)) return -1;
  return h * 2 + (mi === 30 ? 1 : 0);
}

// Статус півгодини -> 0 є, 1 немає, 2 можливо
function half(types) {
  if (types.some(t => OFF.has(t))) return 1;
  if (types.some(t => t === 'PROBABLY_OFF')) return 2;
  return 0;
}

// Дві половини години -> значення ДТЕК (first/second = немає першу/другу половину; m* = можливо)
function hourStatus(a, b) {
  if (a === b) return a === 0 ? 'yes' : a === 1 ? 'no' : 'maybe';
  if (a === 0) return b === 1 ? 'second' : 'msecond';
  if (b === 0) return a === 1 ? 'first' : 'mfirst';
  // одна половина «немає», інша «можливо»: показуємо певне відключення
  return a === 1 ? 'first' : 'second';
}

function kyivStamp(d) {
  const p = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).reduce((o, x) => (o[x.type] = x.value, o), {});
  return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}`;
}

export async function loadMykolaiv() {
  const [queues, series, active] = await Promise.all([
    getJson('/api/outage-queue/by-type/3'), getJson('/api/schedule/time-series'), getJson('/api/v2/schedule/active'),
  ]);
  if (!Array.isArray(queues) || !Array.isArray(series) || !Array.isArray(active)) throw new Error('очікувались масиви');

  const qName = new Map();
  for (const q of queues) {
    if (q && Number.isInteger(q.id) && /^\d{1,2}\.\d$/.test(String(q.name))) qName.set(q.id, 'GPV' + q.name);
  }
  if (!qName.size) throw new Error('немає черг виду N.M');

  const tIdx = new Map();
  for (const t of series) {
    const i = slotIndex(t?.start);
    if (Number.isInteger(t?.id) && i >= 0) tIdx.set(t.id, i);
  }
  if (tIdx.size !== 48) throw new Error('слотів часу ' + tIdx.size + ' замість 48');

  const data = {};
  for (const day of active) {
    const from = Date.parse(day?.from);
    if (!Number.isFinite(from) || !Array.isArray(day?.series)) throw new Error('некоректна доба');
    // from = київська північ у UTC (21:00Z влітку, 22:00Z взимку) = ключ доби
    const ts = String(Math.round(from / 1000));
    const slots = {};   // група -> 48 півгодин -> масив типів
    for (const g of qName.values()) slots[g] = Array.from({ length: 48 }, () => []);
    for (const e of day.series) {
      const g = qName.get(e?.outage_queue_id), i = tIdx.get(e?.time_series_id);
      if (g === undefined || i === undefined || typeof e.type !== 'string') continue;
      slots[g][i].push(e.type);
    }
    const out = {};
    for (const g of Object.keys(slots).sort((a, b) => parseFloat(a.slice(3)) - parseFloat(b.slice(3)))) {
      const h = {};
      for (let k = 0; k < 24; k++) h[String(k + 1)] = hourStatus(half(slots[g][2 * k]), half(slots[g][2 * k + 1]));
      out[g] = h;
    }
    data[ts] = out;
  }
  const keys = Object.keys(data).sort();
  return { fact: { data: Object.fromEntries(keys.map(k => [k, data[k]])), update: kyivStamp(new Date()), today: Number(keys[0]) } };
}
