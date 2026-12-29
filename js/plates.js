// Блины: знак тренировки (анфас) и гриф с набором блинов на сторону (вид сбоку).
// Всё плоское: объём показан тоном, а не градиентом. Цвет блина анфас задаёт --acc (классы .plan-1 … .plan-5).
import { state } from './store.js';
import { esc, fmt } from './util.js';

const planIndex = name => state.plans.findIndex(p => p.name === name);

/** Класс цвета тренировки по месту плана в ротации. Неизвестный план и пятый по счёту — светлый блин. */
export function planClass(planName) {
  const i = planIndex(planName);
  return `plan-${i >= 0 && i < 4 ? i + 1 : 5}`;
}

/** Что написать на блине: номер из названия («Тренировка №2» → «2»), иначе место в ротации, иначе первая буква. */
export function planLabel(planName) {
  const m = /№\s*(\d{1,2})/.exec(planName || '') || /(\d{1,2})\s*$/.exec(planName || '');
  if (m) return m[1];
  const i = planIndex(planName);
  return i >= 0 ? String(i + 1) : String(planName || '').trim().charAt(0).toUpperCase();
}

const mix = (pct, c = '#000') => `color-mix(in oklab, var(--acc) ${pct}%, ${c})`;
const r2 = n => Math.round(n * 100) / 100;

/** Кольцо из n засечек, закрашены первые k: один элемент, засечки делает stroke-dasharray. */
function notches(n, k, r, w, color, extra = '') {
  if (k <= 0) return '';
  const on = n > 30 ? 0.52 : 0.66, dash = k >= n ? `${on} ${r2(1 - on)}` : `${`${on} ${r2(1 - on)} `.repeat(k)}0 ${n}`;
  const shift = ((1 - on) / 2) * (360 / n) - 90;
  return `<circle cx="50" cy="50" r="${r}" fill="none" stroke-width="${w}" pathLength="${n}" stroke-dasharray="${dash.trim()}" transform="rotate(${r2(shift)} 50 50)" style="stroke:${color}"${extra}/>`;
}

/**
 * Блин анфас, SVG-строка.
 * label — крупная надпись (1–3 знака), size — сторона в px, progress 0…1 — засечки по ободу (не задан — обод гладкий),
 * ticks — сколько засечек (например, по числу подходов), title — подпись для скринридера; без неё рисунок декоративный.
 * mirror: false — без второй, перевёрнутой надписи внизу (для блина, у которого низ закрыт).
 * open — вместо середины большое отверстие: кольцо-таймер, поверх кладут своё содержимое.
 * Мелкий блин (до 72 px) упрощён: цифра стоит в центре на месте втулки, иначе её не прочесть.
 */
export function plateSVG({ label = '', size = 120, progress = null, ticks = null, title = '', open = false, mirror = true } = {}) {
  const small = size < 72, text = String(label ?? '');
  const has = progress != null && Number.isFinite(+progress);
  const p = Math.min(1, Math.max(0, +progress || 0));
  const n = Math.max(3, Math.round(ticks || (small ? 20 : size < 200 ? 40 : 60)));
  const k = p >= 1 ? n : p <= 0 ? 0 : Math.min(n - 1, Math.max(1, Math.round(p * n)));
  const ring = small ? 5.4 : 4.2, rr = 48.6 - ring / 2 - (small ? 1 : 1.2);
  const face = has ? rr - ring / 2 - 1.8 : 45.8;                 // внешний край лицевой части
  const t = (cx, cy, fs, color, extra = '') => `<text x="${cx}" y="${r2(cy + fs * 0.35)}" text-anchor="middle" font-size="${fs}" style="fill:${color};font-family:var(--display);font-weight:800;letter-spacing:0"${extra}>${esc(text)}</text>`;
  let inner;
  if (open) inner = `<circle cx="50" cy="50" r="${r2(face - 5)}" style="fill:var(--plate-hole, #14171a)"/>`;
  else if (small) {
    const fs = text.length > 2 ? 34 : text.length > 1 ? 46 : 56;
    inner = `<circle cx="50" cy="50" r="${text ? 28.5 : 24}" style="fill:${mix(84)}"/>` +
      (text ? t(50, 50, fs, 'var(--acc-ink)') : hub(13, 7.5));
  } else {
    const hubR = 11, rec = face - 4.6, mid = (rec + hubR) / 2;
    const fs = r2(Math.min((rec - hubR - 5) / 0.7, text.length > 2 ? 28 : 99));
    inner = `<circle cx="50" cy="50" r="${r2(rec)}" style="fill:${mix(86)}"/>
      <circle cx="50" cy="50" r="${r2(rec - 0.5)}" fill="none" stroke-width="1" style="stroke:${mix(66)}"/>
      ${text ? t(50, 50 - mid, fs, 'var(--acc-ink)') + (mirror ? t(50, 50 - mid, fs, mix(66), ' transform="rotate(180 50 50)"') : '') : ''}
      ${hub(hubR, 6)}`;
  }
  return `<svg class="plate" viewBox="0 0 100 100" width="${size}" height="${size}" ${title ? `role="img" aria-label="${esc(title)}"` : 'aria-hidden="true"'} focusable="false">
    <circle cx="50" cy="50" r="49.4" style="fill:${mix(has ? 58 : 66)}"/>
    ${has ? notches(n, n, r2(rr), ring, mix(40)) + notches(n, k, r2(rr), ring, 'var(--plate-on, #fff)', ' class="plate-on"') : ''}
    <circle cx="50" cy="50" r="${r2(face)}" style="fill:var(--acc)"/>
    ${inner}</svg>`;
}

/** Стальная втулка с отверстием под гриф. */
function hub(r, hole) {
  return `<circle cx="50" cy="50" r="${r}" fill="#9aa1a6"/><circle cx="50" cy="50" r="${r2(r - 1.8)}" fill="#cfd4d6"/><circle cx="50" cy="50" r="${hole}" fill="#14171a"/>`;
}

/* ------------------------------- Гриф сбоку ------------------------------- */

export const PLATES = [25, 20, 15, 10, 5, 2.5, 1.25];

/** Блины на одну сторону: [25, 20, …]; [] — пустой гриф; null — вес не набирается. */
export function platesFor(weight, bar = 20) {
  const w = +weight, b = +bar;
  if (weight == null || weight === '' || !Number.isFinite(w) || !Number.isFinite(b) || b < 0 || w < b) return null;
  let left = Math.round((w - b) * 50);       // сотые доли кг на сторону
  const out = [];
  for (const p of PLATES) { const c = Math.round(p * 100); while (left >= c) { out.push(p); left -= c; } }
  return left === 0 ? out : null;
}

/** «20, 20 и 2,5» */
export function platesText(plates) {
  const a = plates.map(p => fmt(p, 2));
  return a.length > 1 ? `${a.slice(0, -1).join(', ')} и ${a[a.length - 1]}` : a[0] || '';
}

// диаметр, толщина, заливка, цвет кромки
const SPEC = {
  25: [60, 13, 'var(--p1, #d0212b)', '#8f1119'], 20: [60, 11, 'var(--p2, #1a5cb0)', '#113f7b'], 15: [52, 10, 'var(--p3, #f4b81c)', '#ad7f07'],
  10: [44, 9, 'var(--p4, #1d8a50)', '#125c35'], 5: [33, 8, '#f1f1ec', '#aeb2b1'], 2.5: [27, 7, 'var(--p1, #d0212b)', '#8f1119'], 1.25: [22, 6, '#b9c0c4', '#7d868b']
};

/**
 * Одна сторона штанги сбоку: гриф, упор, втулка, блины. plates — из platesFor().
 * height — высота рисунка в px вместе с подписями; labels: false — без номиналов под блинами.
 */
export function barbellSVG(plates, { height = 80, labels = true } = {}) {
  const cy = 32, H = labels ? 80 : 64;
  let x = 40, body = '', text = '';
  for (const p of plates || []) {
    const [d, w, fill, edge] = SPEC[p] || SPEC[1.25], s = fmt(p, 2);
    const slot = labels ? Math.max(w + 2, s.length > 3 ? 26 : s.length > 2 ? 20 : s.length > 1 ? 17 : 12) : w + 2;
    const px = x + (slot - w) / 2;
    body += `<rect x="${r2(px)}" y="${cy - d / 2}" width="${w}" height="${d}" rx="2.4" style="fill:${edge}"/><rect x="${r2(px)}" y="${cy - d / 2}" width="${w - 2.5}" height="${d}" rx="2.2" style="fill:${fill}"/>`;
    if (labels) text += `<text x="${r2(x + slot / 2)}" y="76" text-anchor="middle" font-size="13" style="fill:var(--ink, currentColor);font-family:var(--font);font-weight:600">${s}</text>`;
    x += slot;
  }
  const end = Math.max(x + 16, 104), W = end + 1;
  return `<svg class="barbell" viewBox="0 0 ${r2(W)} ${H}" width="${r2(W * height / H)}" height="${height}" aria-hidden="true" focusable="false">
    <rect x="0" y="${cy - 2.5}" width="34" height="5" fill="#8f989d"/>
    <rect x="36" y="${cy - 4.5}" width="${r2(end - 36)}" height="9" rx="1.5" fill="#aab2b6"/>
    <rect x="32" y="${cy - 8.5}" width="6" height="17" rx="1.6" fill="#7b858b"/>
    ${body}${text}</svg>`;
}
