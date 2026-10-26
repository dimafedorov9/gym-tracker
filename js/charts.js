// Лёгкие SVG-графики без библиотек: линия по датам, столбцы, календарь активности.
import { parseISO, fmt, fmtDate, esc, toISO } from './util.js';

function niceTicks(min, max, n = 4) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min, step0 = span / n, mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(s => s >= step0) || mag * 10;
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const ticks = []; for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(6));
  return { lo, hi, ticks };
}

/**
 * series: [{ name, cls, points: [{ date, y, note }] }]
 * Возвращает HTML с SVG; интерактив подключает bindChart().
 */
export function lineChart(series, { width = 340, height = 200, unit = 'кг' } = {}) {
  const pts = series.flatMap(s => s.points);
  if (!pts.length) return '<p class="muted small">Пока нет данных для графика.</p>';
  const pad = { l: 38, r: 10, t: 12, b: 24 };
  const xs = pts.map(p => parseISO(p.date).getTime());
  let x0 = Math.min(...xs), x1 = Math.max(...xs);
  if (x0 === x1) { x0 -= 86400000 * 3; x1 += 86400000 * 3; }
  const ys = pts.map(p => p.y);
  const { lo, hi, ticks } = niceTicks(Math.min(...ys), Math.max(...ys));
  const W = width - pad.l - pad.r, H = height - pad.t - pad.b;
  const X = t => pad.l + ((t - x0) / (x1 - x0)) * W;
  const Y = v => pad.t + H - ((v - lo) / (hi - lo)) * H;

  let g = '';
  for (const t of ticks) g += `<line class="grid" x1="${pad.l}" x2="${width - pad.r}" y1="${Y(t)}" y2="${Y(t)}"/><text class="ax" x="${pad.l - 6}" y="${Y(t) + 4}" text-anchor="end">${fmt(t)}</text>`;
  // подписи месяцев
  const d = new Date(x0); d.setDate(1); d.setMonth(d.getMonth() + 1);
  const months = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  while (d.getTime() <= x1) {
    const x = X(d.getTime());
    g += `<line class="grid v" x1="${x}" x2="${x}" y1="${pad.t}" y2="${pad.t + H}"/><text class="ax" x="${x + 3}" y="${height - 6}">${months[d.getMonth()]}</text>`;
    d.setMonth(d.getMonth() + 1);
  }
  const data = [];
  let lines = '';
  series.forEach((s, si) => {
    const P = s.points.map(p => [X(parseISO(p.date).getTime()), Y(p.y), p]);
    if (P.length > 1) {
      if (si === 0) lines += `<polygon class="area ${s.cls}" points="${P[0][0].toFixed(1)},${pad.t + H} ${P.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')} ${P[P.length - 1][0].toFixed(1)},${pad.t + H}"/>`;
      lines += `<polyline class="ln ${s.cls}" points="${P.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}"/>`;
    }
    for (const [x, y, p] of P) {
      lines += `<circle class="pt ${s.cls}${p.mark ? ' mark' : ''}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${p.mark ? 4.5 : 3}"/>`;
      data.push({ x, y, s: s.name, cls: s.cls, date: p.date, v: p.y, note: p.note || '' });
    }
  });
  const legend = series.length > 1 ? `<div class="legend">${series.map(s => `<span class="lg ${s.cls}">${esc(s.name)}</span>`).join('')}</div>` : '';
  return `<div class="chart" data-unit="${esc(unit)}" data-points='${esc(JSON.stringify(data))}'>
    <svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${esc(series.map(s => s.name).join(', '))}">${g}${lines}<line class="cursor" visibility="hidden" y1="${pad.t}" y2="${pad.t + H}" x1="-9" x2="-9"/></svg>
    <div class="tip" hidden></div></div>${legend}`;
}

export function bindCharts(root) {
  root.querySelectorAll('.chart[data-points]').forEach(el => {
    const pts = JSON.parse(el.dataset.points), svg = el.querySelector('svg'), tip = el.querySelector('.tip'), cur = el.querySelector('.cursor');
    if (!pts.length) return;
    const show = ev => {
      const r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
      const x = ((ev.clientX - r.left) / r.width) * vb.width;
      const nearX = pts.reduce((b, p) => (Math.abs(p.x - x) < Math.abs(b.x - x) ? p : b));
      const same = pts.filter(p => p.date === nearX.date);
      cur.setAttribute('x1', nearX.x); cur.setAttribute('x2', nearX.x); cur.setAttribute('visibility', 'visible');
      tip.hidden = false;
      tip.innerHTML = `<b>${fmtDate(nearX.date)}</b>` + same.map(p => `<div><i class="sw ${p.cls}"></i>${esc(p.s)}: ${fmt(p.v)} ${esc(el.dataset.unit)}</div>${p.note ? `<div class="muted">${esc(p.note)}</div>` : ''}`).join('');
      const left = (nearX.x / vb.width) * r.width;
      tip.style.left = Math.min(Math.max(left - 70, 0), r.width - 150) + 'px';
    };
    svg.addEventListener('pointerdown', show);
    svg.addEventListener('pointermove', e => e.buttons || e.pointerType === 'mouse' ? show(e) : null);
    svg.addEventListener('pointerleave', () => { tip.hidden = true; cur.setAttribute('visibility', 'hidden'); });
  });
}

/** Горизонтальные столбцы: [{ label, value, sub }] */
export function hbars(rows, { unit = '' } = {}) {
  if (!rows.length) return '<p class="muted small">Нет данных.</p>';
  const max = Math.max(...rows.map(r => r.value)) || 1;
  return `<div class="hbars">${rows.map(r => `<div class="hb"><span class="hb-l">${esc(r.label)}</span>
    <span class="hb-t"><span class="hb-f" style="width:${(r.value / max) * 100}%"></span></span>
    <span class="hb-v">${fmt(r.value, 0)}${unit}</span></div>`).join('')}</div>`;
}

/** Вертикальные столбцы по неделям: [{ label, value }] */
export function vbars(rows, { width = 340, height = 140, unit = '' } = {}) {
  if (!rows.length) return '<p class="muted small">Нет данных.</p>';
  const pad = { l: 6, r: 6, t: 16, b: 20 }, W = width - pad.l - pad.r, H = height - pad.t - pad.b;
  const max = Math.max(...rows.map(r => r.value)) || 1, bw = W / rows.length;
  let s = '';
  rows.forEach((r, i) => {
    const h = (r.value / max) * H, x = pad.l + i * bw + bw * 0.15, w = bw * 0.7;
    s += `<rect class="bar${r.hi ? ' hi' : ''}" x="${x.toFixed(1)}" y="${(pad.t + H - h).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(h, 1).toFixed(1)}" rx="2"><title>${esc(r.title || r.label)}: ${fmt(r.value)}${unit}</title></rect>`;
    const dense = rows.length > 8, last = i === rows.length - 1;
    if (r.value && (!dense || r.hi || last)) s += `<text class="ax${r.hi ? ' hi' : ''}" x="${x + w / 2}" y="${pad.t + H - h - 4}" text-anchor="middle">${fmt(r.value, r.value < 10 ? 1 : 0)}</text>`;
    if (r.label && (!dense || (rows.length - 1 - i) % 2 === 0)) s += `<text class="ax" x="${x + w / 2}" y="${height - 5}" text-anchor="middle">${esc(r.label)}</text>`;
  });
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" role="img">${s}</svg>`;
}

/** Календарь активности за последние N недель. days: Map(iso → уровень 0..3) */
export function heatmap(days, weeks = 18) {
  const end = new Date(); end.setHours(0, 0, 0, 0);
  const start = new Date(end); start.setDate(start.getDate() - ((end.getDay() + 6) % 7) - (weeks - 1) * 7);
  const cell = 15, gap = 3, W = weeks * (cell + gap) + 22, H = 7 * (cell + gap);
  let s = '';
  ['пн', '', 'ср', '', 'пт', '', ''].forEach((t, i) => { if (t) s += `<text class="ax" x="0" y="${i * (cell + gap) + 11}">${t}</text>`; });
  for (let w = 0; w < weeks; w++) for (let d = 0; d < 7; d++) {
    const dt = new Date(start); dt.setDate(start.getDate() + w * 7 + d);
    if (dt > end) continue;
    const iso = toISO(dt), v = days.get(iso);
    s += `<rect class="hm l${v ? v.level : 0}" x="${22 + w * (cell + gap)}" y="${d * (cell + gap)}" width="${cell}" height="${cell}" rx="3"><title>${fmtDate(iso)}${v ? ': ' + esc(v.title) : ''}</title></rect>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Календарь тренировок">${s}</svg>`;
}
