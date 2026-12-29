// Картинка 1080×1920 с итогами тренировки или года: рисуем на canvas, показываем в шторке, отправляем или скачиваем.
import { esc, fmt, fmtDateLong, fmtMass, plural, toast } from './util.js';
import { sessionSummary, replayAchievements } from './calc.js';
import { state } from './store.js';
import { muscleLoad, mapShapes, MAP_SIZE, CREDIT } from './muscles.js';
import { planClass } from './plates.js';
import { sheet } from './ui.js';
import { verdictLines, recordsByExercise } from './result.js';
import { yearData } from './year.js';

const W = 1080, H = 1920, M = 72;

/** Цвета и шрифты берём из текущей палитры приложения. */
function theme(cls) {
  const el = document.createElement('i');
  el.className = cls; el.hidden = true; document.body.appendChild(el);
  const css = getComputedStyle(el), c = {};
  for (const k of ['acc', 'acc-ink', 'heat', 'panel', 'panel-ink', 'panel-mute', 'panel-line', 'body', 'body-r']) { el.style.color = `var(--${k})`; c[k] = css.color; }
  c.display = css.getPropertyValue('--display').trim() || 'sans-serif'; c.font = css.getPropertyValue('--font').trim() || 'sans-serif';
  el.remove();
  return c;
}

/** Надпись, ужатая до ширины. Возвращает получившийся кегль. */
function text(g, str, x, y, { font, weight = 800, size, max, color, align = 'left' }) {
  const set = px => { g.font = `${weight} ${px}px ${font}`; };
  set(size);
  const w = g.measureText(str).width;
  if (max && w > max) { size = Math.floor(size * max / w); set(size); }
  g.fillStyle = color; g.textAlign = align; g.textBaseline = 'alphabetic'; g.fillText(str, x, y);
  return size;
}

function body(g, view, load, c, x, y, h) {
  const k = h / MAP_SIZE.h, shapes = mapShapes(view, load).map(s => ({ p: new Path2D(s.d), level: s.level }));
  g.save(); g.translate(x, y); g.scale(k, k);
  const paint = s => {
    if (s.level == null) { g.fillStyle = c.body; g.fill(s.p); return; }
    g.fillStyle = c['body-r']; g.fill(s.p);
    if (s.level) { g.globalAlpha = [0, 0.42, 0.7, 1][s.level]; g.fillStyle = c.heat; g.fill(s.p); g.globalAlpha = 1; }
    g.strokeStyle = c.panel; g.lineWidth = 1.4; g.lineJoin = 'round'; g.stroke(s.p);
  };
  shapes.forEach(paint);
  g.save(); g.translate(MAP_SIZE.w, 0); g.scale(-1, 1); shapes.filter(s => s.level != null).forEach(paint); g.restore();
  g.restore();
}

/** Общий макет: цветной верх с крупной надписью, тело, три числа. */
async function draw({ cls, title, sub, lines, extra = [], load, facts }) {
  const c = theme(cls), all = [title, sub, ...lines, ...extra, ...facts.flat(), CREDIT].join(' ');
  await Promise.all([`800 100px ${c.display}`, `700 40px ${c.font}`, `400 40px ${c.font}`].map(f => document.fonts.load(f, all).catch(() => {})));
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d'), wide = W - 2 * M;
  // верх: высоту полосы задаёт надпись
  g.font = `800 100px ${c.display}`;
  const size = Math.min(lines.length > 1 ? 210 : 300, ...lines.map(l => 100 * wide / g.measureText(l).width));
  const step = size * 0.86, y1 = 268 + size * 0.72, yLast = y1 + step * (lines.length - 1);
  const band = yLast + size * 0.2 + (extra.length ? 18 + extra.length * 54 : 0) + 34;
  g.fillStyle = c.panel; g.fillRect(0, 0, W, H);
  g.fillStyle = c.acc; g.fillRect(0, 0, W, band);
  text(g, title, M, 148, { font: c.font, weight: 700, size: 54, max: wide, color: c['acc-ink'] });
  text(g, sub, M, 210, { font: c.font, weight: 400, size: 44, max: wide, color: c['acc-ink'] });
  lines.forEach((l, i) => text(g, l, M - size * 0.03, y1 + i * step, { font: c.display, size, color: c['acc-ink'] }));
  extra.forEach((l, i) => text(g, l, M, yLast + size * 0.2 + 54 * (i + 1), { font: c.font, weight: 700, size: 42, max: wide, color: c['acc-ink'] }));
  // низ: числа и подпись о происхождении схемы (её требует лицензия CC BY-SA)
  const yF = H - 176, wf = facts.map(([v, k]) => { g.font = `800 128px ${c.display}`; const a = g.measureText(v).width; g.font = `400 36px ${c.font}`; return Math.max(a, g.measureText(k).width); });
  const sum = wf.reduce((a, b) => a + b, 0), fit = Math.min(1, (wide - 56 * (facts.length - 1)) / sum), gapF = facts.length > 1 ? Math.min(150, (wide - sum * fit) / (facts.length - 1)) : 0;
  let xF = M;
  facts.forEach(([v, k], i) => {
    text(g, v, xF, yF, { font: c.display, size: Math.floor(128 * fit), color: c['panel-ink'] });
    text(g, k, xF, yF + 48, { font: c.font, weight: 400, size: Math.floor(36 * fit), color: c['panel-mute'] });
    xF += wf[i] * fit + gapF;
  });
  text(g, 'Журнал зала', M, H - 66, { font: c.font, weight: 700, size: 28, color: c['panel-ink'] });
  text(g, CREDIT, M, H - 34, { font: c.font, weight: 400, size: 22, max: wide, color: c['panel-mute'] });
  // тела — всё, что осталось между верхом и числами
  const top = band + 44, h = Math.min(yF - 128 - top, (wide - 60) / 2 / MAP_SIZE.w * MAP_SIZE.h), w = h * MAP_SIZE.w / MAP_SIZE.h, gap = Math.min(120, wide - 2 * w), x0 = (W - 2 * w - gap) / 2;
  const y0 = top + (yF - 128 - top - h) / 2;
  body(g, 'front', load, c, x0, y0, h); body(g, 'back', load, c, x0 + w + gap, y0, h);
  return cv;
}

export function drawSession(id) {
  const sm = sessionSummary(id);
  if (!sm) return null;
  const s = sm.session, st = sm.stats, ach = replayAchievements().get(id) || [];
  const rec = recordsByExercise(ach), extra = rec.slice(0, rec.length > 3 ? 2 : 3).map(r => {
    return `${r.ex}: ${r.items.map(i => (i.title === 'Рекорд 1ПМ' ? '1ПМ ' : i.title === 'Новый максимальный вес' ? 'вес ' : '') + i.value).join(', ')}`;
  });
  if (rec.length > 3) extra.push(`и ещё ${rec.length - 2} ${plural(rec.length - 2, 'упражнение', 'упражнения', 'упражнений')}`);
  const facts = [[String(st.sets), plural(st.sets, 'подход', 'подхода', 'подходов')], [fmt(st.reps, 0), plural(st.reps, 'повтор', 'повтора', 'повторов')]];
  if (st.tonnage) facts.unshift([fmtMass(st.tonnage), 'поднято']);
  return draw({ cls: planClass(s.plan), title: s.plan, sub: fmtDateLong(s.date), lines: verdictLines(sm, ach), extra, load: muscleLoad(state.bySession.get(id) || []), facts });
}

export function drawYear(year) {
  const d = yearData(year);
  if (!d) return null;
  const g = d.gains[0], f = d.freq[0];
  const facts = [d.ton ? [fmtMass(d.ton), 'поднято'] : [fmt(d.reps, 0), plural(d.reps, 'повтор', 'повтора', 'повторов')]];
  if (g) facts.push([`+${fmt(g.to.y - g.from.y, 0)} кг`, `1ПМ, ${g.ex.toLowerCase()}`]);
  if (d.ton) facts.push([fmt(d.reps, 0), plural(d.reps, 'повтор', 'повтора', 'повторов')]);
  const extra = [];
  if (g) extra.push(`${g.ex}: 1ПМ был ${fmt(g.from.y)}, стал ${fmt(g.to.y)} кг`);
  if (f) extra.push(`Чаще всего: ${f.ex.toLowerCase()}, ${f.n} ${plural(f.n, 'раз', 'раза', 'раз')}`);
  return draw({ cls: 'plan-1', title: `${d.year} год в зале`, sub: d.period || 'весь год', lines: [`${d.n} ${plural(d.n, 'тренировка', 'тренировки', 'тренировок')}`], extra, load: d.load, facts });
}

function save(url, name) {
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
}

/** Предпросмотр в шторке, оттуда — отправка или скачивание. */
async function preview(cv, name, alt) {
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  if (!blob) throw new Error('canvas');
  const file = new File([blob], name, { type: 'image/png' }), url = URL.createObjectURL(blob);
  let can = false;
  try { can = !!navigator.canShare && navigator.canShare({ files: [file] }); } catch (e) { /* старый браузер */ }
  sheet({
    title: 'Картинка с итогами',
    body: `<img class="sh-pic" src="${url}" width="${W}" height="${H}" alt="${esc(alt)}">
      <div class="row-btns">${can ? '<button class="btn primary" data-send>Отправить</button>' : ''}<button class="btn ${can ? 'ghost' : 'primary'}" data-save>Скачать картинку</button></div>`,
    onMount: el => {
      const dl = () => { save(url, name); toast('Картинка сохранена в загрузки', 'ok'); };
      el.querySelector('[data-save]').onclick = dl;
      const send = el.querySelector('[data-send]');
      if (send) send.onclick = () => navigator.share({ files: [file] }).catch(e => { if (e.name !== 'AbortError') dl(); });
    },
    onClose: () => setTimeout(() => URL.revokeObjectURL(url), 5000)
  });
}

let busy = false;
async function run(make, name, alt) {
  if (busy) return;
  busy = true;
  try {
    const cv = await make();
    if (cv) await preview(cv, name, alt); else toast('Для картинки нет данных', 'warn');
  } catch (e) { toast('Не получилось сделать картинку', 'err'); } finally { busy = false; }
}

/** Картинка с итогами тренировки. */
export function shareSession(id) {
  const s = state.sessions.find(x => x.id === id);
  return run(() => drawSession(id), `тренировка_${s?.date || ''}.png`, s ? `${s.plan}, ${fmtDateLong(s.date)}: схема работавших мышц и итоги` : '');
}
/** Картинка с итогами года. Замеров тела в ней нет. */
export function shareYear(year) {
  return run(() => drawYear(year), `итоги_${year}.png`, `Итоги ${year} года: схема мышц и главные числа`);
}
