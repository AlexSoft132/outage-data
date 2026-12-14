// Кіровоградобленерго: сайт за Cloudflare, тому читаємо офіційний районний Telegram-канал (публічний перегляд t.me/s/...):
// кожен пост містить увесь графік області на день. Найновіший пост на день перемагає.
//   «На 14.12.2026 за розпорядженням НЕК "Укренерго" внесено зміни до графіка ... (ГПВ) станом на 08:53  14.12.2026:»
//   «14.12.2026 за розпорядженням НЕК "Укренерго" буде діяти наступний графік ...»
//   «Черга 1.1: 00-02, 08-10, 10-11:30»,  «Черга 1.1: -» = без відключень,  «Черга 1.1:» без нічого = невідомо (такий пост пропускаємо)
import fs from 'node:fs/promises';
import path from 'node:path';
import { kyivParts, kyivMidnight, hoursFromHalves } from './kyiv.mjs';

const CHANNELS = ['SvitloKropyvnytskyiMisto', 'SvitloOleksandriyskohoRaionu'];

async function getHtml(channel) {
  if (process.env.EXTERNAL_BASE_DIR) return await fs.readFile(path.join(process.env.EXTERNAL_BASE_DIR, 'kirovohrad-' + channel + '.html'), 'utf8').catch(() => fs.readFile(path.join(process.env.EXTERNAL_BASE_DIR, 'kirovohrad.html'), 'utf8'));
  const r = await fetch('https://t.me/s/' + channel, { headers: { 'user-agent': 'outage-data-import (github.com/AlexSoft132/outage-data)' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`t.me/s/${channel}: HTTP ${r.status}`);
  const t = await r.text();
  if (t.length > 3_000_000) throw new Error('відповідь завелика');
  return t;
}

const decode = s => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n));
const toText = h => decode(h.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''));

// "10-11:30" -> [початок, кінець] у хвилинах; null, якщо не інтервал
function interval(tok) {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*[-–]\s*(\d{1,2})(?::(\d{2}))?$/.exec(tok.trim());
  if (!m) return null;
  const a = +m[1] * 60 + +(m[2] || 0);
  let b = +m[3] * 60 + +(m[4] || 0);
  if (b === 0) b = 1440;
  if (a % 30 || b % 30 || a >= b || b > 1440) return null;
  return [a, b];
}

// Текст поста -> { date, queues: {"GPV1.1": 48 півгодин} } або null, якщо це не графік
export function parsePost(text) {
  if (/попередн\S*\s+прогноз|прогнозовано/i.test(text)) return null;
  const d = /(\d{2})\.(\d{2})\.(\d{4})\s+за розпорядженням/.exec(text) || /Укренерго"?\s+(\d{2})\.(\d{2})\.(\d{4})\s+(?:буде|внесено)/.exec(text);
  if (!d) return null;
  const date = `${d[3]}-${d[2]}-${d[1]}`;
  const queues = {};
  const re = /Черга\s+(\d{1,2}\.\d)\s*:([^\n]*)/g;
  let m, lines = 0;
  while ((m = re.exec(text))) {
    lines++;
    const body = m[2].trim();
    if (!body) return { date, error: 'порожня черга ' + m[1] };   // невідомо: не вгадуємо
    const halves = new Array(48).fill(false);
    if (body !== '-' && body !== '–' && body !== '—') {
      for (const tok of body.split(',')) {
        const iv = interval(tok);
        if (!iv) return { date, error: `черга ${m[1]}: не розібрано «${tok.trim()}»` };
        for (let i = iv[0] / 30; i < iv[1] / 30; i++) halves[i] = true;
      }
    }
    queues['GPV' + m[1]] = halves;
  }
  if (!lines) return /скасован/i.test(text) ? { date, queues: {} } : null;   // «застосування графіка скасовано» = без відключень
  return { date, queues };
}

export async function loadKirovohrad() {
  const today = kyivParts(Date.now()).date;
  let lastErr = null;
  for (const ch of CHANNELS) {
    try {
      const html = await getHtml(ch);
      const posts = html.split('tgme_widget_message_wrap').slice(1);
      const byDay = new Map();   // дата -> {time, post}
      const errors = [];
      for (const blk of posts) {
        const tm = /<time[^>]*datetime="([^"]+)"/.exec(blk)?.[1];
        const tx = /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(blk)?.[1];
        if (!tm || !tx) continue;
        const p = parsePost(toText(tx));
        if (!p || p.date < today) continue;
        if (p.error) { errors.push(p.error); continue; }
        const t = Date.parse(tm);
        if (!byDay.has(p.date) || byDay.get(p.date).t < t) byDay.set(p.date, { t, p });
      }
      const dates = [...byDay.keys()].sort().slice(0, 2);
      if (!dates.length) throw new Error('у каналі ' + ch + ' немає графіка на сьогодні чи завтра' + (errors.length ? ' (' + errors[0] + ')' : ''));
      const data = {};
      let upd = 0;
      for (const d of dates) {
        const { t, p } = byDay.get(d);
        const day = {};
        for (let a = 1; a <= 6; a++) for (let b = 1; b <= 2; b++) {
          const g = `GPV${a}.${b}`;
          day[g] = hoursFromHalves(p.queues[g] || new Array(48).fill(false));
        }
        data[String(kyivMidnight(d))] = day;
        upd = Math.max(upd, t);
      }
      const keys = Object.keys(data).sort();
      return { fact: { data, update: kyivParts(upd).stamp, today: Number(keys[0]) } };
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}
