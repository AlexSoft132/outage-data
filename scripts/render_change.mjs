// Малює PNG «що змінилося у графіку» у стилі оригінальних картинок (шаблони з github.com/uapowerguardkit/outage-data-ua, MIT).
// Червоне - додане відключення, зелене - скасоване. Вхід: { region, regionName, group, updated, today:{ts,old,new}, tomorrow?:{ts,old|null,new} },
// де old/new - об'єкти годин {"1":"yes",...,"24":"no"} (формат fact.data[доба][група]).
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE = pathToFileURL(path.join(HERE, '..', 'templates', 'html', 'emergency-template.html')).href;
const TIME_ZONE = {};
for (let h = 1; h <= 24; h++) {
  const a = String(h - 1).padStart(2, '0'), b = String(h).padStart(2, '0');
  TIME_ZONE[h] = [`${a}-${b}`, `${a}:00`, `${b}:00`];
}
const PRESET = {
  days: {}, days_mini: {}, sch_names: {}, time_zone: TIME_ZONE,
  time_type: { yes: 'Світло є', maybe: 'Можливо відключення', no: 'Світла немає', first: 'Світла не буде перші 30 хв.', second: 'Світла не буде другі 30 хв', mfirst: 'Світла можливо не буде перші 30 хв.', msecond: 'Світла можливо не буде другі 30 хв' },
};

// Статус години -> [перша половина, друга половина]: 1 відключення, 0 світло, 2 можливо
export function halves(st) {
  switch (st) {
    case 'no': return [1, 1];
    case 'first': return [1, 0];
    case 'second': return [0, 1];
    case 'maybe': return [2, 2];
    case 'mfirst': return [2, 0];
    case 'msecond': return [0, 2];
    default: return [0, 0];
  }
}

// Для кожної години: стан кожної половини "add" | "del" | null
export function diffHours(oldDay, newDay) {
  const out = [];
  for (let h = 1; h <= 24; h++) {
    const o = halves(oldDay?.[h]), n = halves(newDay?.[h]);
    out.push([0, 1].map(i => (!oldDay ? null : n[i] === 1 && o[i] !== 1 ? 'add' : o[i] === 1 && n[i] !== 1 ? 'del' : null)));
  }
  return out;
}

export async function renderChangePng(browser, spec) {
  const day = d => d.new;
  const fact = { data: { [spec.today.ts]: { [spec.group]: spec.today.new } }, update: spec.updated, today: spec.today.ts };
  if (spec.tomorrow) fact.data[spec.tomorrow.ts] = { [spec.group]: spec.tomorrow.new };
  const data = {
    regionId: spec.region, regionAffiliation: spec.regionName || null, lastUpdated: new Date().toISOString(),
    fact, preset: { ...PRESET, data: { [spec.group]: {} }, updateFact: spec.updated }, meta: {},
  };
  const diffs = [diffHours(spec.today.old, spec.today.new)];
  if (spec.tomorrow) diffs.push(diffHours(spec.tomorrow.old, spec.tomorrow.new));
  const page = await browser.newPage({ viewport: { width: 1325, height: 500 }, deviceScaleFactor: 1 });
  try {
    await page.addInitScript(([d, g]) => { window.__SCHEDULE__ = d; window.__GPV_KEY__ = g; }, [data, spec.group]);
    await page.goto(TEMPLATE, { waitUntil: 'load' });
    await page.waitForSelector('#today[data-schedule-ready="true"]', { timeout: 10000 });
    await page.evaluate((diffs) => {
      const h1 = document.querySelector('.container > h1');
      if (h1) h1.firstChild.nodeValue = h1.firstChild.nodeValue.replace('Графік відключень', 'Оновлено графік відключень');
      const st = document.createElement('style');
      st.textContent = '.chg-wrap{position:absolute;inset:0;display:flex;pointer-events:none}.chg-wrap i{flex:1}' +
        '.chg-add{background:rgba(239,75,85,.62)}.chg-del{background:rgba(60,207,116,.62)}#today td{position:relative}';
      document.head.appendChild(st);
      const rows = document.querySelectorAll('#today tbody tr');
      rows.forEach((tr, ri) => {
        const tds = tr.querySelectorAll('td');
        tds.forEach((td, hi) => {
          const d = diffs[ri]?.[hi];
          if (!d || (!d[0] && !d[1])) return;
          const w = document.createElement('div'); w.className = 'chg-wrap';
          for (const s of d) { const i = document.createElement('i'); if (s) i.className = 'chg-' + s; w.appendChild(i); }
          td.appendChild(w);
        });
      });
      const leg = document.querySelector('.legend');
      if (leg) {
        for (const [c, t] of [['chg-del', 'Скасовано відключення'], ['chg-add', 'Додано відключення']]) {
          const it = document.createElement('div'); it.className = 'legend-item';
          it.innerHTML = '<span class="legend-box ' + c + '" style="display:inline-block"></span> ' + t;
          leg.insertBefore(it, leg.firstChild);
        }
      }
    }, diffs);
    return await page.locator('.container').screenshot({ type: 'png' });
  } finally { await page.close(); }
}
