// Харківобленерго: запасне джерело — офіційний Telegram-канал (публічний перегляд t.me/s/kharkivenergy).
// Кожен пост про ГПВ містить увесь графік області на добу:
//   «… у понеділок, 14 грудня, з 00:00 до 24:00 у Харківській області будуть діяти графіки погодинних відключень (ГПВ).»
//   «1.1 01:00-04:30; 08:00-15:00; 18:30-24:00»   (12 рядків: 1.1 … 6.2)
// Року в тексті немає: беремо з дати публікації. Найновіший пост на добу перемагає.
import fs from 'node:fs/promises';
import path from 'node:path';
import { kyivParts, kyivMidnight, hoursFromHalves } from './kyiv.mjs';

const CHANNEL = 'kharkivenergy';
const MONTHS = { січня: 1, лютого: 2, березня: 3, квітня: 4, травня: 5, червня: 6, липня: 7, серпня: 8, вересня: 9, жовтня: 10, листопада: 11, грудня: 12 };

async function getHtml() {
  if (process.env.EXTERNAL_BASE_DIR) return await fs.readFile(path.join(process.env.EXTERNAL_BASE_DIR, 'kharkiv-' + CHANNEL + '.html'), 'utf8');
  const r = await fetch('https://t.me/s/' + CHANNEL, { headers: { 'user-agent': 'outage-data-import (github.com/AlexSoft132/outage-data)' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`t.me/s/${CHANNEL}: HTTP ${r.status}`);
  const t = await r.text();
  if (t.length > 3_000_000) throw new Error('відповідь завелика');
  return t;
}

const decode = s => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n));
const toText = h => decode(h.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''));

function interval(tok) {
  const m = /^(\d{1,2}):(\d{2})\s*[-–—]\s*(\d{1,2}):(\d{2})$/.exec(tok.trim());
  if (!m) return null;
  const a = +m[1] * 60 + +m[2];
  let b = +m[3] * 60 + +m[4];
  if (b === 0) b = 1440;
  if (a % 30 || b % 30 || a >= b || b > 1440) return null;
  return [a, b];
}

// Текст поста + дата публікації (мс) -> { date, queues } | { date, error } | null, якщо це не графік
export function parsePost(text, postedMs) {
  const d = /(?:понеділок|вівторок|середу|четвер|п'ятницю|п’ятницю|суботу|неділю),?\s+(\d{1,2})\s+([а-яіїє]+)/i.exec(text);
  if (!d || !MONTHS[d[2].toLowerCase()] || !/ГПВ/.test(text)) return null;
  const posted = kyivParts(postedMs).date;   // YYYY-MM-DD
  const month = MONTHS[d[2].toLowerCase()];
  let year = +posted.slice(0, 4);
  if (month < +posted.slice(5, 7) - 6) year++;   // пост у грудні про січень
  const date = `${year}-${String(month).padStart(2, '0')}-${String(+d[1]).padStart(2, '0')}`;
  const queues = {};
  const re = /^\s*([1-6]\.[12])\s+([^\n]+)$/gm;
  let m;
  while ((m = re.exec(text))) {
    const halves = new Array(48).fill(false);
    const body = m[2].trim();
    if (!/^[-–—]+$/.test(body)) {
      for (const tok of body.split(';')) {
        if (!tok.trim()) continue;
        const iv = interval(tok);
        if (!iv) return { date, error: `черга ${m[1]}: не розібрано «${tok.trim()}»` };
        for (let i = iv[0] / 30; i < iv[1] / 30; i++) halves[i] = true;
      }
    }
    queues['GPV' + m[1]] = halves;
  }
  if (Object.keys(queues).length !== 12) return { date, error: `знайдено ${Object.keys(queues).length} черг замість 12` };
  return { date, queues };
}

export async function loadKharkiv() {
  const today = kyivParts(Date.now()).date;
  const html = await getHtml();
  const byDay = new Map();
  const errors = [];
  for (const blk of html.split('tgme_widget_message_wrap').slice(1)) {
    const tm = /<time[^>]*datetime="([^"]+)"/.exec(blk)?.[1];
    const tx = /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(blk)?.[1];
    if (!tm || !tx) continue;
    const t = Date.parse(tm);
    const p = parsePost(toText(tx), t);
    if (!p || p.date < today) continue;
    if (p.error) { errors.push(p.error); continue; }
    if (!byDay.has(p.date) || byDay.get(p.date).t < t) byDay.set(p.date, { t, p });
  }
  const dates = [...byDay.keys()].sort().slice(0, 2);
  if (!dates.length) throw new Error('у каналі ' + CHANNEL + ' немає графіка на сьогодні чи завтра' + (errors.length ? ' (' + errors[0] + ')' : ''));
  const data = {};
  let upd = 0;
  for (const dt of dates) {
    const { t, p } = byDay.get(dt);
    const day = {};
    for (let a = 1; a <= 6; a++) for (let b = 1; b <= 2; b++) {
      const g = `GPV${a}.${b}`;
      day[g] = hoursFromHalves(p.queues[g]);
    }
    data[String(kyivMidnight(dt))] = day;
    upd = Math.max(upd, t);
  }
  const keys = Object.keys(data).sort();
  return { fact: { data, update: kyivParts(upd).stamp, today: Number(keys[0]) } };
}
