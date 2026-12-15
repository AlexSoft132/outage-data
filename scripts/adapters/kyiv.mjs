// Київський час для адаптерів (літній/зимовий через Intl)
export function kyivParts(ms) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ms)).reduce((o, x) => (o[x.type] = x.value, o), {});
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}`, stamp: `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}` };
}
// "2026-12-14" -> unix-час київської півночі цієї дати
export function kyivMidnight(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t0 = Date.UTC(y, m - 1, d);
  for (const off of [3, 2]) { const k = kyivParts(t0 - off * 3600e3); if (k.date === dateStr && k.hm === '00:00') return (t0 - off * 3600e3) / 1000; }
  throw new Error('не вдалося визначити північ ' + dateStr);
}
// 48 півгодин (true = немає світла) -> години 1..24 у значеннях ДТЕК
export function hoursFromHalves(h) {
  const o = {};
  for (let k = 0; k < 24; k++) { const a = h[2 * k], b = h[2 * k + 1]; o[String(k + 1)] = a && b ? 'no' : a ? 'first' : b ? 'second' : 'yes'; }
  return o;
}

// Якщо джерело вказало час оновлення «з майбутнього» (помилка на їхньому боці), підставляємо київський час імпорту.
export function sanitizeUpdate(update, fallbackIso, nowMs = Date.now()) {
  const m = /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2})$/.exec(String(update ?? ''));
  if (!m) return update;
  const t = (kyivMidnight(`${m[3]}-${m[2]}-${m[1]}`) + Number(m[4]) * 3600 + Number(m[5]) * 60) * 1000;
  return t > nowMs + 15 * 60e3 ? kyivParts(Date.parse(fallbackIso)).stamp : update;
}
