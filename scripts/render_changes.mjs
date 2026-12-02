// Малює картинки змін для всіх черг із changes.json (його пише import_external.mjs).
// Результат: <outDir>/<регіон>/gpv-<N>-<M>.png, наприклад out/kyiv-region/gpv-3-2.png
// Використання: node scripts/render_changes.mjs [changes.json] [outDir]
// Тест конвеєра без реальних змін: RENDER_TEST="kyiv-region/GPV3.2" (у outDir/_test/..., прошивка цього не читає)
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { renderChangePng } from './render_change.mjs';

const file = process.argv[2] || 'changes.json';
const outDir = process.argv[3] || 'out';
const MAX = Number(process.env.RENDER_MAX || 400);   // запобіжник: не більше стількох картинок за запуск
let changes = JSON.parse(await fs.readFile(file, 'utf8').catch(() => '[]'));

if (process.env.RENDER_TEST) {
  const [region, group] = process.env.RENDER_TEST.split('/');
  const d = JSON.parse(await fs.readFile(path.join('data', region + '.json'), 'utf8'));
  const days = Object.keys(d.fact.data).sort();
  const nw = d.fact.data[days[0]][group];
  const old = { ...nw };
  for (const k of ['8', '9', '15', '21']) old[k] = nw[k] === 'no' ? 'yes' : 'no';
  changes = [{ region: '_test/' + region, regionName: d.regionAffiliation, updated: d.fact.update || '', groups: [{ group, today: { ts: Number(days[0]), old, new: nw }, tomorrow: null }] }];
}

const slug = g => 'gpv-' + g.slice(3).replace('.', '-') + '.png';
const total = changes.reduce((n, r) => n + r.groups.length, 0);
if (!total) { console.log('Немає змін для малювання'); process.exit(0); }
const browser = await chromium.launch();
let n = 0, failed = 0;
for (const r of changes) {
  const dir = path.join(outDir, r.region);
  await fs.mkdir(dir, { recursive: true });
  for (const g of r.groups) {
    if (n >= MAX) { console.warn(`[!] ліміт ${MAX} картинок, решту пропущено`); break; }
    try {
      const spec = { region: r.region, regionName: r.regionName.replace(/\s*\(ДТЕК\)/, '').replace(/ \(ЦЕК, [^)]*\)/, ' (ЦЕК)'), group: g.group, updated: r.updated, today: g.today, tomorrow: g.tomorrow };
      await fs.writeFile(path.join(dir, slug(g.group)), await renderChangePng(browser, spec));
      n++;
    } catch (e) { failed++; console.warn(`[!] ${r.region} ${g.group}: ${e.message}`); }
  }
}
await browser.close();
console.log(`Намальовано: ${n}, помилок: ${failed}`);
process.exit(failed && !n ? 1 : 0);
