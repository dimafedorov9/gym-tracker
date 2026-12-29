// Точка входа: маршрутизация и экраны.
import { $, esc, uid, fmt, fmtMass, fmtDate, fmtDateLong, fmtDateShort, daysBetween, todayISO, plural, toast, weekKey, mondayOf, parseISO, toISO, storage, fmtDuration, num } from './util.js';
import { call, getConfig, setConfig, isConfigured, adminPin, setAdminPin, resetDemo, DEMO_PIN } from './api.js';
import { state, loadCache, refresh, onChange, nextPlan, activePlans, lastSetsFor, pendingCount, flushQueue, deleteSession, savePlans, saveSessions, saveBody, deleteBody, bodyWeightAt, exerciseCatalog, setting, setPref } from './store.js';
import { sessionToText, sessionsToText, parseText, parseBodyText, bodyToText, BODY_LABELS } from './textfmt.js';
import { exStats, exerciseRecords, replayAchievements, insights, groupVolume, totals, exerciseTrends, groupByExercise } from './calc.js';
import { lineChart, bindCharts, hbars, vbars, stackBars, heatmap } from './charts.js';
import { renderWorkout, getActive, createWorkout, editSession, stopWorkoutTimers } from './workout.js';
import { sheet, closeSheet, confirmSheet, promptSheet } from './ui.js';
import { planLoad, bodyMap, miniMap, exerciseZones, ZONES, CREDIT } from './muscles.js';
import { planClass, planLabel, plateSVG } from './plates.js';
import { renderResult, muscleCard, bindMuscleCard } from './result.js';
import { renderYear, yearTeaser } from './year.js';
import { LOGO } from './logo.js';

const main = $('#main');
const nav = h => (location.hash = h);
let achCache = null;
const achievements = () => (achCache ||= replayAchievements());
onChange(() => { achCache = null; });

/* ================================ Роутер ================================ */

const routes = [
  [/^#\/?$/, home], [/^#\/workout$/, workout], [/^#\/result\/(.+)$/, result], [/^#\/year\/(\d{4})$/, year],
  [/^#\/history$/, history], [/^#\/session\/(.+)$/, sessionView],
  [/^#\/progress(?:\/(.+))?$/, progress], [/^#\/stats$/, stats], [/^#\/body$/, body],
  [/^#\/settings$/, settings], [/^#\/admin$/, adminPlans], [/^#\/admin\/plan\/(.+)$/, adminPlan],
  [/^#\/setup$/, setup]
];
const TAB_OF = { '': 'home', settings: 'home', admin: 'home', session: 'history', year: 'stats' };   // экран → раздел в нижней панели

function route() {
  stopWorkoutTimers();
  closeSheet();
  const h = location.hash || '#/';
  if (!isConfigured() && h !== '#/setup') return nav('#/setup');
  for (const [re, fn] of routes) {
    const m = h.match(re);
    if (m) {
      const tab = h.split('/')[1] || '', cur = TAB_OF[tab] || tab;
      document.body.dataset.view = tab || 'home';
      document.querySelectorAll('.tabbar a').forEach(a => a.setAttribute('aria-current', a.dataset.tab === cur ? 'page' : 'false'));
      main.className = 'view-' + (tab || 'home');
      main.onclick = main.onchange = main.oninput = null;   // обработчики экрана тренировки не должны жить на других экранах
      fn(...m.slice(1).map(x => x && decodeURIComponent(x)));
      afterRender();
      if (!h.startsWith('#/workout')) window.scrollTo(0, 0);
      return;
    }
  }
  nav('#/');
}
window.addEventListener('hashchange', route);

/** Заголовки в цветном блоке занимают всю ширину: кегль подбирается под длину названия. */
function fitTitles() {
  main.querySelectorAll('[data-fit]').forEach(el => {
    const [min, max] = el.dataset.fit.split(',').map(Number);
    el.style.whiteSpace = 'nowrap'; el.style.fontSize = max + 'px';
    const k = el.clientWidth / el.scrollWidth, size = Math.floor(max * Math.min(1, k) * (k < 1 ? 0.99 : 1));
    if (size < min) el.style.whiteSpace = '';
    el.style.fontSize = Math.max(min, size) + 'px';
  });
}
function afterRender() { fitTitles(); paintThemeColor(); }
document.fonts?.ready.then(fitTitles);
document.fonts?.addEventListener?.('loadingdone', fitTitles);

// графики рисуются под ширину экрана: после поворота телефона рисуем заново
let lastW = innerWidth, resizeT;
window.addEventListener('resize', () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => {
    if (innerWidth === lastW) return;
    lastW = innerWidth;
    if (['progress', 'stats', 'body'].includes(document.body.dataset.view) && !document.querySelector('.sheet-wrap')) { const y = scrollY; route(); window.scrollTo(0, y); } else fitTitles();
  }, 200);
});

function syncBadge() {
  const n = pendingCount();
  if (n && state.sending) return '<div class="banner" data-sending role="status">Отправляю в таблицу…</div>';
  if (n) return `<button class="banner warn" data-sync>Не отправлено на сервер: ${n} ${plural(n, 'тренировка', 'тренировки', 'тренировок')}. Отправить сейчас</button>`;
  if (state.offline) return `<div class="banner">Нет связи с сервером. Показаны сохранённые данные.</div>`;
  if (state.error) return `<div class="banner warn">Таблица не обновилась: ${esc(state.error)}. Показаны сохранённые данные.</div>`;
  return '';
}
/** Отправка закончилась, а экран тот же: меняем плашку на месте, не перерисовывая остальное. */
onChange(() => main.querySelectorAll('.banner').forEach(b => { b.outerHTML = syncBadge(); bindSync(main); }));
function bindSync(root) {
  const b = root.querySelector('[data-sync]');
  if (b) b.onclick = async () => {
    b.disabled = true; b.textContent = 'Отправляю…';
    const ok = await flushQueue(); toast(ok ? 'Всё отправлено' : state.error || 'Пока нет связи', ok ? 'ok' : 'warn'); route();
  };
}
const isAdmin = () => !!adminPin();

/* ============================== Общие куски ============================== */

const svg = (d, extra = '') => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" ${extra}>${d}</svg>`;
const IC = {
  back: svg('<path d="M14.5 5.5 8 12l6.5 6.5"/>'), up: svg('<path d="m6 14.5 6-6 6 6"/>'), down: svg('<path d="m6 9.5 6 6 6-6"/>'),
  go: svg('<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>'), close: svg('<path d="m6.5 6.5 11 11m0-11-11 11"/>'),
  more: svg('<g fill="currentColor" stroke="none"><circle cx="5.5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="18.5" cy="12" r="1.9"/></g>'),
  // настройки — ползунки в той же линии, что и нижняя панель
  gear: svg('<path d="M3.5 7.5h9M18.5 7.5h2M3.5 16.5h2M11.5 16.5h9"/><circle cx="15.5" cy="7.5" r="2.7"/><circle cx="8.5" cy="16.5" r="2.7"/>'),
  record: svg('<path d="M12 19.5V5.5M5.8 11.5 12 5.3l6.2 6.2"/>'),
  volume: svg('<path d="M4.5 17.5h15M6.5 12.5h11M8.5 7.5h7"/>'),
  plan: svg('<path d="m5 12.7 4.7 4.6L19.3 7.3"/>'),
  milestone: svg('<circle cx="12" cy="12" r="7.7"/><circle cx="12" cy="12" r="1.6"/>'),
  streak: svg('<path d="M5 8v8M9.7 8v8M14.3 8v8M3.5 14.5l15.5-6"/>'),
  new: svg('<path d="M12 5.5v13M5.5 12h13"/>'),
  good: svg('<path d="m5.5 15.5 5-5 3 3 5-6"/>'), warn: svg('<path d="M12 5v9M12 18.2v.3"/>'), info: svg('<path d="M6 12h12"/>')
};

const plate = (name, size, opt = {}) => `<span class="pm ${planClass(name)}">${plateSVG({ label: planLabel(name), size, ...opt })}</span>`;
const signed = (v, d = 1) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt(Math.abs(v), d)}`;
const deltaCls = v => (v > 0.05 ? 'up' : v < -0.05 ? 'down' : '');
const delta = (v, u) => `<span class="dl ${deltaCls(v)}">${signed(v)}${u}</span>`;
/** Масса с единицей отдельно, чтобы единицу набрать мельче: 4 570 кг, 52,3 т. */
const mass = kg => { const [, n, u] = /^(.*)\s(\S+)$/.exec(fmtMass(kg)); return `${n}<i>${u}</i>`; };
/** Для столбца тренировок: всегда тонны с одним знаком, чтобы числа сравнивались глазами. */
const tons = kg => (kg >= 50 ? `${(kg / 1000).toLocaleString('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}<i>т</i>` : mass(kg));
const figure = (k, v, u = '', s = '') => `<div><dt>${esc(k)}</dt><dd><b>${v}${u ? `<i>${u}</i>` : ''}</b>${s ? `<small>${s}</small>` : ''}</dd></div>`;
const nTrain = n => `${n} ${plural(n, 'тренировка', 'тренировки', 'тренировок')}`;
const nSets = n => `${n} ${plural(n, 'подход', 'подхода', 'подходов')}`;
const nEx = n => `${n} ${plural(n, 'упражнение', 'упражнения', 'упражнений')}`;
const nRec = n => `${n} ${plural(n, 'рекорд', 'рекорда', 'рекордов')}`;
const nDays = n => `${n} ${plural(n, 'день', 'дня', 'дней')}`;
const recordsOf = id => (achievements().get(id) || []).filter(a => a.kind === 'record');
const pageHead = (title, right = '') => `<header class="top"><h1 class="h1">${esc(title)}</h1>${right}</header>`;
const subHead = (title, back, label = 'Назад', right = '') => `<header class="top sub-top"><button class="icon-btn" ${back} aria-label="${label}">${IC.back}</button><h1 class="h1">${esc(title)}</h1>${right}</header>`;

/** Ширина графика: колонка на широком экране, вся ширина на телефоне. */
const wide = () => innerWidth >= 900;
const chartWidth = () => {
  const cs = getComputedStyle(main), w = main.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  return Math.max(280, Math.round(wide() ? (w - 48) / 2 : w));
};

/** В calc.js рост записан как «69 → 70 кг»; на экране пишем так же, как остальные рекорды: «70 кг (было 69)». */
const achText = d => d.replace(/(\S+) → (\S+) кг/, '$2 кг (было $1)');
function achList(list) {
  return `<ul class="ach">${list.map(a => `<li class="a-${a.kind}"><i aria-hidden="true">${IC[a.kind] || IC.new}</i><div><b>${esc(a.title)}</b><span>${esc(achText(a.detail))}</span></div></li>`).join('')}</ul>`;
}
function insightList(list) {
  return `<ul class="ins">${list.map(i => `<li class="t-${i.tone}"><i aria-hidden="true">${IC[i.tone] || IC.info}</i><span>${esc(i.text)}</span></li>`).join('')}</ul>`;
}

/** Строка тренировки в списках. */
function histRow(s) {
  const st = exStats(setsOf(s.id)), rec = recordsOf(s.id).length, d = parseISO(s.date);
  const sub = [`${fmtDate(s.date)}, ${d.toLocaleString('ru-RU', { weekday: 'short' })}`, nSets(st.sets), s.duration_min && fmtDuration(s.duration_min), s.rating && `оценка ${s.rating} из 5`].filter(Boolean);
  return `<a class="hist" href="#/session/${encodeURIComponent(s.id)}">${plate(s.plan, 46)}
    <span class="h-m"><b>${esc(s.plan)}</b><small>${sub.join(', ')}</small>${s.pending ? '<em class="pend">не отправлено</em>' : ''}</span>
    <span class="h-r"><b class="fig">${tons(st.tonnage)}</b>${rec ? `<em class="rec">${IC.record}${nRec(rec)}</em>` : ''}</span></a>`;
}

/* ================================ Сегодня ================================ */

function home() {
  const active = getActive(), next = nextPlan(), today = todayISO();
  const last = state.sessions[state.sessions.length - 1];
  const brand = `<div class="hero-top"><span class="brand">${LOGO(30)}<span>Журнал зала</span></span><button class="icon-btn" data-go="#/settings" aria-label="Настройки">${IC.gear}</button></div>`;
  let hero, plan = '', muscles = '';

  if (active) {
    const live = active.exercises.filter(e => !e.skipped), all = live.flatMap(e => e.sets), done = all.filter(s => s.done).length;
    const now = live.find(e => e.sets.some(s => !s.done));
    hero = `<section class="hero live ${planClass(active.plan)}">${brand}
      <p class="hero-k">${active.editing ? `Правка, ${fmtDateLong(active.date)}` : 'Тренировка идёт'}</p>
      <h1 data-fit="46,104">${esc(active.plan)}</h1>
      <div class="hero-mid"><div class="hero-plate">${plateSVG({ label: planLabel(active.plan), size: 144, progress: all.length ? done / all.length : 0, ticks: Math.min(all.length || 40, 60) })}</div><div class="hero-sub"><b class="hero-n">${done}<i>из ${all.length}</i></b><span>${plural(all.length, 'подхода', 'подходов', 'подходов')} сделано</span>${now ? `<span class="hero-now">${done ? 'Дальше' : 'Первое'}: ${esc(now.exercise)}</span>` : ''}</div></div>
      <button class="btn hero-go" data-go="#/workout">${active.editing ? 'Продолжить правку' : 'Продолжить тренировку'}</button></section>`;
    plan = `<section class="sec s-plan ${planClass(active.plan)}"><h2>Упражнения</h2><ol class="plan-list">${active.exercises.map(e => {
      const d = e.sets.filter(s => s.done).length, full = e.sets.length && d === e.sets.length;
      return `<li class="${full ? 'done' : ''}${e.skipped ? ' off' : ''}"><a href="#/workout">${miniMap(e.exercise, e.group) || '<span class="bm-mini"></span>'}<span class="pl-n">${esc(e.exercise)}${e.skipped ? '<small>пропущено</small>' : ''}</span><span class="pl-s"><b class="fig">${d}<i>из ${e.sets.length}</i></b></span></a></li>`;
    }).join('')}</ol></section>`;
  } else if (next) {
    const prev = [...state.sessions].reverse().find(s => s.plan === next.name);
    const setsN = next.items.reduce((a, i) => a + (i.sets || 0), 0);
    hero = `<section class="hero ${planClass(next.name)}">${brand}
      <p class="hero-k">${fmtDateLong(today)}</p>
      <h1 data-fit="46,104">${esc(next.name)}</h1>
      <div class="hero-mid"><div class="hero-plate">${plateSVG({ label: planLabel(next.name), size: 144 })}</div><div class="hero-sub"><span>${nEx(next.items.length)}</span><span>${nSets(setsN)}</span>${prev ? `<span>Прошлая ${daysBetween(prev.date, today) === 0 ? 'сегодня' : fmtDate(prev.date).replace(' ', '\u00a0')}</span>` : ''}</div></div>
      <button class="btn hero-go" data-start="${esc(next.id)}">Начать тренировку</button>
      ${state.plans.length > 1 ? '<button class="hero-alt" data-other>Другая тренировка</button>' : ''}</section>`;
    plan = `<section class="sec s-plan ${planClass(next.name)}"><h2>План</h2><ol class="plan-list">${next.items.map(it => {
      const l = lastSetsFor(it.exercise), w = l ? exStats(l.sets).maxW : null;
      return `<li><a href="#/progress/${encodeURIComponent(it.exercise)}">${miniMap(it.exercise, it.group) || '<span class="bm-mini"></span>'}<span class="pl-n">${esc(it.exercise)}</span><span class="pl-s"><b class="fig">${it.sets}×${it.reps}</b>${w ? `<small>${fmt(w, 2)} кг</small>` : ''}</span></a></li>`;
    }).join('')}</ol></section>`;
    const load = planLoad(next.items), top = load.filter(z => z.main), help = load.filter(z => !z.main && z.sets >= 1);
    if (load.length) muscles = `<section class="panel ${planClass(next.name)}"><h2>Что будет работать</h2><div class="mu">${bodyMap(load)}
      <div class="mu-t">${top.length ? `<h3>Основная работа</h3><p class="mu-main">${top.map((z, i) => esc(i ? z.name.toLowerCase() : z.name)).join(', ')}</p>` : ''}${help.length ? `<h3>Помогают</h3><p>${help.map((z, i) => esc(i ? z.name.toLowerCase() : z.name)).join(', ')}</p>` : ''}</div></div></section>`;
  } else {
    hero = `<section class="hero plan-5">${brand}<h1 data-fit="46,104">Плана пока нет</h1><p class="hero-text">Планы тренировок добавляет администратор: в настройках есть вход по PIN.</p>
      <button class="btn hero-go" data-go="#/settings">Открыть настройки</button></section>`;
  }

  // семь дней этой недели
  const mon = parseISO(mondayOf(today)), byDate = new Map(state.sessions.map(s => [s.date, s]));
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(mon); d.setDate(d.getDate() + i); return toISO(d); });
  const wk = state.sessions.filter(s => weekKey(s.date) === weekKey(today));
  const wkTon = wk.reduce((a, s) => a + exStats(setsOf(s.id)).tonnage, 0);
  const week = `<section class="sec s-week"><div class="sec-h"><h2>Неделя</h2><p>${wk.length ? `${nTrain(wk.length)}, ${fmtMass(wkTon)}` : 'Тренировок ещё не было'}</p></div>
    <ol class="week">${days.map((iso, i) => {
      const s = byDate.get(iso), wd = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'][i], now = iso === today;
      const mark = s ? plate(s.plan, 40) : `<span class="day-0${now && next ? ' ' + planClass(next.name) : ''}">${parseISO(iso).getDate()}</span>`;
      const label = `${wd}, ${fmtDateLong(iso).split(',')[0]}: ${s ? esc(s.plan) : now ? 'сегодня' : 'без тренировки'}`;
      return `<li class="${now ? 'now' : ''}">${s ? `<a href="#/session/${encodeURIComponent(s.id)}" aria-label="${label}">${mark}<small aria-hidden="true">${wd}</small></a>` : `<span class="day" aria-label="${label}" role="img">${mark}<small aria-hidden="true">${wd}</small></span>`}</li>`;
    }).join('')}</ol></section>`;

  const md = +today.slice(5).replace('-', ''), ty = md >= 1210 ? +today.slice(0, 4) : md <= 131 ? +today.slice(0, 4) - 1 : 0;
  const teaser = ty ? yearTeaser(ty) : '';

  let side = '';
  if (last) {
    const ach = (achievements().get(last.id) || []).filter(a => a.kind !== 'new');
    ach.sort((a, b) => (b.kind === 'record') - (a.kind === 'record'));
    side += `<section class="sec"><h2>Последняя тренировка</h2>${histRow(last)}${ach.length ? achList(ach.slice(0, 3)) : ''}
      ${ach.length > 3 ? `<button class="link" data-go="#/session/${encodeURIComponent(last.id)}">Показать ещё ${ach.length - 3}</button>` : ''}</section>`;
  }
  // если не был в зале больше 10 дней, «давно не работало» всё сразу — об этом скажут выводы
  const stale = last && daysBetween(last.date, today) <= STALE_DAYS ? staleZones() : [];
  if (stale.length) side += `<section class="sec"><h2>Давно не работали</h2><ul class="stale">${stale.slice(0, 6).map(z => `<li><span>${esc(z.name)}</span><b>${nDays(z.days)}</b></li>`).join('')}</ul>${stale.length > 6 ? `<p class="note">И ещё зон: ${stale.length - 6}</p>` : ''}</section>`;
  const ins = insights().slice(0, 2);
  if (ins.length) side += `<section class="sec"><h2>Выводы</h2>${insightList(ins)}<button class="link" data-go="#/stats">Вся статистика</button></section>`;

  main.innerHTML = `${hero}<div class="s-mid">${syncBadge()}${teaser}${week}</div>${plan}<div class="s-side">${muscles}${side}</div>`;
  bindCommon(main);
  main.querySelectorAll('[data-start]').forEach(b => (b.onclick = () => startPlan(b.dataset.start)));
  const other = main.querySelector('[data-other]');
  if (other) other.onclick = choosePlan;
}

const STALE_DAYS = 10;
/** Зоны, которые раньше работали заметно (целевая или помогающая мышца), но дольше 10 дней без нагрузки. */
function staleZones() {
  const lastDay = new Map(), today = todayISO();
  for (const x of state.sets) {
    if (x.warmup) continue;
    for (const [z, k] of Object.entries(exerciseZones(x.exercise, x.group))) if (k >= 0.5 && !(lastDay.get(z) >= x.date)) lastDay.set(z, x.date);
  }
  return [...lastDay].map(([z, date]) => ({ name: ZONES[z].name, days: daysBetween(date, today) })).filter(r => r.days > STALE_DAYS).sort((a, b) => b.days - a.days);
}

function startPlan(id) {
  const p = state.plans.find(x => x.id === id);
  createWorkout(p); nav('#/workout');
}
function choosePlan() {
  const next = nextPlan();
  sheet({
    title: 'Выбрать тренировку',
    body: `<div class="menu">${state.plans.map(p => `<button class="menu-i with-pm" data-p="${esc(p.id)}">${plate(p.name, 46)}<span><b>${esc(p.name)}</b>${p.id === next?.id ? '<em>по очереди</em>' : ''}${!p.active ? '<em>не в ротации</em>' : ''}<small>${p.items.map(i => esc(i.exercise)).join(', ')}</small></span></button>`).join('')}</div>`,
    onMount: (el, close) => el.querySelectorAll('[data-p]').forEach(b => (b.onclick = () => { close(); startPlan(b.dataset.p); }))
  });
}

function workout() { renderWorkout(main, nav); }

const screenCtx = { nav, bindCommon, syncBadge, exportOne, achList, achievements };
function result(id) { renderResult(main, id, screenCtx); }
function year(y) { renderYear(main, +y, screenCtx); }

/* ================================ История ================================ */

function history() {
  const months = new Map();
  for (const s of [...state.sessions].reverse()) { const m = s.date.slice(0, 7); if (!months.has(m)) months.set(m, []); months.get(m).push(s); }
  const thisYear = todayISO().slice(0, 4);
  const out = [...months].map(([m, list]) => {
    const name = parseISO(m + '-01').toLocaleString('ru-RU', { month: 'long' }), ton = list.reduce((a, s) => a + exStats(setsOf(s.id)).tonnage, 0);
    return `<section class="month"><div class="sec-h"><h2>${name[0].toUpperCase() + name.slice(1)}${m.slice(0, 4) === thisYear ? '' : ' ' + m.slice(0, 4)}</h2><p>${nTrain(list.length)}, ${fmtMass(ton)}</p></div>${list.map(histRow).join('')}</section>`;
  }).join('');
  main.innerHTML = `${pageHead('История', `<button class="chip" data-import>Импорт</button><button class="chip" data-export ${months.size ? '' : 'disabled'}>Экспорт</button>`)}${syncBadge()}
    ${out ? `<div class="months">${out}</div>` : '<p class="empty">Здесь появятся сохранённые тренировки. Прошлые записи можно добавить через «Импорт».</p>'}`;
  bindCommon(main);
  main.querySelector('[data-import]').onclick = importSheet;
  main.querySelector('[data-export]').onclick = exportRange;
}

function sessionView(id) {
  const s = state.sessions.find(x => x.id === id);
  if (!s) return nav('#/history');
  const sets = setsOf(id), byEx = groupByExercise(sets), st = exStats(sets);
  const ach = (achievements().get(id) || []).filter(a => a.kind !== 'new');
  main.innerHTML = `<section class="hero sess ${planClass(s.plan)}">
      <div class="hero-top"><button class="icon-btn" data-go="#/history" aria-label="К истории">${IC.back}</button></div>
      <div class="hero-plate">${plateSVG({ label: planLabel(s.plan), size: 180 })}</div>
      <p class="hero-k">${fmtDateLong(s.date)}${s.date.slice(0, 4) === todayISO().slice(0, 4) ? '' : ' ' + s.date.slice(0, 4)}</p>
      <h1 data-fit="40,96">${esc(s.plan)}</h1>
      <dl class="hero-nums">${figure('Тоннаж', mass(st.tonnage))}${figure('Подходы', st.sets)}${figure('Повторы', st.reps)}${s.duration_min ? figure('Время', fmtDuration(s.duration_min)) : ''}${s.rating ? figure('Оценка', `${s.rating}<i>из 5</i>`) : ''}</dl>
    </section>
    <div class="s-mid">${syncBadge()}${s.comment ? `<p class="quote">${esc(s.comment)}</p>` : ''}${muscleCard(sets, { planName: s.plan })}
      ${ach.length ? `<section class="sec"><h2>Достижения</h2>${achList(ach)}</section>` : ''}</div>
    <div class="s-side"><section class="sec ${planClass(s.plan)}"><h2>Упражнения</h2>${[...byEx].map(([ex, arr]) => {
      const es = exStats(arr), note = arr.find(x => x.ex_note)?.ex_note;
      return `<article class="sx">${miniMap(ex, arr[0].group) || '<span class="bm-mini"></span>'}<div><h3><a href="#/progress/${encodeURIComponent(ex)}">${esc(ex)}</a></h3>${es.e1rm ? `<p class="sx-rm">1ПМ около ${fmt(es.e1rm)} кг</p>` : ''}
        <div class="sx-sets">${arr.map(setChip).join('')}</div>
        ${arr.filter(x => x.set_note).map(x => `<p class="small muted">Подход ${x.set_no}: ${esc(x.set_note)}</p>`).join('')}
        ${note ? `<p class="small">${esc(note)}</p>` : ''}</div></article>`;
    }).join('')}${setLegend(sets)}</section>
    <div class="row-btns"><button class="btn primary" data-text>Текст для тренера</button></div>
    <div class="row-btns"><button class="btn ghost" data-edit>Редактировать</button>${isAdmin() ? '<button class="btn ghost danger-t" data-del>Удалить</button>' : ''}</div></div>`;
  bindCommon(main);
  bindMuscleCard(main, sets);
  main.querySelector('[data-text]').onclick = () => exportOne(id);
  main.querySelector('[data-edit]').onclick = async () => {
    if (getActive() && !(await confirmSheet('Есть незаконченная тренировка', 'Её отметки пропадут, если открыть правку этой.', 'Открыть правку', true))) return;
    editSession(id); nav('#/workout');
  };
  const del = main.querySelector('[data-del]');
  if (del) del.onclick = async () => {
    if (!(await confirmSheet('Удалить тренировку?', `${s.plan}, ${fmtDateLong(s.date)}. Строки удалятся из таблицы.`, 'Удалить', true))) return;
    try { await deleteSession(id); toast('Удалено', 'ok'); nav('#/history'); } catch (e) { toast(e.message, 'err'); }
  };
}

const isLess = x => x.target_reps && x.reps < x.target_reps, isMore = x => x.target_reps && x.reps > x.target_reps;
const setChip = x => `<span class="${x.warmup ? 'warm' : ''}${isLess(x) ? ' less' : isMore(x) ? ' more' : ''}" ${x.set_note ? `title="${esc(x.set_note)}"` : ''}>${x.weight != null ? `${fmt(x.weight, 2)}<i>×</i>` : ''}${x.reps}${x.set_note ? '*' : ''}</span>`;
/** Подпись к цветам подходов — только к тем, что есть на экране. */
function setLegend(sets) {
  const k = [sets.some(x => x.warmup) && ['warm', 'разминка'], sets.some(isLess) && ['less', 'меньше плана'], sets.some(isMore) && ['more', 'больше плана']].filter(Boolean);
  return k.length ? `<p class="set-legend">${k.map(([c, t]) => `<span class="${c}">${t}</span>`).join('')}</p>` : '';
}

/* ======================== Текст: экспорт и импорт ======================== */

const setsOf = id => state.bySession.get(id) || [];

function exportOne(id) {
  const s = state.sessions.find(x => x.id === id);
  textSheet({ title: 'Текст для тренера', file: `тренировка_${s.date}.txt`, make: o => sessionToText(s, setsOf(id), o) });
}

function exportRange() {
  const last = state.sessions[state.sessions.length - 1];
  const from0 = (() => { const d = parseISO(last.date); d.setDate(d.getDate() - 13); return toISO(d); })();
  let from = from0, to = last.date;
  const pick = () => state.sessions.filter(s => s.date >= from && s.date <= to);
  textSheet({
    title: 'Экспорт тренировок',
    head: `<div class="two"><label class="field"><span>С</span><input type="date" id="ex-from" value="${from}"></label>
      <label class="field"><span>По</span><input type="date" id="ex-to" value="${to}"></label></div>
      <p class="small muted" data-count></p>`,
    file: () => `тренировки_${from}_${to}.txt`,
    make: o => sessionsToText(pick().map(s => ({ session: s, sets: setsOf(s.id) })), o),
    mount: (el, update) => {
      const cnt = () => { const n = pick().length; el.querySelector('[data-count]').textContent = `${n} ${plural(n, 'тренировка', 'тренировки', 'тренировок')}`; };
      el.querySelector('#ex-from').onchange = e => { from = e.target.value || from0; cnt(); update(); };
      el.querySelector('#ex-to').onchange = e => { to = e.target.value || last.date; cnt(); update(); };
      cnt();
    }
  });
}

/** Панель с готовым текстом: скопировать, поделиться, скачать. */
function textSheet({ title, head = '', make, file, mount, noNames = false }) {
  const canShare = typeof navigator.share === 'function';
  sheet({
    title,
    body: `${head}
      <label class="toggle" ${noNames ? 'hidden' : ''}><input type="checkbox" id="ex-short"><span>Короткие названия, как в журнале</span></label>
      <textarea class="txt-out" id="ex-text" readonly rows="14" aria-label="Текст тренировки"></textarea>
      <div class="row-btns"><button class="btn primary" data-copy>Скопировать</button>${canShare ? '<button class="btn ghost" data-share>Поделиться</button>' : ''}<button class="btn ghost" data-dl>Скачать .txt</button></div>`,
    onMount: el => {
      const ta = el.querySelector('#ex-text'), short = el.querySelector('#ex-short');
      const update = () => { ta.value = make({ names: short.checked ? 'short' : 'full' }); };
      short.onchange = update;
      mount && mount(el, update);
      update();
      el.querySelector('[data-copy]').onclick = async () => { const ok = await copyText(ta); toast(ok ? 'Скопировано' : 'Не удалось скопировать, выделите текст вручную', ok ? 'ok' : 'warn'); };
      const sh = el.querySelector('[data-share]');
      if (sh) sh.onclick = () => navigator.share({ title, text: ta.value }).catch(() => {});
      el.querySelector('[data-dl]').onclick = () => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([ta.value], { type: 'text/plain;charset=utf-8' }));
        a.download = typeof file === 'function' ? file() : file; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      };
    }
  });
}

async function copyText(ta) {
  try { await navigator.clipboard.writeText(ta.value); return true; } catch (e) {}
  try { ta.focus(); ta.select(); ta.setSelectionRange(0, ta.value.length); return document.execCommand('copy'); } catch (e) { return false; }
}

const IMPORT_HINT = `25.10.2026. Тренировка №1

Грудь. Жим штанги лежа на горизонтальной скамье — (20), (40), 50, 55, 60*^ х 6
Пресс. Подъём корпуса на наклонной скамье — 15 х 3

*Со страховкой
^5 раз`;

function importSheet() {
  let parsed = null;
  sheet({
    title: 'Импорт из текста',
    body: `<p class="sheet-text">Вставьте одну или несколько тренировок в формате заметок. Вес в скобках считается разминкой. Сноска «N раз» говорит, сколько повторов сделано на самом деле.</p>
      <textarea class="txt-out" id="im-text" rows="10" placeholder="${esc(IMPORT_HINT)}" aria-label="Текст тренировок"></textarea>
      <div class="row-btns"><button class="btn ghost" data-file>Из файла .txt</button><button class="btn primary" data-parse>Разобрать</button></div>
      <input type="file" accept=".txt,text/plain" id="im-file" hidden>
      <div data-preview></div>`,
    onMount: (el, close) => {
      const ta = el.querySelector('#im-text'), pv = el.querySelector('[data-preview]'), fi = el.querySelector('#im-file');
      el.querySelector('[data-file]').onclick = () => fi.click();
      fi.onchange = async () => { if (fi.files[0]) { ta.value = await fi.files[0].text(); run(); } };
      el.querySelector('[data-parse]').onclick = run;
      function run() {
        parsed = parseText(ta.value, exerciseCatalog());
        const planNames = new Set(state.plans.map(p => p.name));
        parsed.sessions.forEach(s => { s.existing = state.sessions.find(x => x.date === s.date && x.plan === s.plan) || null; s.pick = !s.existing && !s.hasErrors; });
        const newEx = [...new Set(parsed.sessions.flatMap(s => s.newExercises))];
        pv.innerHTML = `
          ${parsed.errors.length ? `<div class="im-err"><b>Не разобрано</b>${parsed.errors.map(e => `<p>${esc(e)}</p>`).join('')}</div>` : ''}
          ${parsed.sessions.length ? `<div class="im-list">${parsed.sessions.map((s, i) => {
            const ex = new Set(s.sets.map(x => x.exercise)).size;
            return `<label class="im-row"><input type="checkbox" data-i="${i}" ${s.pick ? 'checked' : ''}>
              <span><b>${fmtDateShort(s.date)}.${s.date.slice(0, 4)}, ${esc(s.plan)}</b>
              <small>${ex} ${plural(ex, 'упражнение', 'упражнения', 'упражнений')}, ${s.sets.length} ${plural(s.sets.length, 'подход', 'подхода', 'подходов')}${planNames.has(s.plan) ? '' : ', такого плана нет, сохранится как есть'}</small>
              ${s.existing ? '<em class="st warn">Уже есть в журнале. Отметьте, чтобы заменить</em>' : '<em class="st ok">Новая</em>'}</span></label>`;
          }).join('')}</div>` : ''}
          ${newEx.length ? `<p class="small">Новые упражнения: ${newEx.map(esc).join(', ')}. Если это опечатка в названии, исправьте текст и разберите заново.</p>` : ''}
          ${parsed.sessions.length ? `<div class="row-btns"><button class="btn primary big" data-save></button></div>` : ''}`;
        const btn = pv.querySelector('[data-save]');
        const label = () => { const n = parsed.sessions.filter(s => s.pick).length; btn.textContent = n ? `Сохранить ${n} ${plural(n, 'тренировку', 'тренировки', 'тренировок')}` : 'Ничего не выбрано'; btn.disabled = !n; };
        pv.querySelectorAll('[data-i]').forEach(c => (c.onchange = () => { parsed.sessions[+c.dataset.i].pick = c.checked; label(); }));
        if (btn) { label(); btn.onclick = save; }
      }
      async function save() {
        const list = parsed.sessions.filter(s => s.pick).map(s => {
          const ex = s.existing;
          const session = {
            id: ex ? ex.id : uid('s'), date: s.date, plan: s.plan,
            started: ex?.started || '', finished: ex?.finished || '', duration_min: ex?.duration_min ?? '',
            rating: s.rating || ex?.rating || '', comment: s.comment || ex?.comment || '', source: ex?.source || 'text'
          };
          const sets = s.sets.map(x => ({ ...x, weight: x.weight ?? '', target_reps: x.target_reps ?? '', warmup: x.warmup ? 1 : 0 }));
          return { session, sets };
        });
        close();
        const ok = await saveSessions(list);
        toast(ok ? `Сохранено: ${list.length}` : 'Сохранено на устройстве, отправлю при появлении сети', ok ? 'ok' : 'warn');
        route();
      }
    }
  });
}

/* ================================== Тело ================================== */

const BODY_EXTRA = ['chest', 'hips', 'arm', 'thigh'];
const KEY_LIFTS = ['Жим лёжа', 'Жим ногами', 'Тяга горизонтального блока', 'Тяга вертикального блока'];

function body() {
  const B = state.body, today = todayISO();
  const width = chartWidth();
  const head = pageHead('Тело', `<button class="chip" data-bimport>Импорт</button><button class="chip" data-bexport ${B.length ? '' : 'disabled'}>Экспорт</button>`);
  if (!B.length) {
    main.innerHTML = head + `<section class="blank"><h2>Замеров пока нет</h2><p>Записывайте вес и талию раз в пару недель. Здесь появятся графики, темп и сила на килограмм веса.</p>
      <button class="btn primary big" data-badd>Добавить замер</button></section>`;
    bindBody(); return;
  }
  const last = B[B.length - 1];
  const series = k => B.filter(b => b[k] != null);
  const W = series('weight'), Wa = series('waist');
  const step = (arr, k) => arr.length > 1 ? arr[arr.length - 1][k] - arr[arr.length - 2][k] : null;
  const since = (arr, k) => arr.length > 1 ? arr[arr.length - 1][k] - arr[0][k] : null;
  const chg = (v, u) => (Math.abs(v) < 0.005 ? 'без изменений' : `${signed(v, 2)} ${u}`);
  const ago = daysBetween(last.date, today);
  const big = (name, arr, k, u) => {
    if (!arr.length) return `<div><h2>${name}</h2><b class="huge">—</b></div>`;
    const v = arr[arr.length - 1][k], d1 = step(arr, k), d2 = since(arr, k);
    return `<div><h2>${name}</h2><b class="huge">${fmt(v, 2)}<i>${u}</i></b>${d1 != null ? `<p>${chg(d1, u)}<small>к прошлому замеру</small></p>` : ''}${d2 != null && arr.length > 2 ? `<p>${chg(d2, u)}<small>с ${fmtDate(arr[0].date)}</small></p>` : ''}</div>`;
  };

  // темп веса: линейная регрессия по замерам за 8 недель (не меньше трёх последних замеров)
  let pace = '';
  const recent = W.filter(b => daysBetween(b.date, today) <= 56);
  const use = recent.length >= 3 ? recent : W.slice(-3);
  if (use.length >= 2) {
    const x0 = parseISO(use[0].date);
    const xs = use.map(b => (parseISO(b.date) - x0) / 86400000 / 7), ys = use.map(b => b.weight);
    const n = xs.length, mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
    const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
    const slope = sxx ? xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / sxx : 0;
    pace = `Темп с ${fmtDate(use[0].date)} по ${fmtDate(use[n - 1].date)}: ${slope >= 0 ? '+' : '−'}${fmt(Math.abs(slope), 2)} кг в неделю, это ${fmt(Math.abs(slope) / my * 100, 2)}% веса тела.`;
  }

  // сила на кг веса тела: лучшая оценка 1ПМ за последние 4 тренировки упражнения
  const rel = !W.length ? [] : KEY_LIFTS.map(ex => {
    const h = exerciseRecords(ex).history.filter(r => r.e1rm);
    if (!h.length) return null;
    const lastBest = h.slice(-4).reduce((a, r) => (r.e1rm > a.e1rm ? r : a));
    const bw = bodyWeightAt(lastBest.date);
    const first = h.find(r => r.date >= W[0].date) || h[0];
    return { ex, group: h[0].sets[0].group, e1rm: lastBest.e1rm, bw, ratio: lastBest.e1rm / bw, r0: first.e1rm / bodyWeightAt(first.date), from: first.date };
  }).filter(Boolean);

  const line = (name, arr, k, unit, height) => lineChart([{ name, cls: 's1', points: arr.map(b => ({ date: b.date, y: b[k], note: k === 'weight' ? b.note : '' })) }], { width, unit, height });
  const extra = BODY_EXTRA.filter(k => series(k).length), nPhoto = B.filter(b => b.photos).length;

  main.innerHTML = `${head}${syncBadge()}<div class="cols"><div class="col">
    <section class="sec duo">${big('Вес', W, 'weight', 'кг')}${big('Талия', Wa, 'waist', 'см')}</section>
    <button class="btn primary big" data-badd>Добавить замер</button>
    <p class="note under">Последний замер ${ago === 0 ? 'сегодня' : `${fmtDate(last.date)}, ${nDays(ago)} назад`}.</p>
    ${W.length ? `<section class="sec"><h2>Как менялся вес</h2>${line('Вес', W, 'weight', 'кг')}${pace ? `<p class="note">${esc(pace)}</p>` : ''}</section>` : ''}
    ${Wa.length ? `<section class="sec"><h2>Как менялась талия</h2>${line('Талия', Wa, 'waist', 'см', 150)}</section>` : ''}
    ${extra.map(k => `<section class="sec"><h2>${BODY_LABELS[k][0]}</h2>${line(BODY_LABELS[k][0], series(k), k, 'см', 150)}</section>`).join('')}</div><div class="col">
    ${rel.length ? `<section class="sec"><h2>Сила на килограмм веса</h2><ul class="rel">${rel.map(r => `<li class="${planClass(exercisePlan(r.ex))}"><a href="#/progress/${encodeURIComponent(r.ex)}">${miniMap(r.ex, r.group)}<span class="pl-n">${esc(r.ex)}<small>1ПМ ${fmt(r.e1rm)} кг</small></span><span class="pl-s"><b class="fig">${fmt(r.ratio, 2)}<i>веса</i></b><small class="dl ${deltaCls(r.ratio - r.r0)}">${signed(r.ratio - r.r0, 2)}</small></span></a></li>`).join('')}</ul>
      <p class="note">Лучшая оценка 1ПМ за последние 4 тренировки, делённая на вес тела по ближайшему замеру. Мелким показано изменение с ${fmtDate(rel[0].from)}. Если вес растёт и это число растёт, сила прибавляет быстрее массы.</p></section>` : ''}
    <section class="sec"><div class="sec-h"><h2>Все замеры</h2><p>${B.length}${nPhoto ? nPhoto === B.length ? ', все с фото' : `, с фото ${nPhoto}` : ''}</p></div>
      <div class="blist">${[...B].reverse().map(b => `<button class="brow" data-bid="${esc(b.id)}">
        <span class="b-d">${fmtDate(b.date)}${b.date.slice(0, 4) === today.slice(0, 4) ? '' : `<small>${b.date.slice(0, 4)}</small>`}</span>
        <span class="b-v"><b class="fig">${b.weight != null ? `${fmt(b.weight, 2)}<i>кг</i>` : '—'}</b>${[b.waist != null && `талия ${fmt(b.waist)} см`, ...BODY_EXTRA.filter(k => b[k] != null).map(k => `${BODY_LABELS[k][0].toLowerCase()} ${fmt(b[k])} см`), b.photos && 'есть фото'].filter(Boolean).join(', ')}${b.note ? `<small>${esc(b.note)}</small>` : ''}</span>${IC.go}</button>`).join('')}</div></section></div></div>`;
  bindCharts(main);
  bindBody();
}

function bindBody() {
  bindCommon(main);
  main.querySelectorAll('[data-badd]').forEach(b => (b.onclick = () => bodyForm()));
  main.querySelectorAll('[data-bid]').forEach(b => (b.onclick = () => bodyForm(state.body.find(x => x.id === b.dataset.bid))));
  main.querySelector('[data-bimport]').onclick = bodyImport;
  const ex = main.querySelector('[data-bexport]');
  if (ex) ex.onclick = () => textSheet({ title: 'Экспорт замеров', file: `замеры_${todayISO()}.txt`, make: () => bodyToText(state.body), noNames: true });
}

function bodyForm(entry) {
  const last = state.body[state.body.length - 1] || {};
  const e = entry ? { ...entry } : { date: todayISO(), weight: last.weight ?? null, waist: last.waist ?? null, photos: false, note: '' };
  const stepper = (k, step, label, unit) => `<div class="bf"><span>${label}, ${unit}</span><div class="stp"><button type="button" data-st="${k}" data-d="-${step}" aria-label="${label}: меньше">−</button><input class="val" id="bf-${k}" inputmode="decimal" value="${e[k] != null ? fmt(e[k], 2) : ''}" placeholder="—" aria-label="${label}, ${unit}"><button type="button" data-st="${k}" data-d="${step}" aria-label="${label}: больше">+</button></div></div>`;
  sheet({
    title: entry ? 'Замер' : 'Новый замер',
    body: `<label class="field"><span>Дата</span><input type="date" id="bf-date" value="${e.date}"></label>
      <p class="small warn-t" data-dup hidden>За эту дату уже есть замер. Он будет заменён.</p>
      <div class="bf-grid">${stepper('weight', 0.1, 'Вес', 'кг')}${stepper('waist', 0.5, 'Талия', 'см')}</div>
      <details class="more" ${BODY_EXTRA.some(k => e[k] != null) ? 'open' : ''}><summary>Другие замеры</summary>
        <div class="bf-grid">${BODY_EXTRA.map(k => stepper(k, 0.5, BODY_LABELS[k][0], 'см')).join('')}</div></details>
      <label class="toggle"><input type="checkbox" id="bf-photos" ${e.photos ? 'checked' : ''}><span>Сделал фото прогресса</span></label>
      <label class="field"><span>Заметка</span><textarea id="bf-note" rows="2" placeholder="Например: утром натощак">${esc(e.note || '')}</textarea></label>
      <div class="row-btns">${entry ? '<button class="btn ghost danger-t" data-bdel>Удалить</button>' : ''}<button class="btn primary" data-bsave>Сохранить</button></div>`,
    onMount: (el, close) => {
      const q = sel => el.querySelector(sel);
      const dateIn = q('#bf-date');
      const dupCheck = () => { q('[data-dup]').hidden = !state.body.some(b => b.date === dateIn.value && b.id !== entry?.id); };
      dateIn.onchange = dupCheck; dupCheck();
      el.querySelectorAll('[data-st]').forEach(b => (b.onclick = () => {
        const inp = q('#bf-' + b.dataset.st);
        const base = num(inp.value) ?? (state.body.slice().reverse().find(x => x[b.dataset.st] != null)?.[b.dataset.st] ?? 0);
        inp.value = fmt(Math.max(0, Math.round((base + parseFloat(b.dataset.d)) * 100) / 100), 2);
      }));
      q('[data-bsave]').onclick = async () => {
        const date = dateIn.value || todayISO();
        const same = state.body.find(b => b.date === date && b.id !== entry?.id);
        const rec = { id: entry?.id || same?.id || 'b' + date.replace(/-/g, ''), date, photos: q('#bf-photos').checked, note: q('#bf-note').value.trim() };
        for (const k of ['weight', 'waist', ...BODY_EXTRA]) rec[k] = num(q('#bf-' + k).value);
        if (rec.weight == null && rec.waist == null && BODY_EXTRA.every(k => rec[k] == null)) return toast('Введите хотя бы вес или один замер', 'err');
        const list = [rec];
        q('[data-bsave]').disabled = true;
        try {
          if (same && entry) await deleteBody(entry.id);
          await saveBody(list); close(); toast('Замер сохранён', 'ok'); route();
        } catch (err) { toast(err.code === 'network' ? 'Нет связи, замер не сохранён. Попробуйте ещё раз' : err.message, 'err'); q('[data-bsave]').disabled = false; }
      };
      const del = q('[data-bdel]');
      if (del) del.onclick = async () => {
        close();
        if (!(await confirmSheet('Удалить замер?', `Замер от ${fmtDateLong(entry.date)}.`, 'Удалить', true))) return;
        try { await deleteBody(entry.id); toast('Удалено', 'ok'); route(); } catch (err) { toast(err.message, 'err'); }
      };
    }
  });
}

function bodyImport() {
  let parsed = null;
  sheet({
    title: 'Импорт замеров',
    body: `<p class="sheet-text">Между замерами оставляйте пустую строку. В каждом: дата, вес в кг, талия и другие замеры в см. Диапазон «77–77,1 кг» сохранится как среднее.</p>
      <textarea class="txt-out" id="bi-text" rows="8" placeholder="Нюдсы (11.07.26). 77,4 кг. Талия 86 см"></textarea>
      <div class="row-btns"><button class="btn primary" data-parse>Разобрать</button></div><div data-preview></div>`,
    onMount: (el, close) => {
      const pv = el.querySelector('[data-preview]');
      el.querySelector('[data-parse]').onclick = () => {
        parsed = parseBodyText(el.querySelector('#bi-text').value);
        parsed.entries.forEach(e => { e.existing = state.body.find(b => b.date === e.date); e.pick = !e.existing; });
        pv.innerHTML = `${parsed.errors.length ? `<div class="im-err"><b>Не разобрано</b>${parsed.errors.map(x => `<p>${esc(x)}</p>`).join('')}</div>` : ''}
          <div class="im-list">${parsed.entries.map((e, i) => `<label class="im-row"><input type="checkbox" data-i="${i}" ${e.pick ? 'checked' : ''}>
            <span><b>${fmtDateShort(e.date)}.${e.date.slice(0, 4)}, ${e.weight != null ? fmt(e.weight, 2) + ' кг' : 'без веса'}${e.waist != null ? `, талия ${fmt(e.waist)} см` : ''}</b>
            ${e.note ? `<small>${esc(e.note)}</small>` : ''}
            ${e.existing ? '<em class="st warn">Уже есть за эту дату. Отметьте, чтобы заменить</em>' : '<em class="st ok">Новый</em>'}</span></label>`).join('')}</div>
          ${parsed.entries.length ? '<div class="row-btns"><button class="btn primary big" data-save></button></div>' : ''}`;
        const btn = pv.querySelector('[data-save]');
        if (!btn) return;
        const label = () => { const n = parsed.entries.filter(e => e.pick).length; btn.textContent = n ? `Сохранить ${n} ${plural(n, 'замер', 'замера', 'замеров')}` : 'Ничего не выбрано'; btn.disabled = !n; };
        pv.querySelectorAll('[data-i]').forEach(c => (c.onchange = () => { parsed.entries[+c.dataset.i].pick = c.checked; label(); }));
        label();
        btn.onclick = async () => {
          const list = parsed.entries.filter(e => e.pick).map(({ existing, pick, ...e }) => ({ ...e, id: existing?.id || 'b' + e.date.replace(/-/g, '') }));
          btn.disabled = true;
          try { await saveBody(list); close(); toast(`Сохранено: ${list.length}`, 'ok'); route(); }
          catch (err) { toast(err.message, 'err'); btn.disabled = false; }
        };
      };
    }
  });
}

/* ================================ Прогресс ================================ */

/** Цвет упражнения — цвет тренировки, в плане которой оно стоит. */
function exercisePlan(ex) {
  const p = activePlans().find(p => p.items.some(i => i.exercise === ex)) || state.plans.find(p => p.items.some(i => i.exercise === ex));
  return p?.name || '';
}

function progress(exName) {
  const cat = exerciseCatalog().filter(c => state.sets.some(x => x.exercise === c.exercise));
  if (!cat.length) { main.innerHTML = `${pageHead('Прогресс')}<p class="empty">Сделайте первую тренировку, и здесь появятся графики.</p>`; return; }
  const has = n => n && cat.some(c => c.exercise === n), stored = storage('gt_last_ex'), lastEx = setsOf(state.sessions[state.sessions.length - 1]?.id)[0]?.exercise;
  const ex = has(exName) ? exName : has(stored) ? stored : has(lastEx) ? lastEx : cat[0].exercise;
  storage('gt_last_ex', ex);
  const cur = cat.find(c => c.exercise === ex), planName = exercisePlan(ex);
  const R = exerciseRecords(ex), H = R.history;
  const weighted = H.some(h => h.maxW);
  const width = chartWidth();
  const trend = exerciseTrends().find(t => t.ex === ex);

  const e1 = H.filter(h => h.e1rm);
  let bestRun = 0;
  const setsText = h => h.sets.map(x => (x.weight != null ? fmt(x.weight, 2) + '×' : '') + x.reps).join('  ');
  const e1pts = e1.map(h => { const mark = h.e1rm > bestRun + 0.05; if (mark) bestRun = h.e1rm; return { date: h.date, y: h.e1rm, mark, note: setsText(h) }; });
  const chart1 = weighted ? lineChart([
    { name: 'Оценка 1ПМ', cls: 's1', points: e1pts },
    { name: 'Рабочий вес', cls: 's2', points: H.filter(h => h.maxW).map(h => ({ date: h.date, y: h.maxW })) }
  ], { width, height: 240, markName: 'Новый рекорд' }) : lineChart([{ name: 'Повторов за тренировку', cls: 's1', points: H.map(h => ({ date: h.date, y: h.reps, note: setsText(h) })) }], { width, height: 220, unit: 'повт.' });
  const tonBars = vbars(H.slice(-14).map(h => ({ label: fmtDateShort(h.date), value: weighted ? h.tonnage : h.reps, title: fmtDate(h.date), hi: h === R.tonnage })), { width, height: 170, unit: weighted ? ' кг' : ' повт.' });

  // главное число: оценка 1ПМ последней тренировки; у упражнений со своим весом — повторы
  const lastH = weighted ? e1[e1.length - 1] : H[H.length - 1], firstH = weighted ? e1[0] : H[0];
  const val = h => (weighted ? h.e1rm : h.reps), diff = lastH ? val(lastH) - val(firstH) : 0;
  const pct = lastH && val(firstH) ? (val(lastH) / val(firstH) - 1) * 100 : 0;
  const unit = weighted ? 'кг' : 'повт.';
  const now = lastH ? `<section class="rm-now"><h2>${weighted ? 'Оценка 1ПМ сейчас' : 'Повторов за тренировку сейчас'}</h2>
      <b class="huge">${fmt(val(lastH))}<i>${unit}</i></b>
      ${e1.length > 1 || (!weighted && H.length > 1) ? `<p class="gain"><b class="dl ${deltaCls(diff)}">${signed(diff)} ${unit}</b> с ${fmtDate(firstH.date)}${Math.abs(pct) >= 1 ? `, это ${signed(pct, 0)}%` : ''}</p>` : ''}
      ${trend && Math.abs(trend.pctMonth) >= 0.05 ? `<p class="gain">Темп за три месяца: ${signed(trend.pctMonth)}% в месяц</p>` : ''}</section>`
    : `<section class="rm-now"><h2>Оценка 1ПМ</h2><p class="gain">Пока не посчитать: нужен рабочий подход до 12 повторов с весом.</p></section>`;

  main.innerHTML = `${pageHead('Прогресс')}
    <div class="${planClass(planName)}"><button class="ex-pick" data-pickex aria-haspopup="dialog">${miniMap(ex, cur.group) || '<span class="bm-mini"></span>'}<span><b>${esc(ex)}</b><small>${esc([cur.group, planName].filter(Boolean).join(', '))}</small></span><em>Сменить</em></button>
    <div class="cols"><div class="col">${now}
    <section class="sec"><h2>${weighted ? 'Сила' : 'Повторы'}</h2>${chart1}
      ${weighted ? '<p class="note">1ПМ здесь расчётный, на один повтор. Формула Эпли: вес × (1 + повторы ÷ 30). Берётся лучший подход до 12 повторов, разминка не учитывается.</p>' : ''}</section></div><div class="col">
    <dl class="nums">
      ${weighted ? figure('Рекорд 1ПМ', R.e1rm ? fmt(R.e1rm.e1rm) : '—', R.e1rm ? 'кг' : '', R.e1rm ? fmtDate(R.e1rm.date) : '') : figure('Больше всего', R.maxReps, 'повт.', 'в одном подходе')}
      ${weighted ? figure('Самый большой вес', R.maxW ? fmt(R.maxW.maxW, 2) : '—', R.maxW ? 'кг' : '', R.maxW ? fmtDate(R.maxW.date) : '') : ''}
      ${weighted ? figure('Лучший объём', R.tonnage ? mass(R.tonnage.tonnage) : '—', '', R.tonnage ? fmtDate(R.tonnage.date) : '') : ''}
      ${figure('Тренировок', H.length, '', H.length ? 'с ' + fmtDate(H[0].date) : '')}
    </dl>
    <section class="sec"><h2>${weighted ? 'Тоннаж за тренировку' : 'Повторы за тренировку'}</h2>${tonBars}</section></div></div>
    <section class="sec"><h2>Все подходы</h2><ul class="log">${[...H].reverse().map(h => `<li><a href="#/session/${encodeURIComponent(h.session.id)}">${fmtDate(h.date)}</a><div class="sx-sets">${h.sets.map(setChip).join('')}</div><b class="fig">${weighted ? (h.e1rm ? fmt(h.e1rm) : '—') : h.reps}</b></li>`).join('')}</ul>${setLegend(H.flatMap(h => h.sets))}<p class="note">${weighted ? 'Справа оценка 1ПМ в килограммах.' : 'Справа сумма повторов.'}</p></section></div>`;
  main.querySelector('[data-pickex]').onclick = () => pickExercise(cat, ex);
  bindCharts(main); bindCommon(main);
}

/** Шторка со списком упражнений по группам и поиском. */
function pickExercise(cat, current) {
  const count = new Map();
  for (const [name] of cat.map(c => [c.exercise])) count.set(name, new Set(state.sets.filter(x => x.exercise === name).map(x => x.session_id)).size);
  const list = q => {
    const f = q.toLowerCase().replace(/ё/g, 'е').trim(), found = cat.filter(c => `${c.exercise} ${c.group}`.toLowerCase().replace(/ё/g, 'е').includes(f));
    if (!found.length) return '<p class="empty">Такого упражнения в журнале нет.</p>';
    return [...new Set(found.map(c => c.group))].map(g => `<h3 class="pick-g">${esc(g || 'Без группы')}</h3>${found.filter(c => c.group === g).map(c =>
      `<button class="pick-x ${planClass(exercisePlan(c.exercise))}" data-x="${esc(c.exercise)}" ${c.exercise === current ? 'aria-current="true"' : ''}>${miniMap(c.exercise, c.group) || '<span class="bm-mini"></span>'}<span><b>${esc(c.exercise)}</b><small>${nTrain(count.get(c.exercise))}</small></span>${c.exercise === current ? IC.plan : ''}</button>`).join('')}`).join('');
  };
  sheet({
    title: 'Упражнение',
    body: `<label class="field search"><span class="vh">Поиск</span><input type="search" data-q placeholder="Найти упражнение" autocomplete="off"></label><div class="pick-list" data-list>${list('')}</div>`,
    onMount: (el, close) => {
      const box = el.querySelector('[data-list]');
      el.querySelector('[data-q]').oninput = e => { box.innerHTML = list(e.target.value); };
      box.onclick = e => { const b = e.target.closest('[data-x]'); if (b) { close(); nav('#/progress/' + encodeURIComponent(b.dataset.x)); } };
    }
  });
}

/* ================================ Статистика ================================ */

const PERIODS = [['7', '7 дней', 'за 7 дней'], ['30', '30 дней', 'за 30 дней'], ['all', 'Всё время', 'за всё время']];
let period = '30';

function stats() {
  if (!state.sessions.length) { main.innerHTML = `${pageHead('Статистика')}${syncBadge()}<p class="empty">Сделайте первую тренировку, и здесь появятся тоннаж, календарь и рекорды.</p>`; bindCommon(main); return; }
  const T = totals(), today = todayISO(), width = chartWidth(), last = state.sessions[state.sessions.length - 1];
  const ach = achievements();
  const tonOf = new Map(state.sessions.map(s => [s.id, exStats(setsOf(s.id)).tonnage]));

  const days = new Map();
  for (const s of state.sessions) days.set(s.date, { cls: planClass(s.plan), id: s.id, title: `${s.plan}, ${fmtMass(tonOf.get(s.id))}` });
  // сколько недель помещается; пустые недели до начала журнала не показываем
  const calWeeks = Math.min(Math.floor((width - 20) / 18), Math.max(18, Math.ceil(daysBetween(mondayOf(T.first), today) / 7) + 1));
  const weeks = [];
  for (let k = 11; k >= 0; k--) {
    const d = parseISO(mondayOf(today)); d.setDate(d.getDate() - k * 7);
    const iso = toISO(d), key = weekKey(iso), list = state.sessions.filter(s => weekKey(s.date) === key);
    weeks.push({ label: fmtDateShort(iso), title: 'Неделя с ' + fmtDate(iso), hi: k === 0, list, parts: list.map(s => ({ cls: planClass(s.plan), title: `${fmtDate(s.date)}, ${s.plan}` })) });
  }
  const tonWeeks = weeks.map(w => ({ label: w.label, title: w.title, hi: w.hi, value: Math.round(w.list.reduce((a, s) => a + tonOf.get(s.id), 0) / 100) / 10 }));
  const vol = Object.entries(groupVolume(9)).map(([g, v]) => ({ label: g, value: v })).sort((a, b) => b.value - a.value);
  const plansSeen = [...new Set(state.sessions.map(s => s.plan))].sort((a, b) => planClass(a).localeCompare(planClass(b)));
  const seenCls = new Map(); plansSeen.forEach(p => { const c = planClass(p); seenCls.set(c, [...(seenCls.get(c) || []), p]); });

  const dateOf = new Map(state.sessions.map(s => [s.id, s.date]));
  const allAch = [...ach].flatMap(([sid, list]) => list.map(a => ({ ...a, sid, date: dateOf.get(sid) })));
  const recCount = allAch.filter(a => a.kind === 'record').length;
  const recentRec = allAch.filter(a => a.kind === 'record').reverse().slice(0, 6);
  const trends = exerciseTrends().sort((a, b) => b.lastBest - a.lastBest);
  const groupOf = new Map(exerciseCatalog().map(c => [c.exercise, c.group]));

  main.innerHTML = `${pageHead('Статистика')}${syncBadge()}
    <section class="total"><h2>Поднято с ${fmtDate(T.first)}</h2><b class="huge">${mass(T.ton)}</b></section>
    <dl class="nums three">${figure('Тренировки', T.sessions)}${figure('Повторы', T.reps.toLocaleString('ru-RU'))}${figure('Рекорды', recCount)}</dl>
    <a class="link yr-link" href="#/year/${last.date.slice(0, 4)}">Итоги ${last.date.slice(0, 4)} года</a>
    <div class="cols"><div class="col">
      <section class="sec"><div class="seg" role="radiogroup" aria-label="Период для карты мышц">${PERIODS.map(([k, t]) => `<button role="radio" data-period="${k}" aria-checked="${k === period}">${t}</button>`).join('')}</div><div class="heat-all" data-heat></div></section>
      <section class="sec"><h2>Рабочие подходы по группам</h2>${hbars(vol)}<p class="note">За последние 9 тренировок, без разминки.</p></section>
    </div><div class="col">
      <section class="sec"><h2>Календарь</h2><div data-cal>${heatmap(days, calWeeks, { width })}</div>
        <p class="plan-legend">${[...seenCls].map(([c, names]) => `<span class="${c}"><i></i>${names.map(esc).join(', ')}</span>`).join('')}</p><p class="note" data-calnote aria-live="polite">Нажмите на день, чтобы увидеть тренировку.</p></section>
      <section class="sec"><h2>Тренировок в неделю</h2>${stackBars(weeks, { width })}</section>
      <section class="sec"><h2>Тоннаж по неделям, т</h2>${vbars(tonWeeks, { width, height: 160, unit: ' т' })}</section>
      <section class="sec"><h2>Выводы</h2>${insightList(insights())}</section>
    </div></div>
    <section class="sec"><h2>Медали</h2>${medals(allAch, T)}</section>
    <div class="cols"><div class="col"><section class="sec"><h2>Рекорды по упражнениям</h2>
      ${trends.length ? `<ul class="rel">${trends.map(t => `<li class="${planClass(exercisePlan(t.ex))}"><a href="#/progress/${encodeURIComponent(t.ex)}">${miniMap(t.ex, groupOf.get(t.ex)) || '<span class="bm-mini"></span>'}<span class="pl-n">${esc(t.ex)}</span><span class="pl-s"><b class="fig">${fmt(t.lastBest)}<i>кг</i></b>${Math.abs(t.pctMonth) >= 0.05 ? `<small class="dl ${deltaCls(t.pctMonth)}">${signed(t.pctMonth)}% в мес.</small>` : ''}</span></a></li>`).join('')}</ul><p class="note">Лучшая оценка 1ПМ и темп за последние три месяца.</p>` : '<p class="note">Нужно хотя бы три тренировки с одним упражнением.</p>'}</section></div>
    <div class="col"><section class="sec"><h2>Последние рекорды</h2>${recentRec.length ? achList(recentRec.map(a => ({ ...a, detail: `${a.detail}, ${fmtDate(a.date)}` }))) : '<p class="note">Пока нет.</p>'}</section></div></div>`;
  bindCommon(main);

  const heat = main.querySelector('[data-heat]');
  const drawHeat = () => {
    const from = period === 'all' ? 0 : +period, [, , t] = PERIODS.find(p => p[0] === period);
    const sets = from ? state.sets.filter(x => daysBetween(x.date, today) < from) : state.sets;
    heat.innerHTML = sets.some(x => !x.warmup) ? muscleCard(sets, { title: `Мышцы ${t}` }) : `<div class="panel"><h2>Мышцы ${t}</h2>${bodyMap([])}<p class="panel-note">За это время тренировок не было. Выберите период длиннее.</p></div>`;
    if (sets.length) bindMuscleCard(heat, sets);
    main.querySelectorAll('[data-period]').forEach(b => b.setAttribute('aria-checked', b.dataset.period === period));
  };
  bindRadios(main.querySelector('.seg'), b => { period = b.dataset.period; drawHeat(); });
  drawHeat();
  const cal = main.querySelector('[data-cal]'), cells = [...cal.querySelectorAll('[data-d]')];
  const toCell = c => { cells.forEach(x => x.setAttribute('tabindex', x === c ? 0 : -1)); };
  // с клавиатуры: вверх и вниз по дням, влево и вправо по неделям, Enter или пробел выбирает день
  cal.onkeydown = e => {
    const i = cells.indexOf(e.target);
    if (i < 0) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickDay(cells[i]); return; }
    const to = { ArrowUp: i - 1, ArrowDown: i + 1, ArrowLeft: i - 7, ArrowRight: i + 7, Home: 0, End: cells.length - 1 }[e.key];
    if (to == null) return;
    e.preventDefault();
    if (cells[to]) { toCell(cells[to]); cells[to].focus(); }
  };
  cal.onclick = e => pickDay(e.target.closest('[data-d]'));
  const pickDay = c => {
    const note = main.querySelector('[data-calnote]');
    if (!c) return;
    toCell(c);
    const v = days.get(c.dataset.d);
    main.querySelectorAll('[data-cal] .on').forEach(x => x.classList.remove('on')); c.classList.add('on');
    note.innerHTML = v ? `${fmtDateLong(c.dataset.d)}: <a href="#/session/${encodeURIComponent(v.id)}">${esc(v.title)}</a>` : `${fmtDateLong(c.dataset.d)}: без тренировки`;
  };
}

/** Группа кнопок-переключателей: нажатие и стрелки. */
function bindRadios(root, pick) {
  const btns = [...root.querySelectorAll('[role="radio"]')];
  const tab = () => btns.forEach(b => (b.tabIndex = b.getAttribute('aria-checked') === 'true' ? 0 : -1));
  btns.forEach((b, i) => {
    b.onclick = () => { pick(b); tab(); };
    b.onkeydown = e => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!d) return;
      e.preventDefault(); const t = btns[(i + d + btns.length) % btns.length]; t.focus(); t.click();
    };
  });
  tab();
}

/* ---------- Медали: блины с рисунком. Чем больше порог, тем тяжелее блин (белый 5 кг, зелёный 10 … красный 25) ---------- */

const GLYPH = {
  // гантель, гиря, растущая серия, календарь недели, круг возвращения
  count: '<path d="M37 24v12M41 21v18M59 21v18M63 24v12M41 30h18"/>',
  ton: '<path d="M43.5 28a6.5 6.5 0 1 1 13 0M41 40a9.5 9.5 0 1 1 18 0z"/>',
  streak: '<path d="M35 38V28M45 38V24M55 38V20M65 38V16"/>',
  week: '<path d="M36 23h28v16H36zM36 28.5h28M43 20v5M57 20v5M43 34l4 3 8-6"/>',
  back: '<path d="M60 30a10 10 0 1 1-3.5-7.6M57.5 17v6h-6"/>'
};
function medalSVG(kind, label, cls, { progress = null } = {}) {
  const mix = (p, c = '#000') => `color-mix(in oklab, var(--acc) ${p}%, ${c})`, locked = progress != null, txt = String(label);
  const fs = txt.length > 3 ? 27 : txt.length > 2 ? 33 : 39;
  const ink = locked ? 'var(--mute)' : 'var(--acc-ink)';
  return `<svg class="medal ${cls}" viewBox="0 0 100 100" aria-hidden="true" focusable="false">${locked
    ? `<circle cx="50" cy="50" r="45.5" fill="none" stroke-width="5" style="stroke:var(--line)"/><circle cx="50" cy="50" r="45.5" fill="none" stroke-width="5" pathLength="100" stroke-dasharray="${Math.max(1, Math.round(progress * 100))} 100" transform="rotate(-90 50 50)" style="stroke:var(--ink)"/>`
    : `<circle cx="50" cy="50" r="49" style="fill:${mix(62)}"/><circle cx="50" cy="50" r="44.5" style="fill:var(--acc)"/><circle cx="50" cy="50" r="38.5" fill="none" stroke-width="1.5" style="stroke:${mix(68)}"/>`}
    <g fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" style="stroke:${ink}">${GLYPH[kind]}</g>
    <text x="50" y="${55 + fs * 0.52}" text-anchor="middle" font-size="${fs}" style="fill:${ink};font-family:var(--display);font-weight:800">${esc(txt)}</text></svg>`;
}
const COUNT_STEPS = [1, 5, 10, 25, 50, 75, 100, 150, 200, 300, 500], TON_STEPS = [10, 25, 50, 100, 250, 500, 1000, 2000];
/** Цвет блина по порогу: доля шкалы → от белого к красному. */
const stepClass = (v, steps) => { const i = steps.findIndex(s => s >= v), k = i < 0 ? steps.length - 1 : i; return ['plan-5', 'plan-4', 'plan-3', 'plan-2', 'plan-1'][Math.min(4, Math.floor(k * 5 / 7))]; };

const nbDate = s => fmtDate(s).replace(' ', '\u00a0');
function medals(all, T) {
  const got = [], seen = new Map(), weeks = [];
  for (const a of all) {
    if (a.kind === 'milestone') { const ton = /тонн/.test(a.title), n = parseFloat(a.title); got.push({ kind: ton ? 'ton' : 'count', n, label: n, title: a.title, small: nbDate(a.date) }); }
    else if (a.kind === 'streak' && /Возвращение/.test(a.title)) seen.set('back', { ...a, times: (seen.get('back')?.times || 0) + 1 });
    else if (a.kind === 'streak') weeks.push({ n: parseFloat(a.title) || 1, date: a.date });
  }
  // серии недель: лучшая серия и сколько всего полных недель, а не медаль за каждую ступень
  const best = weeks.reduce((b, w) => (!b || w.n > b.n ? w : b), null);
  if (best && best.n > 1) got.push({ kind: 'streak', n: best.n, label: best.n, title: `${best.n} ${plural(best.n, 'неделя', 'недели', 'недель')} подряд`, small: `лучшая серия, ${nbDate(best.date)}` });
  if (weeks.length) got.push({ kind: 'week', n: weeks.length, label: weeks.length, title: plural(weeks.length, 'Полная неделя', 'Полные недели', 'Полных недель'), small: 'по 3 тренировки' });
  const back = seen.get('back');
  if (back) got.push({ kind: 'back', n: 0, label: (/\d+/.exec(back.detail) || [''])[0], title: 'Возвращение', small: `после перерыва, ${nbDate(back.date)}` });
  const order = { count: 0, ton: 1, streak: 2, week: 3, back: 4 };
  got.sort((a, b) => order[a.kind] - order[b.kind] || b.n - a.n);
  const next = [];
  const nc = COUNT_STEPS.find(s => s > T.sessions), nt = TON_STEPS.find(s => s * 1000 > T.ton);
  if (nc) next.push({ kind: 'count', label: nc, title: `До ${nc}-й тренировки`, detail: `осталось ${nc - T.sessions}`, p: T.sessions / nc });
  if (nt) next.push({ kind: 'ton', label: nt, title: `До ${nt} тонн`, detail: `осталось ${fmtMass(nt * 1000 - T.ton).replace(/\s/g, '\u00a0')}`, p: T.ton / nt / 1000 });
  const WEEK_STEPS = [1, 2, 4, 8, 12, 26, 52];
  const cls = m => (m.kind === 'back' ? 'plan-5' : stepClass(m.n, m.kind === 'count' ? COUNT_STEPS : m.kind === 'ton' ? TON_STEPS : WEEK_STEPS));
  const cell = (pic, title, small) => `<li>${pic}<b>${esc(title)}</b><small>${esc(small)}</small></li>`;
  return `<ul class="medals">${next.map(m => cell(medalSVG(m.kind, m.label, 'locked', { progress: m.p }), m.title, m.detail)).join('')}${got.map(m => cell(medalSVG(m.kind, m.label, cls(m)), m.title, m.small)).join('')}</ul>`;
}
/* =============================== Настройки =============================== */

const SKINS = [['plates', 'Блины', 'Цвета из зала'], ['classic', 'Классика', 'Прежний синий'], ['premium', 'Премиум', 'Графит и шампанское']];
const THEMES = [['auto', 'Системная'], ['light', 'Светлая'], ['dark', 'Тёмная']];
const skinNow = () => { const s = setting('skin', 'plates'); return SKINS.some(x => x[0] === s) ? s : 'plates'; };

function settings() {
  const cfg = getConfig();
  const theme = setting('theme', 'auto'), skin = skinNow();
  const rest = setting('rest_timer', '1') === '1';
  main.innerHTML = `${subHead('Настройки', 'data-go="#/"')}
    ${syncBadge()}<div class="cols"><div class="col">
    <section class="sec"><h2>Оформление</h2>
      <div class="skins" role="radiogroup" aria-label="Палитра">
        ${SKINS.map(([k, t, d]) => `<button class="skin-opt" role="radio" aria-checked="${skin === k}" data-skin="${k}">
          <span class="skin-pv" aria-hidden="true"><span class="plan-1"></span><i class="plan-2"></i><i class="plan-3"></i><i class="plan-4"></i><u></u></span><b>${t}</b><small>${d}</small></button>`).join('')}
      </div>
      <h3 class="sub-h">Тема</h3>
      <div class="seg" role="radiogroup" aria-label="Тема">${THEMES.map(([k, t]) => `<button role="radio" data-settheme="${k}" aria-checked="${theme === k}">${t}</button>`).join('')}</div>
    </section>
    <section class="sec"><h2>Тренировка</h2>
      <label class="toggle sw-row"><span>Таймер отдыха после подхода</span><span class="sw"><input type="checkbox" role="switch" data-rest ${rest ? 'checked' : ''}><span></span></span></label>
    </section>
    <section class="sec"><h2>Администратор</h2>
      ${isAdmin() ? `<p>Вы вошли как администратор до закрытия вкладки. Можно менять планы и удалять тренировки из истории.</p>
        <div class="row-btns"><button class="btn primary" data-go="#/admin">Планы тренировок</button><button class="btn ghost" data-logout>Выйти</button></div>`
      : `<p class="muted">Нужен, чтобы менять планы и удалять тренировки.</p><div class="row-btns"><button class="btn ghost" data-login>Войти как администратор</button></div>`}
    </section></div><div class="col">
    <section class="sec"><h2>Данные</h2>
      <p>${cfg.demo ? 'Демо-режим: данные хранятся только в этом браузере.' : 'Google Таблица подключена.'}</p>
      <p class="muted">${state.syncedAt ? 'Обновлено ' + new Date(state.syncedAt).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : 'Ещё не загружались'}</p>
      <div class="menu lines"><button class="menu-i" data-refresh>Обновить данные</button><button class="menu-i" data-export>Скачать историю в CSV</button><button class="menu-i" data-go="#/setup">Сменить подключение</button></div>
    </section>
    ${cfg.demo ? `<section class="sec"><h2>Демо</h2><p class="muted">PIN администратора в демо: ${DEMO_PIN}</p><div class="row-btns"><button class="btn ghost danger-t" data-resetdemo>Сбросить демо-данные</button></div></section>` : ''}</div></div>
    <footer class="credit">${LOGO(40)}<p>${creditHTML()}</p></footer>`;
  bindCommon(main);
  const q = s => main.querySelector(s);
  q('[data-refresh]').onclick = async e => { const b = e.currentTarget; b.disabled = true; try { await refresh(); const bad = state.offline ? 'Нет связи с сервером' : state.error; toast(bad || 'Данные обновлены', bad ? 'warn' : 'ok'); route(); } catch (e) { toast(e.message, 'err'); b.disabled = false; } };
  q('[data-rest]').onchange = e => setPref('rest_timer', e.target.checked ? '1' : '0');
  const mark = (root, b) => root.querySelectorAll('[role="radio"]').forEach(x => x.setAttribute('aria-checked', x === b));
  bindRadios(q('.seg'), b => { setPref('theme', b.dataset.settheme); mark(q('.seg'), b); applyTheme(); });
  bindRadios(q('.skins'), b => { setPref('skin', b.dataset.skin); mark(q('.skins'), b); applyTheme(); });
  q('[data-export]').onclick = exportCSV;
  const login = q('[data-login]');
  if (login) login.onclick = async () => {
    const pin = await promptSheet('Вход администратора', { label: 'PIN', type: 'password', inputmode: 'numeric', okLabel: 'Войти' });
    if (!pin) return;
    try { await call('checkAdmin', null, { pin }); setAdminPin(pin); toast('Режим администратора', 'ok'); settings(); }
    catch (e) { toast(e.message, 'err'); }
  };
  const lo = q('[data-logout]');
  if (lo) lo.onclick = () => { setAdminPin(''); settings(); };
  const rd = q('[data-resetdemo]');
  if (rd) rd.onclick = async () => {
    if (!(await confirmSheet('Сбросить демо?', 'Демо-данные вернутся к исходной истории.', 'Сбросить', true))) return;
    resetDemo(); storage('gt_cache', null); storage('gt_queue', null); storage('gt_active', null); location.reload();
  };
}

/** Подпись к схеме мышц: лицензия CC BY-SA требует указать автора и дать ссылку на условия. */
const creditHTML = () => esc(CREDIT)
  .replace('humanome.co', '<a href="https://humanome.co" target="_blank" rel="noopener">humanome.co</a>')
  .replace('CC BY-SA 4.0', '<a href="https://creativecommons.org/licenses/by-sa/4.0/deed.ru" target="_blank" rel="noopener license">CC BY-SA 4.0</a>');

function exportCSV() {
  const cols = ['Дата', 'Тренировка', '№', 'Упражнение', 'Группа', 'Подход', 'Вес', 'Повторы', 'План', 'Разминка', 'Заметка к подходу', 'Заметка к упражнению', 'Оценка 1ПМ'];
  const q = v => { const s = String(v ?? ''); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = state.sets.map(x => [x.date, x.plan, x.ex_order, x.exercise, x.group, x.set_no, x.weight ?? '', x.reps, x.target_reps ?? '', x.warmup ? 1 : '', x.set_note, x.ex_note,
    (() => { const e = x.weight && x.reps <= 12 ? (x.reps === 1 ? x.weight : x.weight * (1 + x.reps / 30)) : ''; return e ? Math.round(e * 10) / 10 : ''; })()]);
  const csv = '﻿' + [cols, ...rows].map(r => r.map(q).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `тренировки_${todayISO()}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ============================== Админ: планы ============================== */

let draft = null;
const cloneDraft = () => (draft = JSON.parse(JSON.stringify(state.plans)));

function requireAdmin() {
  if (isAdmin()) return true;
  toast('Сначала войдите как администратор', 'warn'); nav('#/settings'); return false;
}

/** Блин в редакторе: цвет по месту в черновике, он может отличаться от сохранённого порядка. */
const plateAt = (name, i, size) => `<span class="pm plan-${i < 4 ? i + 1 : 5}">${plateSVG({ label: /№\s*\d/.test(name) ? planLabel(name) : String(i + 1), size })}</span>`;

function adminPlans() {
  if (!requireAdmin()) return;
  if (!draft) cloneDraft();
  const dirty = JSON.stringify(draft) !== JSON.stringify(state.plans);
  main.innerHTML = `${subHead('Планы', 'data-back')}
    <p class="sub">Включённые тренировки идут по кругу в этом порядке. Цвет блина зависит от места в списке. Следующая по очереди: <b>${esc(nextPlan()?.name || '—')}</b>.</p>
    <div class="plans">${draft.map((p, i) => `<div class="pl${p.active ? '' : ' off'}" data-i="${i}">
      <div class="pl-ord"><button class="icon-btn sm" data-a="up" ${i === 0 ? 'disabled' : ''} aria-label="Выше">${IC.up}</button><button class="icon-btn sm" data-a="down" ${i === draft.length - 1 ? 'disabled' : ''} aria-label="Ниже">${IC.down}</button></div>
      ${plateAt(p.name, i, 42)}<a class="pl-main" href="#/admin/plan/${encodeURIComponent(p.id)}"><b>${esc(p.name)}</b><small>${nEx(p.items.length)}${p.active ? '' : ', не в ротации'}</small></a>
      <label class="sw" title="В ротации"><input type="checkbox" data-a="active" ${p.active ? 'checked' : ''} aria-label="В ротации"><span></span></label>
    </div>`).join('')}</div>
    <div class="row-btns pad"><button class="btn ghost" data-add>Новый план</button></div>
    <div class="savebar${dirty ? ' show' : ''}"><span>Есть изменения</span><button class="btn ghost" data-undo>Отменить</button><button class="btn primary" data-save>Сохранить</button></div>`;
  bindCommon(main);
  main.querySelector('[data-back]').onclick = () => nav('#/settings');
  main.querySelectorAll('.pl').forEach(el => {
    const i = +el.dataset.i;
    el.querySelectorAll('[data-a]').forEach(b => {
      const a = b.dataset.a;
      if (a === 'active') b.onchange = () => { draft[i].active = b.checked; adminPlans(); };
      else b.onclick = () => { const t = a === 'up' ? i - 1 : i + 1; [draft[i], draft[t]] = [draft[t], draft[i]]; adminPlans(); };
    });
  });
  main.querySelector('[data-add]').onclick = async () => {
    const name = await promptSheet('Новый план', { label: 'Название', value: `Тренировка №${draft.length + 1}` });
    if (!name) return;
    const id = 'p' + Date.now().toString(36);
    draft.push({ id, order: draft.length + 1, name: name.trim(), active: true, items: [] });
    nav('#/admin/plan/' + id);
  };
  bindSave();
}

function bindSave() {
  const s = main.querySelector('[data-save]'), u = main.querySelector('[data-undo]');
  if (s) s.onclick = async () => {
    s.disabled = true; s.textContent = 'Сохраняю…';
    try { await savePlans(draft); cloneDraft(); toast('Планы сохранены', 'ok'); route(); }
    catch (e) { toast(e.message, 'err'); s.disabled = false; s.textContent = 'Сохранить'; }
  };
  if (u) u.onclick = () => { cloneDraft(); route(); };
}

const GROUPS = ['Грудь', 'Спина', 'Ноги', 'Плечи', 'Бицепс', 'Трицепс', 'Пресс', 'Ягодицы', 'Кардио'];

function adminPlan(id) {
  if (!requireAdmin()) return;
  if (!draft) cloneDraft();
  const p = draft.find(x => x.id === id);
  if (!p) return nav('#/admin');
  const dirty = JSON.stringify(draft) !== JSON.stringify(state.plans);
  const names = exerciseCatalog().map(c => c.exercise);
  const groups = [...new Set([...GROUPS, ...exerciseCatalog().map(c => c.group)])];
  main.innerHTML = `${subHead(p.name, 'data-go="#/admin"', 'К списку планов', `<button class="icon-btn" data-menu aria-label="Действия с планом">${IC.more}</button>`)}
    <datalist id="exnames">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    <div class="items plan-${Math.min(5, draft.indexOf(p) + 1)}">${p.items.map((it, j) => `<div class="it" data-j="${j}">
      <div class="it-h"><span>Упражнение ${j + 1}</span>
        <button class="icon-btn sm" data-a="up" ${j === 0 ? 'disabled' : ''} aria-label="Выше">${IC.up}</button>
        <button class="icon-btn sm" data-a="down" ${j === p.items.length - 1 ? 'disabled' : ''} aria-label="Ниже">${IC.down}</button>
        <button class="icon-btn sm danger-t" data-a="del" aria-label="Удалить">${IC.close}</button></div>
      <div class="it-t">${miniMap(it.exercise, it.group) || '<span class="bm-mini"></span>'}<input class="it-name" data-f="exercise" list="exnames" value="${esc(it.exercise)}" placeholder="Упражнение" aria-label="Название упражнения"></div>
      <div class="it-g">
        <label><span>Группа</span><select data-f="group">${groups.map(g => `<option ${g === it.group ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select></label>
        <label><span>Подходы</span><input data-f="sets" inputmode="numeric" value="${it.sets}"></label>
        <label><span>Повторы</span><input data-f="reps" inputmode="numeric" value="${it.reps}"></label>
        <label><span>Шаг, кг</span><input data-f="step" inputmode="decimal" value="${fmt(it.step, 2)}"></label>
        <label><span>Отдых, с</span><input data-f="rest_sec" inputmode="numeric" value="${it.rest_sec}"></label>
        <label><span>Тип</span><select data-f="kind"><option value="weight" ${it.kind !== 'bodyweight' ? 'selected' : ''}>С весом</option><option value="bodyweight" ${it.kind === 'bodyweight' ? 'selected' : ''}>Свой вес</option></select></label>
      </div>
      <input class="it-note" data-f="note" value="${esc(it.note || '')}" placeholder="Подсказка в тренировке (необязательно)" aria-label="Подсказка">
    </div>`).join('')}</div>
    <div class="row-btns pad"><button class="btn ghost" data-add>Добавить упражнение</button></div>
    <div class="savebar${dirty ? ' show' : ''}"><span>Есть изменения</span><button class="btn ghost" data-undo>Отменить</button><button class="btn primary" data-save>Сохранить</button></div>`;
  bindCommon(main);
  const mark = () => main.querySelector('.savebar').classList.toggle('show', JSON.stringify(draft) !== JSON.stringify(state.plans));
  main.querySelectorAll('.it').forEach(el => {
    const j = +el.dataset.j, it = p.items[j];
    el.querySelectorAll('[data-f]').forEach(inp => (inp.oninput = inp.onchange = () => {
      const f = inp.dataset.f, v = inp.value;
      it[f] = ['sets', 'reps', 'rest_sec'].includes(f) ? Math.max(0, parseInt(v) || 0) : f === 'step' ? (parseFloat(v.replace(',', '.')) || 0) : v;
      if (f === 'exercise') { const c = exerciseCatalog().find(x => x.exercise === v); if (c) { it.group = c.group; el.querySelector('[data-f="group"]').value = c.group; } }
      mark();
    }));
    el.querySelectorAll('[data-a]').forEach(b => (b.onclick = () => {
      const a = b.dataset.a;
      if (a === 'del') p.items.splice(j, 1);
      else { const t = a === 'up' ? j - 1 : j + 1; [p.items[j], p.items[t]] = [p.items[t], p.items[j]]; }
      adminPlan(id);
    }));
  });
  main.querySelector('[data-add]').onclick = () => {
    p.items.push({ plan_id: p.id, exercise: '', group: 'Грудь', sets: 3, reps: 10, step: 2.5, rest_sec: 90, kind: 'weight', note: '' });
    adminPlan(id);
    const inputs = main.querySelectorAll('.it-name'); inputs[inputs.length - 1].focus();
  };
  main.querySelector('[data-menu]').onclick = () => sheet({
    title: p.name,
    body: `<div class="menu"><button class="menu-i" data-k="ren">Переименовать</button><button class="menu-i" data-k="dup">Сделать копию</button><button class="menu-i danger-t" data-k="del">Удалить план</button></div>
      <p class="small muted">История тренировок при удалении плана сохраняется.</p>`,
    onMount: (el, close) => el.querySelectorAll('[data-k]').forEach(b => (b.onclick = async () => {
      close();
      const k = b.dataset.k;
      if (k === 'ren') { const n = await promptSheet('Название плана', { value: p.name }); if (n) { p.name = n.trim(); adminPlan(id); } }
      if (k === 'dup') { const c = JSON.parse(JSON.stringify(p)); c.id = 'p' + Date.now().toString(36); c.name += ' (копия)'; c.active = false; draft.push(c); nav('#/admin/plan/' + c.id); }
      if (k === 'del' && await confirmSheet('Удалить план?', `«${p.name}» пропадёт из ротации. Нажмите «Сохранить», чтобы применить.`, 'Удалить', true)) { draft = draft.filter(x => x !== p); nav('#/admin'); }
    }))
  });
  bindSave();
  const s = main.querySelector('[data-save]');
  const orig = s.onclick;
  s.onclick = () => {
    const bad = draft.some(pl => pl.items.some(i => !String(i.exercise).trim()));
    if (bad) return toast('У каждого упражнения должно быть название', 'err');
    draft.forEach(pl => pl.items.forEach(i => (i.exercise = String(i.exercise).trim())));
    orig();
  };
}

/* =============================== Подключение =============================== */

function setup() {
  const cfg = getConfig();
  document.body.dataset.view = 'setup';
  main.innerHTML = `<section class="setup">
    ${LOGO(88)}
    <h1>Журнал зала</h1>
    <p>Тренировки хранятся в вашей Google Таблице. Вставьте адрес веб-приложения Apps Script и токен из журнала выполнения функции <code>setup</code>.</p>
    <label class="field"><span>Адрес веб-приложения</span><input data-url value="${esc(cfg.url || '')}" placeholder="https://script.google.com/macros/s/…/exec" autocomplete="off" inputmode="url"></label>
    <label class="field"><span>Токен</span><input data-token value="${esc(cfg.token || '')}" autocomplete="off"></label>
    <button class="btn primary big" data-connect>Подключить</button>
    <p class="or">или</p>
    <button class="btn ghost" data-demo>Посмотреть демо</button>
    <p class="small muted">Демо работает без сервера: данные сохраняются только в этом браузере.</p>
    ${isConfigured() ? '<button class="link" data-go="#/settings">Вернуться, ничего не меняя</button>' : ''}
  </section>`;
  bindCommon(main);
  main.querySelector('[data-connect]').onclick = async e => {
    const url = main.querySelector('[data-url]').value.trim(), token = main.querySelector('[data-token]').value.trim();
    if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) return toast('Адрес должен начинаться с https://script.google.com/', 'err');
    if (!token) return toast('Вставьте токен', 'err');
    const prev = getConfig();
    setConfig({ url, token });
    e.target.disabled = true; e.target.textContent = 'Проверяю…';
    try {
      await call('ping');
      storage('gt_cache', null);
      await refresh();
      toast('Подключено', 'ok'); nav('#/');
    } catch (err) {
      setConfig(prev);
      toast(err.code === 'auth' ? 'Токен не подошёл' : err.message, 'err');
      e.target.disabled = false; e.target.textContent = 'Подключить';
    }
  };
  main.querySelector('[data-demo]').onclick = async () => {
    // очередь ушла бы в демо-базу и пропала для таблицы
    if (!getConfig().demo && pendingCount()) return toast('Сначала отправьте тренировки в таблицу, иначе они пропадут', 'warn');
    setConfig({ demo: true }); storage('gt_cache', null);
    await refresh(); nav('#/');
  };
}

/* ================================ Общее ================================ */

function bindCommon(root) {
  root.querySelectorAll('[data-go]').forEach(b => (b.onclick = () => nav(b.dataset.go)));
  bindSync(root);
}

function applyTheme() {
  const root = document.documentElement;
  const t = setting('theme', 'auto');
  if (t === 'light' || t === 'dark') root.dataset.theme = t; else root.removeAttribute('data-theme');
  root.dataset.skin = skinNow();
  paintThemeColor();
}
/** Строка состояния телефона продолжает верх экрана: цветной блок тренировки или фон. */
function paintThemeColor() {
  const top = main.firstElementChild?.classList.contains('hero') && !wide() ? main.firstElementChild : document.body;
  const c = getComputedStyle(top).backgroundColor;
  if (c) document.querySelectorAll('meta[name="theme-color"]').forEach(m => (m.content = c));
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', paintThemeColor);

/** Разовая миграция: после обновления показать новое оформление, дальше выбор за владельцем. */
function migratePrefs() {
  if ((storage('gt_prefs') || {}).design === 2) return;
  setPref('skin', 'plates'); setPref('design', 2);
}

async function init() {
  migratePrefs();
  applyTheme();
  if (!isConfigured()) return route();
  const cached = loadCache();
  if (cached) route();
  else { main.className = 'view-loading'; main.innerHTML = `<div class="loading" role="status">${LOGO(88)}<p>Загружаю журнал…</p></div>`; }
  try { await refresh(); } catch (e) {
    if (!cached) {
      main.className = 'view-setup';
      main.innerHTML = `<section class="setup">${LOGO(88)}<h1>Журнал не загрузился</h1><p>${esc(e.message)}. Проверьте интернет и попробуйте ещё раз.</p>
        <div class="row-btns"><button class="btn primary" data-retry>Повторить</button><button class="btn ghost" data-go="#/setup">Проверить подключение</button></div></section>`;
      main.querySelector('[data-retry]').onclick = init; bindCommon(main);
      return;
    }
  }
  if (!cached) route();
  else if (!/^#\/(workout|admin|year|setup)/.test(location.hash) && !document.querySelector('.sheet-wrap')) { const y = scrollY; route(); window.scrollTo(0, y); }
}

window.addEventListener('online', () => flushQueue().then(ok => ok && toast('Синхронизировано', 'ok')));
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
init();
