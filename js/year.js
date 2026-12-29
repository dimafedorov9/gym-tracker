// Итоги года: листаемые страницы, каждая одного цвета блина. Всё считается только из журнала тренировок.
import { esc, fmt, fmtMass, parseISO, plural, todayISO, weekKey, mondayOf, toISO } from './util.js';
import { exStats, groupByExercise } from './calc.js';
import { state } from './store.js';
import { muscleLoad, bodyMap, miniMap } from './muscles.js';
import { plateSVG } from './plates.js';
import { dayMonth } from './result.js';
import { shareYear } from './share.js';

const pl = (n, a, b, c) => `${fmt(n, 0)} ${plural(n, a, b, c)}`;
const trainings = n => pl(n, 'тренировка', 'тренировки', 'тренировок');
const MONTH = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const MIN_FOR_GAIN = 5;      // меньше пяти тренировок с упражнением — прирост ещё ни о чём не говорит
const maxBy = (list, f) => list.reduce((b, x) => (b == null || f(x) > f(b) ? x : b), null);

/** Все числа года или null, если в этом году нет тренировок. */
export function yearData(year) {
  const y = String(year), sessions = state.sessions.filter(s => s.date.startsWith(y + '-'));
  if (!sessions.length) return null;
  const sets = [], months = new Map(), weeks = new Map(), ex = new Map();
  const add = (map, key, ton) => { const r = map.get(key) || { key, ton: 0, n: 0 }; r.ton += ton; r.n++; map.set(key, r); };
  let ton = 0, reps = 0;
  for (const s of sessions) {
    const arr = state.bySession.get(s.id) || [], st = exStats(arr);
    sets.push(...arr); ton += st.tonnage; reps += st.reps;
    add(months, +s.date.slice(5, 7) - 1, st.tonnage);
    add(weeks, weekKey(s.date), st.tonnage);
    weeks.get(weekKey(s.date)).monday = mondayOf(s.date);
    for (const [name, list] of groupByExercise(arr)) {
      const r = ex.get(name) || { ex: name, group: list[0].group, n: 0, sets: 0, pts: [] };
      const e = exStats(list); r.n++; r.sets += e.work;
      if (e.e1rm) r.pts.push({ date: s.date, y: e.e1rm });
      ex.set(name, r);
    }
  }
  const first = sessions[0].date, last = sessions[sessions.length - 1].date;
  // год подписываем границами, если журнал начат не с января или год ещё идёт
  const late = first > `${y}-01-14`, going = todayISO() < `${y}-12-31`;
  const period = late && going && first !== last ? `с ${dayMonth(first)} по ${dayMonth(last)}` : late ? `с ${dayMonth(first)}` : going ? `по ${dayMonth(last)}` : '';
  const gains = [...ex.values()].filter(r => r.pts.length >= MIN_FOR_GAIN).map(r => {
    const best = maxBy(r.pts, p => p.y);
    return { ex: r.ex, from: r.pts[0], to: best, pct: (best.y / r.pts[0].y - 1) * 100, pts: r.pts };
  }).filter(g => g.pct >= 1).sort((a, b) => b.pct - a.pct);
  const m0 = +first.slice(5, 7) - 1, m1 = +last.slice(5, 7) - 1;
  const monthList = Array.from({ length: m1 - m0 + 1 }, (_, i) => ({ name: MONTH[m0 + i], ton: 0, n: 0, ...months.get(m0 + i) }));
  const by = ton ? r => r.ton : r => r.n;
  return {
    year: y, n: sessions.length, first, last, period, ton, reps, load: muscleLoad(sets), months: monthList,
    bestMonth: maxBy(monthList, by), bestWeek: maxBy([...weeks.values()], by), gains,
    freq: [...ex.values()].sort((a, b) => b.n - a.n || b.sets - a.sets)
  };
}

/** Плашка на главную: с декабря по конец января, когда итоги к месту. В январе — про прошедший год. */
export function yearTeaser(year) {
  const today = todayISO(), m = +today.slice(5, 7), now = +today.slice(0, 4);
  const y = m === 1 && +year === now ? now - 1 : +year;
  if (!(m === 12 && y === now) && !(m === 1 && y === now - 1)) return '';
  const d = yearData(y);
  if (!d || d.n < 5) return '';
  return `<button type="button" class="yr-tease" data-go="#/year/${y}"><b>Итоги ${y} года</b><span>${trainings(d.n)}${d.ton ? `, ${fmtMass(d.ton)}` : ''}${d.period ? ` ${d.period}` : ''}</span>
    <i aria-hidden="true">${[1, 2, 3, 4].map(i => `<u class="plan-${i}"></u>`).join('')}</i></button>`;
}

/* ============================== Страницы ============================== */

/** Крупная надпись: --n — число знаков в самой длинной строке, по нему CSS подбирает размер. */
const huge = (lines, cls = '') => `<p class="yr-huge ${cls}" style="--n:${Math.max(...lines.map(l => l.length), 2)}">${lines.map(l => `<span>${esc(l)}</span>`).join(' ')}</p>`;
/** Предлог не остаётся в конце строки: он переходит к следующему слову. */
const tie = s => String(s).replace(/(^|\s)(в|на|с|к|ко|за|из|под|над|от|до|для|и)\s+/gi, '$1$2\u00a0');
/** Название упражнения в одну–три короткие строки. */
function wrap(text, max = 12) {
  const out = [];
  for (const w of tie(text).split(/[ \t\n]+/)) {
    if (out.length && (out[out.length - 1] + ' ' + w).length <= max) out[out.length - 1] += ' ' + w; else out.push(w);
  }
  return out;
}

function gainLine(pts) {
  const W = 340, H = 110, t = pts.map(p => +parseISO(p.date)), t0 = Math.min(...t), t1 = Math.max(...t) || 1;
  const v = pts.map(p => p.y), lo = Math.min(...v), hi = Math.max(...v);
  const xy = pts.map((p, i) => [6 + ((t[i] - t0) / (t1 - t0 || 1)) * (W - 12), H - 6 - ((p.y - lo) / (hi - lo || 1)) * (H - 12)]);
  const top = xy[v.indexOf(hi)];
  return `<svg class="yr-line" viewBox="0 0 ${W} ${H}" aria-hidden="true"><polyline points="${xy.map(p => p.map(n => n.toFixed(1)).join(',')).join(' ')}"/><circle cx="${xy[0][0]}" cy="${xy[0][1].toFixed(1)}" r="5"/><circle cx="${top[0].toFixed(1)}" cy="${top[1].toFixed(1)}" r="5"/></svg>`;
}

function pages(d) {
  const out = [], months = d.months;
  out.push({ c: 1, t: 'Тренировки', h: `<h2>Ваш ${d.year} год в зале</h2>${huge([String(d.n)], 'num')}
    <p class="yr-say">${plural(d.n, 'тренировка', 'тренировки', 'тренировок')}${d.period ? ` ${d.period}` : ' за год'}</p>
    <ul class="yr-dots">${months.map(m => `<li><span>${m.name}</span><i aria-hidden="true">${'<u></u>'.repeat(m.n)}</i><b>${m.n}</b></li>`).join('')}</ul>` });

  if (d.ton) {
    const [v, unit] = d.ton >= 10000 ? [fmt(d.ton / 1000, 0), 'т'] : [fmt(d.ton, 0), 'кг'];
    out.push({ c: 2, t: 'Поднято', cls: 'yr-clip', h: `<h2>Поднято всего</h2>${huge([v + ' ' + unit], 'num')}
      <p class="yr-say">Это ${pl(Math.round(d.ton / 20), 'такой блин', 'таких блина', 'таких блинов')} по 20 кг. На\u00a0одну тренировку в среднем приходится ${fmtMass(d.ton / d.n)}.</p>
      <div class="yr-plate">${plateSVG({ label: '20', size: 460 })}</div>` });
  }
  if (d.load.length) {
    const [top, ...next] = d.load;
    out.push({ c: 3, t: 'Мышцы', cls: 'yr-map', h: `<h2>Больше всего нагрузки</h2>${huge(wrap(top.name, 12), 'word')}
      <p class="yr-say">${fmt(top.sets, 0)} условных подходов${next.length ? `. Дальше ${next.slice(0, 3).map(r => r.name.toLowerCase()).join(', ')}` : ''}.</p>
      <div class="yr-body">${bodyMap(d.load)}<p>Оценка по типу упражнений, не измерение</p></div>` });
  }
  if (d.gains.length) {
    const g = d.gains[0];
    out.push({ c: 4, t: 'Прирост', h: `<h2>Главный прирост: ${esc(g.ex.toLowerCase())}</h2>
      <p class="yr-from">${fmt(g.from.y)} кг<small>${dayMonth(g.from.date)}</small></p>${huge([fmt(g.to.y) + ' кг'], 'num')}
      <p class="yr-say">${dayMonth(g.to.date)}. Это расчётный вес на один повтор, а не поднятый.</p>${gainLine(g.pts)}
      ${d.gains.length > 1 ? `<ul class="yr-list">${d.gains.slice(1, 4).map(r => `<li><span>${esc(r.ex)}</span><b>с ${fmt(r.from.y)} до ${fmt(r.to.y)} кг</b></li>`).join('')}</ul>` : ''}` });
  }
  if (months.length > 1) {
    const b = d.bestMonth, max = Math.max(...months.map(m => (d.ton ? m.ton : m.n))) || 1, w = d.bestWeek;
    const sun = parseISO(w.monday); sun.setDate(sun.getDate() + 6);
    out.push({ c: 5, t: 'Лучший месяц', h: `<h2>Лучший месяц</h2>${huge([b.name], 'word')}
      <p class="yr-say">${trainings(b.n)}${d.ton ? `, поднято ${fmtMass(b.ton)}` : ''}.</p>
      <div class="yr-bars">${months.map(m => `<div class="${m === b ? 'hi' : ''}"><b>${d.ton ? fmt(m.ton / 1000, m.ton < 10000 ? 1 : 0) : m.n}</b><i style="--h:${((d.ton ? m.ton : m.n) / max).toFixed(3)}"></i><span>${m.name.slice(0, 3).toLowerCase()}</span></div>`).join('')}</div>
      <p class="yr-say sm">${d.ton ? 'Тонны по месяцам. ' : 'Тренировки по месяцам. '}Лучшая неделя с\u00a0${w.monday.slice(0, 7) === toISO(sun).slice(0, 7) ? +w.monday.slice(8) : dayMonth(w.monday)} по\u00a0${dayMonth(toISO(sun))}: ${trainings(w.n)}${d.ton ? `, ${fmtMass(w.ton)}` : ''}.</p>` });
  }
  const f = d.freq[0];
  if (f) out.push({ c: 1, t: 'Самое частое упражнение', h: `<h2>Чаще всего в журнале</h2>${huge(wrap(f.ex), 'word')}
    <p class="yr-say">В ${pl(f.n, 'тренировке', 'тренировках', 'тренировках')} из ${d.n}. Всего ${pl(f.sets, 'рабочий подход', 'рабочих подхода', 'рабочих подходов')}.</p>
    <ul class="yr-list pics">${d.freq.slice(1, 5).map(r => `<li>${miniMap(r.ex, r.group) || '<span class="bm-mini" aria-hidden="true"></span>'}<span>${esc(r.ex)}</span><b>${r.n}</b></li>`).join('')}</ul>` });

  const g = d.gains[0], row = (v, k) => `<li><b>${v}</b><span>${k}</span></li>`;
  out.push({ c: 2, t: 'Всё вместе', h: `<h2>${d.year} год${d.period ? `<br>${d.period}` : ''}</h2>
    <ul class="yr-sum">${row(d.n, plural(d.n, 'тренировка', 'тренировки', 'тренировок'))}${d.ton ? row(fmtMass(d.ton), 'поднято') : row(fmt(d.reps, 0), plural(d.reps, 'повтор', 'повтора', 'повторов'))}
      ${g ? row('+' + fmt(g.to.y - g.from.y) + ' кг', `прирост 1ПМ, ${esc(g.ex.toLowerCase())}`) : ''}${f ? row(f.n, `${plural(f.n, 'тренировка', 'тренировки', 'тренировок')} с\u00a0упражнением «${esc(tie(f.ex))}»`) : ''}</ul>
    <div class="yr-act"><button type="button" class="yr-btn full" data-share>Поделиться картинкой</button><button type="button" class="yr-btn" data-close>Закрыть</button></div>` });
  return out;
}

/* =============================== Экран =============================== */

let cameFrom = '#/';
addEventListener('hashchange', e => {
  const h = u => { const i = String(u).indexOf('#'); return i < 0 ? '#/' : u.slice(i); };
  if (h(e.newURL).startsWith('#/year/') && !h(e.oldURL).startsWith('#/year/')) cameFrom = h(e.oldURL) || '#/';
});

const ARROW = d => `<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** Экран #/year/:year. ctx — { nav, bindCommon }. */
export function renderYear(main, year, ctx) {
  const d = yearData(year), close = () => ctx.nav(cameFrom);
  if (!d) {
    main.innerHTML = `<section class="yr-none"><h1>В ${esc(year)} году тренировок нет</h1><p>Итоги появятся после первой записи в журнале.</p><button class="btn primary big" data-go="#/">На главный экран</button></section>`;
    return ctx.bindCommon(main);
  }
  const P = pages(d);
  let i = 0;
  main.innerHTML = `<div class="yr" role="region" aria-roledescription="листаемые страницы" aria-label="Итоги ${d.year} года" tabindex="-1">
    <h1 class="vh">Итоги ${d.year} года</h1>
    <div class="yr-track">${P.map((p, k) => `<section class="yr-p plan-${p.c} ${p.cls || ''}" aria-label="${k + 1} из ${P.length}: ${p.t}"><div class="yr-in">${p.h}</div></section>`).join('')}</div>
    <div class="yr-bar"><ol aria-hidden="true">${P.map(() => '<li></li>').join('')}</ol><button type="button" class="yr-x" data-close aria-label="Закрыть итоги">${ARROW('M6 6l12 12M18 6L6 18')}</button></div>
    <div class="yr-nav"><button type="button" data-prev aria-label="Предыдущая страница">${ARROW('M15 5l-7 7 7 7')}</button><span aria-live="polite"></span><button type="button" data-next aria-label="Следующая страница">${ARROW('M9 5l7 7-7 7')}</button></div>
  </div>`;
  const root = main.querySelector('.yr'), track = root.querySelector('.yr-track'), secs = [...track.children];
  const prev = root.querySelector('[data-prev]'), next = root.querySelector('[data-next]');
  const go = k => {
    i = Math.max(0, Math.min(P.length - 1, k));
    root.className = `yr plan-${P[i].c}${P[i].cls === 'yr-map' ? ' on-panel' : ''}${P[i].cls !== 'yr-clip' && secs[i].scrollHeight > secs[i].clientHeight + 2 ? ' solid' : ''}`;
    track.style.transform = `translateX(${-i * 100}%)`;
    secs.forEach((s, n) => { s.inert = n !== i; });
    root.querySelectorAll('.yr-bar li').forEach((li, n) => li.classList.toggle('on', n <= i));
    root.querySelector('.yr-nav span').textContent = `${i + 1} из ${P.length}`;
    prev.disabled = i === 0; next.disabled = i === P.length - 1;
  };
  prev.onclick = () => go(i - 1); next.onclick = () => go(i + 1);
  root.querySelectorAll('[data-close]').forEach(b => (b.onclick = close));
  root.querySelector('[data-share]').onclick = () => shareYear(d.year);

  // касание: левая треть — назад, остальное — вперёд; смахивание тянет страницу за пальцем
  let p0 = null;
  root.addEventListener('pointerdown', e => {
    if (e.button || e.target.closest('button, a')) return;
    p0 = { x: e.clientX, y: e.clientY, id: e.pointerId, drag: false };
  });
  root.addEventListener('pointermove', e => {
    if (!p0 || e.pointerId !== p0.id) return;
    const dx = e.clientX - p0.x;
    if (!p0.drag && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(e.clientY - p0.y)) { p0.drag = true; track.classList.add('drag'); root.setPointerCapture(e.pointerId); }
    if (p0.drag) { const edge = (i === 0 && dx > 0) || (i === P.length - 1 && dx < 0); track.style.transform = `translateX(calc(${-i * 100}% + ${edge ? dx / 4 : dx}px))`; }
  });
  const end = e => {
    if (!p0 || e.pointerId !== p0.id) return;
    const dx = e.clientX - p0.x, dy = e.clientY - p0.y, was = p0; p0 = null;
    track.classList.remove('drag');
    if (e.type === 'pointercancel') return go(i);
    if (was.drag) return go(Math.abs(dx) > 50 ? i + (dx < 0 ? 1 : -1) : i);
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) go(e.clientX < innerWidth / 3 ? i - 1 : i + 1);
  };
  root.addEventListener('pointerup', end); root.addEventListener('pointercancel', end);

  const key = e => {
    if (!root.isConnected) return removeEventListener('keydown', key);
    if (document.querySelector('.sheet-wrap')) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') go(i + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(i - 1);
    else if (e.key === 'Home') go(0); else if (e.key === 'End') go(P.length - 1);
    else if (e.key === 'Escape') close(); else return;
    e.preventDefault();
  };
  addEventListener('keydown', key);
  go(0); root.focus({ preventScroll: true });
}
