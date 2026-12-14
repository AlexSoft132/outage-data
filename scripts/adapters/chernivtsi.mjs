// Чернівціобленерго: сайт oblenergo.cv.ua закритий Cloudflare для GitHub (403), тому графік забирає скрипт на сервері в Україні
// (lw-server, ext/chernivtsi.py, cron) і віддає готовий JSON: https://api.light-watcher.pp.ua/ext/chernivtsi.json
//   { "updated": "2026-12-14T11:30", "days": { "2026-12-14": { "1": "48 символів: . світло, # немає, m можливо (сіра зона)" } } }
// 12 груп без підчерг -> GPV<n>.1 (як у Києва).
import fs from 'node:fs/promises';
import path from 'node:path';
import { kyivParts, kyivMidnight } from './kyiv.mjs';

const URL_ = process.env.CHERNIVTSI_URL || 'https://api.light-watcher.pp.ua/ext/chernivtsi.json';
const MAX_AGE_H = 3;   // цей JSON оновлюється cron-ом кожні кілька хвилин; старіший за 3 год = скрипт не працює

// пара півгодин -> статус години в значеннях ДТЕК; «m» (сіра зона) разом із «#» дає «no»: гарантоване відключення переважає
function hourStatus(a, b) {
  if (a === '#' && b === '#') return 'no';
  if (a === '#' && b === 'm' || a === 'm' && b === '#') return 'no';
  if (a === '#') return 'first';
  if (b === '#') return 'second';
  if (a === 'm' && b === 'm') return 'maybe';
  if (a === 'm') return 'mfirst';
  if (b === 'm') return 'msecond';
  return 'yes';
}

export async function loadChernivtsi() {
  let src;
  if (process.env.EXTERNAL_BASE_DIR) src = JSON.parse(await fs.readFile(path.join(process.env.EXTERNAL_BASE_DIR, 'chernivtsi.json'), 'utf8'));
  else {
    const r = await fetch(URL_, { headers: { 'user-agent': 'outage-data-import (github.com/AlexSoft132/outage-data)' }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    src = JSON.parse(await r.text());
  }
  const today = kyivParts(Date.now()).date;
  const [d0, hm] = String(src.updated).split('T');
  const upd = kyivMidnight(d0) * 1000 + (+hm.slice(0, 2) * 60 + +hm.slice(3, 5)) * 60000;
  if (!Number.isFinite(upd)) throw new Error('некоректне поле updated');
  if (!process.env.EXTERNAL_BASE_DIR && Date.now() - upd > MAX_AGE_H * 3600e3) throw new Error('дані застарілі: ' + src.updated);
  const dates = Object.keys(src.days || {}).filter(d => d >= today).sort().slice(0, 2);
  if (!dates.length) throw new Error('немає графіка на сьогодні чи завтра');
  const data = {};
  for (const d of dates) {
    const day = {};
    for (let g = 1; g <= 12; g++) {
      const s = src.days[d][String(g)];
      if (typeof s !== 'string' || !/^[.#m]{48}$/.test(s)) throw new Error(`група ${g}: некоректний рядок`);
      const hours = {};
      for (let k = 0; k < 24; k++) hours[String(k + 1)] = hourStatus(s[2 * k], s[2 * k + 1]);
      day[`GPV${g}.1`] = hours;
    }
    data[String(kyivMidnight(d))] = day;
  }
  const keys = Object.keys(data).sort();
  return { fact: { data, update: kyivParts(upd).stamp, today: Number(keys[0]) } };
}
