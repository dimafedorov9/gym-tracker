// Лёгкие SVG-графики без библиотек: линия по датам, столбцы, стопки блинов по неделям, календарь.
// Линии и столбцы нейтральные (--ink), цвет тренировки (--acc) — только у рекордов, стопок и календаря.
import { parseISO, fmt, fmtDate, esc, toISO } from './util.js';

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const f1 = n => (+n).toFixed(1);

function niceTicks(min, max, n = 4) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min, step0 = span / n, mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(s => s >= step0) || mag * 10;
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const ticks = []; for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(6));
  return { lo, hi, ticks };
}

/**
 * series: [{ name, cls, points: [{ date, y, note, mark }] }]
 * markName — подпись к точкам-рекордам в легенде. Возвращает HTML с SVG; подсказки подключает bindCharts().
 */
export function lineChart(series, { width = 340, height = 200, unit = 'кг', markName = '' } = {}) {
  const pts = series.flatMap(s => s.points);
  if (!pts.length) return '<p class="note">Пока нет данных для графика.</p>';
  const xs = pts.map(p => parseISO(p.date).getTime());
  let x0 = Math.min(...xs), x1 = Math.max(...xs);
  if (x0 === x1) { x0 -= 86400000 * 3; x1 += 86400000 * 3; }
  const ys = pts.map(p => p.y);
  const { lo, hi, ticks } = niceTicks(Math.min(...ys), Math.max(...ys), height < 180 ? 3 : 4);
  const pad = { l: 12 + 8 * Math.max(...ticks.map(t => fmt(t).length)), r: 12, t: 32, b: 26 };
  const W = width - pad.l - pad.r, H = height - pad.t - pad.b;
  const X = t => pad.l + ((t - x0) / (x1 - x0)) * W;
  const Y = v => pad.t + H - ((v - lo) / (hi - lo)) * H;

  let g = '';
  ticks.forEach((t, i) => { g += `<line class="grid${i ? '' : ' base'}" x1="${pad.l}" x2="${width - pad.r}" y1="${f1(Y(t))}" y2="${f1(Y(t))}"/><text class="ax" x="${pad.l - 8}" y="${f1(Y(t) + 4.5)}" text-anchor="end">${fmt(t)}</text>`; });
  // подписи месяцев у засечек на первом числе; если месяцев много — через один
  const d = new Date(x0); d.setDate(1); d.setMonth(d.getMonth() + 1);
  const ms = [];
  while (d.getTime() <= x1) { ms.push(new Date(d)); d.setMonth(d.getMonth() + 1); }
  const every = Math.max(1, Math.ceil((ms.length * 34) / W));
  ms.forEach((m, i) => {
    const x = X(m.getTime());
    g += `<line class="tick" x1="${f1(x)}" x2="${f1(x)}" y1="${pad.t + H}" y2="${pad.t + H + 5}"/>`;
    if (i % every === 0 && x < width - 24) g += `<text class="ax" x="${f1(x + 1)}" y="${height - 5}">${MONTHS[m.getMonth()]}</text>`;
  });
  const data = [];
  let lines = '', marks = false;
  [...series].reverse().forEach(s => {
    const P = s.points.map(p => [X(parseISO(p.date).getTime()), Y(p.y), p]);
    if (P.length > 1) lines += `<polyline class="ln ${s.cls}" points="${P.map(p => f1(p[0]) + ',' + f1(p[1])).join(' ')}"/>`;
    P.forEach(([x, y, p], i) => {
      const end = i === P.length - 1;
      if (p.mark) marks = true;
      if (s.cls !== 's2' || P.length === 1) lines += `<circle class="pt ${s.cls}${p.mark ? ' mark' : ''}" cx="${f1(x)}" cy="${f1(y)}" r="${p.mark ? 5 : end || P.length < 16 ? 3.5 : 2.2}"/>`;
      if (end && s === series[0]) lines += `<text class="end" x="${f1(Math.min(x + 6, width - 2))}" y="${f1(y - 12)}" text-anchor="end">${fmt(p.y)}</text>`;
      data.push({ x, y, s: s.name, cls: s.cls, date: p.date, v: p.y, note: p.note || '' });
    });
  });
  const lg = [...(series.length > 1 ? series.map(s => `<span class="lg ${s.cls}">${esc(s.name)}</span>`) : []), ...(marks && markName ? [`<span class="lg mark">${esc(markName)}</span>`] : [])];
  return `<div class="chart" data-unit="${esc(unit)}" data-points='${esc(JSON.stringify(data))}'>
    <svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${esc(series.map(s => s.name).join(', '))}: последнее значение ${esc(fmt(series[0].points.at(-1)?.y))} ${esc(unit)}">${g}<line class="cursor" visibility="hidden" y1="${pad.t}" y2="${pad.t + H}" x1="-9" x2="-9"/>${lines}</svg>
    <div class="tip" hidden></div></div>${lg.length ? `<div class="legend">${lg.join('')}</div>` : ''}`;
}

export function bindCharts(root) {
  const place = (tip, svg, x) => {
    const w = svg.getBoundingClientRect().width, left = (x / svg.viewBox.baseVal.width) * w, tw = tip.offsetWidth;
    tip.style.left = Math.min(Math.max(left - tw / 2, 0), Math.max(0, w - tw)) + 'px';
  };
  const bind = (svg, show, hide) => {
    svg.addEventListener('pointerdown', show);
    svg.addEventListener('pointermove', e => (e.buttons || e.pointerType === 'mouse' ? show(e) : null));
    svg.addEventListener('pointerleave', hide);
  };
  root.querySelectorAll('.chart[data-points]').forEach(el => {
    const pts = JSON.parse(el.dataset.points), svg = el.querySelector('svg'), tip = el.querySelector('.tip'), cur = el.querySelector('.cursor');
    if (!pts.length) return;
    bind(svg, ev => {
      const r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
      const x = ((ev.clientX - r.left) / r.width) * vb.width;
      const near = pts.reduce((b, p) => (Math.abs(p.x - x) < Math.abs(b.x - x) ? p : b));
      const same = pts.filter(p => p.date === near.date).reverse();
      cur.setAttribute('x1', near.x); cur.setAttribute('x2', near.x); cur.setAttribute('visibility', 'visible');
      tip.hidden = false;
      tip.innerHTML = `<b>${fmtDate(near.date)}</b>` + same.map(p => `<div>${esc(p.s)}: ${fmt(p.v)} ${esc(el.dataset.unit)}</div>${p.note ? `<div class="tip-n">${esc(p.note)}</div>` : ''}`).join('');
      place(tip, svg, near.x);
    }, () => { tip.hidden = true; cur.setAttribute('visibility', 'hidden'); });
  });
  root.querySelectorAll('.chart.bars').forEach(el => {
    const svg = el.querySelector('svg'), tip = el.querySelector('.tip');
    bind(svg, ev => {
      const h = ev.target.closest('[data-t]');
      if (!h) return;
      tip.hidden = false; tip.innerHTML = h.dataset.t.split('\n').map((t, i) => (i ? `<div>${esc(t)}</div>` : `<b>${esc(t)}</b>`)).join('');
      place(tip, svg, +h.getAttribute('x') + +h.getAttribute('width') / 2);
    }, () => { tip.hidden = true; });
  });
}

/** Горизонтальные столбцы: [{ label, value }] */
export function hbars(rows, { unit = '' } = {}) {
  if (!rows.length) return '<p class="note">Нет данных.</p>';
  const max = Math.max(...rows.map(r => r.value)) || 1;
  return `<div class="hbars">${rows.map(r => `<div class="hb"><span class="hb-l">${esc(r.label)}</span>
    <span class="hb-t"><span class="hb-f" style="width:${(r.value / max) * 100}%"></span></span>
    <span class="hb-v">${fmt(r.value, 0)}${unit}</span></div>`).join('')}</div>`;
}

const barsWrap = (width, height, s, label) => `<div class="chart bars"><svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${esc(label)}">${s}</svg><div class="tip" hidden></div></div>`;
const showLabel = (i, n, bw) => (n - 1 - i) % Math.max(1, Math.ceil(38 / bw)) === 0;

/** Вертикальные столбцы: [{ label, value, title, hi }] */
export function vbars(rows, { width = 340, height = 140, unit = '' } = {}) {
  if (!rows.length) return '<p class="note">Нет данных.</p>';
  const pad = { l: 2, r: 2, t: 22, b: 22 }, W = width - pad.l - pad.r, H = height - pad.t - pad.b;
  const max = Math.max(...rows.map(r => r.value)) || 1, bw = Math.min(W / rows.length, 72);
  const val = v => fmt(v, v < 10 ? 1 : 0), roomy = Math.max(...rows.map(r => val(r.value).length)) * 8.5 < bw;
  let s = `<line class="grid base" x1="0" x2="${width}" y1="${pad.t + H + 0.5}" y2="${pad.t + H + 0.5}"/>`;
  rows.forEach((r, i) => {
    const h = Math.max((r.value / max) * H, r.value ? 2 : 0), x = pad.l + i * bw + bw * 0.14, w = bw * 0.72, y = pad.t + H - h, q = Math.min(4, h), mid = x + w / 2, last = i === rows.length - 1;
    if (h) s += `<path class="bar${r.hi ? ' hi' : ''}" d="M${f1(x)} ${f1(y + h)}V${f1(y + q)}q0 ${-f1(q)} ${f1(q)} ${-f1(q)}H${f1(x + w - q)}q${f1(q)} 0 ${f1(q)} ${f1(q)}V${f1(y + h)}z"/>`;
    if (r.value && (roomy || r.hi || last)) s += `<text class="ax${r.hi ? ' hi' : ''}" x="${f1(last ? Math.min(mid, width - val(r.value).length * 4) : mid)}" y="${f1(y - 6)}" text-anchor="middle">${val(r.value)}</text>`;
    if (r.label && showLabel(i, rows.length, bw)) s += `<text class="ax" x="${f1(Math.min(mid, width - 16))}" y="${height - 5}" text-anchor="middle">${esc(r.label)}</text>`;
    s += `<rect class="hit" x="${f1(pad.l + i * bw)}" y="0" width="${f1(bw)}" height="${height}" data-t="${esc(`${r.title || r.label}\n${fmt(r.value)}${unit}`)}"/>`;
  });
  return barsWrap(width, height, s, rows.map(r => `${r.title || r.label}: ${fmt(r.value)}${unit}`).join('; '));
}

/** Стопки по неделям: каждая тренировка — блин своего цвета. rows: [{ label, title, hi, parts: [{ cls, title }] }] */
export function stackBars(rows, { width = 340, ph = 17 } = {}) {
  if (!rows.length) return '<p class="note">Нет данных.</p>';
  const max = Math.max(3, ...rows.map(r => r.parts.length)), pad = { t: 22, b: 24 }, H = max * (ph + 2), height = pad.t + H + pad.b, bw = Math.min(width / rows.length, 72);
  let s = `<line class="grid base" x1="0" x2="${width}" y1="${pad.t + H + 0.5}" y2="${pad.t + H + 0.5}"/>`;
  rows.forEach((r, i) => {
    const x = i * bw + bw * 0.1, w = bw * 0.8, n = r.parts.length;
    r.parts.forEach((p, k) => { s += `<rect class="disc ${p.cls}" x="${f1(x)}" y="${f1(pad.t + H - (k + 1) * (ph + 2) + 1)}" width="${f1(w)}" height="${ph}" rx="4"/>`; });
    s += `<text class="ax${r.hi ? ' hi' : ''}" x="${f1(x + w / 2)}" y="${f1(pad.t + H - n * (ph + 2) - 6)}" text-anchor="middle">${n}</text>`;
    if (showLabel(i, rows.length, bw)) s += `<text class="ax" x="${f1(Math.min(x + w / 2, width - 16))}" y="${height - 5}" text-anchor="middle">${esc(r.label)}</text>`;
    s += `<rect class="hit" x="${f1(i * bw)}" y="0" width="${f1(bw)}" height="${height}" data-t="${esc([r.title || r.label, ...(n ? r.parts.map(p => p.title) : ['без тренировок'])].join('\n'))}"/>`;
  });
  return barsWrap(width, height, s, rows.map(r => `${r.title || r.label}: ${r.parts.length}`).join('; '));
}

/** Календарь за последние N недель. days: Map(iso → { cls: 'plan-1'…, title }). У каждой клетки data-d с датой. */
export function heatmap(days, weeks = 18, { width = 0 } = {}) {
  const end = new Date(); end.setHours(0, 0, 0, 0);
  const start = new Date(end); start.setDate(start.getDate() - ((end.getDay() + 6) % 7) - (weeks - 1) * 7);
  const L = 23, T = 20, gap = 3, cell = width ? (width - L + gap) / weeks - gap : 15, st = cell + gap, W = L + weeks * st - gap, H = T + 7 * st - gap;
  let s = '', prevM = -1, lastX = -99;
  // первый месяц бывает неполным: если следующая подпись встанет вплотную, важнее она
  const m2 = new Date(start.getFullYear(), start.getMonth() + 1, 1), tight = Math.ceil((m2 - start) / 6048e5) * st <= 32;
  ['пн', '', 'ср', '', 'пт', '', 'вс'].forEach((t, i) => { if (t) s += `<text class="ax" x="0" y="${f1(T + i * st + cell / 2 + 4)}">${t}</text>`; });
  for (let w = 0; w < weeks; w++) for (let d = 0; d < 7; d++) {
    const dt = new Date(start); dt.setDate(start.getDate() + w * 7 + d);
    if (dt > end) continue;
    if (d === 0 && dt.getMonth() !== prevM) { const x = L + w * st; prevM = dt.getMonth(); if (x - lastX > 32 && x < W - 22 && !(w === 0 && tight)) { s += `<text class="ax" x="${f1(x)}" y="11">${MONTHS[prevM]}</text>`; lastX = x; } }
    const iso = toISO(dt), v = days.get(iso);
    s += `<rect role="button" tabindex="${+dt === +end ? 0 : -1}" aria-label="${fmtDate(iso)}, ${v ? esc(v.title) : 'без тренировки'}" class="hm${v ? ' got ' + (v.cls || '') : ''}${+dt === +end ? ' today' : ''}" data-d="${iso}" x="${f1(L + w * st)}" y="${f1(T + d * st)}" width="${f1(cell)}" height="${f1(cell)}" rx="4"><title>${fmtDate(iso)}${v ? ': ' + esc(v.title) : ''}</title></rect>`;
  }
  return `<svg viewBox="0 0 ${f1(W)} ${f1(H)}" width="100%" role="group" aria-label="Календарь тренировок, недель: ${weeks}. Дни переключаются стрелками">${s}</svg>`;
}
