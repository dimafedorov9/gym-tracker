// Экран текущей тренировки.
import { state, lastSetsFor, saveSession, exerciseCatalog, setting, setPref, activePlans } from './store.js';
import { esc, fmt, num, storage, todayISO, fmtDate, uid, toast, vibrate, fmtDateLong, plural } from './util.js';
import { sheet, confirmSheet, promptSheet } from './ui.js';
import { e1rm, exStats } from './calc.js';
import { miniMap } from './muscles.js';
import { planClass, plateSVG, platesFor, platesText, barbellSVG } from './plates.js';

const KEY = 'gt_active';
export const getActive = () => storage(KEY);
const persist = w => storage(KEY, w);
export const clearActive = () => storage(KEY, null);

/* --------------------------- Создание тренировки --------------------------- */

function buildExercise(item) {
  const last = lastSetsFor(item.exercise);
  const prevSets = last ? last.sets : [];
  const n = item.sets || 3;
  const sets = [];
  for (let j = 0; j < n; j++) {
    const p = prevSets[j] || prevSets[prevSets.length - 1];
    sets.push({
      weight: item.kind === 'bodyweight' && !(p && p.weight) ? null : (p ? p.weight ?? 0 : 0),
      reps: item.reps, target_reps: item.reps, done: false,
      warmup: !!(prevSets[j] && prevSets[j].warmup), note: ''
    });
  }
  return {
    key: uid('e'), exercise: item.exercise, group: item.group || '', kind: item.kind || 'weight',
    step: num(item.step) ?? 2.5, rest_sec: item.rest_sec || +setting('default_rest_sec', 90),
    target_sets: n, target_reps: item.reps, note: '', planNote: item.note || '', skipped: false, sets
  };
}

export function createWorkout(plan, date = todayISO()) {
  const w = {
    id: uid('s'), date, plan: plan.name, plan_id: plan.id, started: new Date().toISOString(),
    editing: false, open: 0, exercises: plan.items.map(buildExercise)
  };
  persist(w); return w;
}

/** Открыть сохранённую тренировку для правки. */
export function editSession(id) {
  const s = state.sessions.find(x => x.id === id);
  const sets = state.bySession.get(id) || [];
  const plan = state.plans.find(p => p.name === s.plan);
  const byEx = new Map();
  for (const x of sets) { if (!byEx.has(x.exercise)) byEx.set(x.exercise, []); byEx.get(x.exercise).push(x); }
  const exercises = [...byEx].map(([ex, arr]) => {
    const item = plan?.items.find(i => i.exercise === ex) || {};
    return {
      key: uid('e'), exercise: ex, group: arr[0].group, kind: arr.every(x => x.weight == null) ? 'bodyweight' : 'weight',
      step: item.step ?? 2.5, rest_sec: item.rest_sec || 90, target_sets: item.sets || arr.length,
      target_reps: item.reps || arr[0].target_reps || arr[0].reps, note: arr.find(x => x.ex_note)?.ex_note || '', skipped: false,
      sets: arr.map(x => ({ weight: x.weight, reps: x.reps, target_reps: x.target_reps, done: true, warmup: x.warmup, note: x.set_note }))
    };
  });
  const w = {
    id: s.id, date: s.date, plan: s.plan, plan_id: plan?.id || '', started: s.started || '', finished: s.finished || '',
    duration_min: s.duration_min, rating: s.rating, comment: s.comment, source: s.source, editing: true, open: -1, exercises
  };
  persist(w); return w;
}

/* --------------------------------- Рендер ---------------------------------
   Открытое упражнение — «стол»: крупно один текущий подход, под ним строки всех подходов.
   Текущий подход хранится в необязательном поле e.cur; если его нет, это первый неотмеченный. */

let W = null, host = null, root = null, tick = null;

export function renderWorkout(el, nav) {
  W = getActive(); host = el;
  if (!W) { nav('#/'); return; }
  el.innerHTML = `<div class="tr ${planClass(W.plan)}">
    <header class="tr-top">
      <div class="tr-bar">
        <button class="tr-ic" data-act="back" aria-label="На главную"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
        <div class="tr-title">
          <h1>${esc(W.plan)}</h1>
          <label class="tr-date"><span data-date></span><input type="date" value="${esc(W.date)}" data-act="date" aria-label="Дата тренировки"></label>
        </div>
        <div class="tr-clock"><b data-timer></b><span data-count></span></div>
        <button class="tr-ic" data-act="wkmenu" aria-label="Меню тренировки"><svg class="tr-dots" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg></button>
      </div>
      <div class="tr-prog" data-prog role="img"></div>
    </header>
    <div class="tr-list" data-list></div>
    <div class="tr-foot">
      <button class="btn ghost big" data-act="addex">Добавить упражнение</button>
      <button class="btn big tr-finish" data-act="finish">${W.editing ? 'Сохранить изменения' : 'Завершить тренировку'}</button>
    </div>
    <p class="tr-vh" role="status" data-say></p>
    <div class="tr-rest" data-rest role="group" aria-label="Отдых" hidden>
      <div class="tr-ring"><span data-ring></span><b data-left role="timer"></b></div>
      <span class="tr-rest-l" data-rest-l></span>
      <button data-act="rest-15" aria-label="Меньше на 15 секунд">−15</button><button data-act="rest+15" aria-label="Больше на 15 секунд">+15</button>
      <button data-act="rest-x" aria-label="Скрыть таймер"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </div>
  </div>`;
  root = el.firstElementChild;
  restoreRest();
  renderAll(); renderDate();
  root.onclick = onClick;
  root.onchange = onChange;
  root.oninput = onInput;
  root.addEventListener('focusin', ev => { if (ev.target.matches('input.tr-val')) ev.target.select(); });
  root.onkeydown = ev => { if (ev.key === 'Enter' && ev.target.matches('input.tr-val')) ev.target.blur(); };
  clearInterval(tick);
  tick = setInterval(updateTimers, 1000);
  updateTimers();
  if (!W.editing) keepAwake(true);
  // строка состояния телефона продолжает цветную шапку; на других экранах цвет возвращает app.js
  requestAnimationFrame(() => {
    const top = root.isConnected && root.querySelector('.tr-top');
    if (top) document.querySelectorAll('meta[name="theme-color"]').forEach(m => (m.content = getComputedStyle(top).backgroundColor));
  });
  if (W.open > 0) scrollToEx(W.open, 'auto'); else window.scrollTo(0, 0);
}

/** Вызывается при любом переходе: останавливает секундомер и отпускает экран. */
export function stopWorkoutTimers() { clearInterval(tick); keepAwake(false); }

/* Экран не гаснет, пока идёт тренировка. Система снимает блокировку при сворачивании — возвращаем её при возврате. */
let awake = false, lock = null;
async function keepAwake(on) {
  awake = on;
  try {
    if (!on) { const l = lock; lock = null; await l?.release(); return; }
    if (lock && !lock.released || !navigator.wakeLock || document.visibilityState !== 'visible') return;
    const l = await navigator.wakeLock.request('screen');
    if (!awake || (lock && !lock.released)) await l.release(); else lock = l;
  } catch (e) {}
}
document.addEventListener('visibilitychange', () => {
  if (!awake || document.visibilityState !== 'visible') return;
  if (root?.isConnected) { keepAwake(true); updateTimers(); } else awake = false;
});

const isDone = e => e.sets.length > 0 && e.sets.every(s => s.done);
const pending = e => !e.skipped && !e.sets.every(s => s.done);
const setText = s => (s.weight != null ? fmt(s.weight, 2) + '\u00a0×\u00a0' : '') + s.reps;
const CHECK = '<svg class="tr-ok" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9"/></svg>';

/** Номер текущего подхода упражнения. */
function curSet(e) {
  if (!e.sets.length) return -1;
  if (Number.isInteger(e.cur) && e.sets[e.cur]) return e.cur;
  const j = e.sets.findIndex(s => !s.done);
  return j >= 0 ? j : 0;
}

/** Прошлая тренировка с этим упражнением. При правке старой записи — та, что была до неё. */
function prevOf(e) {
  if (!W.editing) return lastSetsFor(e.exercise, W.id);
  const at = state.sessions.findIndex(s => s.id === W.id);
  for (let k = at - 1; k >= 0; k--) {
    const s = state.sessions[k], sets = (state.bySession.get(s.id) || []).filter(x => x.exercise === e.exercise);
    if (sets.length) return { session: s, sets };
  }
  return null;
}

/** На сколько подход сильнее такого же подхода в прошлый раз: «+2,5 кг», «+1 повтор», «+1,3 кг к 1ПМ» или ''. */
function ahead(s, p) {
  if (!p || s.warmup || p.warmup || !s.reps) return '';
  const w = s.weight ?? 0, pw = p.weight ?? 0, dw = w - pw, dr = s.reps - p.reps;
  if (dw > 0 && dr >= 0) return `+${fmt(dw, 2)} кг`;
  if (dw === 0) return dr > 0 ? `+${dr} ${plural(dr, 'повтор', 'повтора', 'повторов')}` : '';
  const a = e1rm(w, s.reps), b = e1rm(pw, p.reps);
  return a && b && a - b >= 0.05 ? `+${fmt(a - b)} кг к 1ПМ` : '';
}

/* ---------- Гриф и блины ---------- */

const clean = s => String(s).toLowerCase().replace(/ё/g, 'е');
const isEZ = name => /(^|[^a-zа-я])(ez|e-z|изогнут)/.test(clean(name));
const isBarbell = name => { const n = clean(name); return !isEZ(n) && !/гантел|тренаж|хаммер|смит/.test(n) && (/штанг/.test(n) || /^жим леж/.test(n)); };
/** Вес грифа для упражнения; null — блины не показываем. Своё значение хранится только на этом телефоне. */
function barOf(e) {
  if (e.kind === 'bodyweight') return null;
  const own = num((setting('bars', {}) || {})[e.exercise]);
  if (own != null) return own > 0 ? own : null;
  return isBarbell(e.exercise) ? 20 : null;
}
function barHTML(e, s) {
  const bar = barOf(e);
  if (bar == null) return '';
  const pl = platesFor(s.weight, bar);
  if (!pl) return '';
  return `${barbellSVG(pl, { height: 56, labels: false })}<p>${pl.length ? `<span>на сторону</span> <b>${platesText(pl)}</b>` : `<span>пустой гриф</span> <b>${fmt(bar, 2)} кг</b>`}</p>`;
}

/* ---------- Список упражнений ---------- */

function renderAll() {
  root.querySelector('[data-list]').innerHTML = W.exercises.map(exHTML).join('');
  if (W.open >= 0) fillStage(W.open);
  updateProgress();
}

function exHTML(e, i) {
  const done = e.sets.filter(s => s.done).length, complete = isDone(e), open = W.open === i;
  const cls = `tr-ex${open ? ' open' : ''}${complete ? ' complete' : ''}${e.skipped ? ' skipped' : ''}`;
  const sub = e.skipped ? 'Пропущено' : complete && !open ? e.sets.map(setText).join(', ') : `${e.target_sets} × ${e.target_reps}${e.group ? `, ${esc(e.group.toLowerCase())}` : ''}`;
  return `<section class="${cls}" data-i="${i}">
    <div class="tr-ex-h">
      <button class="tr-ex-t" data-act="toggle" aria-expanded="${open}">
        ${miniMap(e.exercise, e.group) || '<span class="bm-mini" aria-hidden="true"></span>'}
        <span class="tr-ex-n"><b>${esc(e.exercise)}</b><small>${sub}</small></span>
        <span class="tr-ex-c" data-c>${countHTML(e, done, complete)}</span>
      </button>
      <button class="tr-ic" data-act="exmenu" aria-label="Действия: ${esc(e.exercise)}"><svg class="tr-dots" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg></button>
    </div>
    ${open ? `<div class="tr-ex-b">${bodyHTML(e)}</div>` : ''}
  </section>`;
}
const countHTML = (e, done, complete) => e.skipped ? '' : complete ? `${CHECK}<span class="tr-vh">Готово</span>` : `${done} из ${e.sets.length}`;

function bodyHTML(e) {
  const j = curSet(e), last = prevOf(e), best = last && exStats(last.sets).e1rm;
  const lastNote = last?.sets.find(x => x.ex_note)?.ex_note;
  return `${e.planNote ? `<p class="tr-tip">${esc(e.planNote)}</p>` : ''}
    ${e.note ? `<button class="tr-note" data-act="exnote">${esc(e.note)}</button>` : ''}
    ${j >= 0 ? stageHTML(e, j, last) : '<p class="tr-tip">Подходов нет. Добавьте хотя бы один или пропустите упражнение.</p>'}
    <p class="tr-last">${last ? `Прошлая тренировка ${fmtDate(last.session.date).replace(' ', '\u00a0')}${best ? `, 1ПМ около ${fmt(best)} кг` : ''}` : 'Раньше не делали'}${lastNote ? `<q>${esc(lastNote)}</q>` : ''}</p>
    <ol class="tr-rows" data-rows>${rowsHTML(e, j, last)}</ol>
    <div class="tr-acts">
      <button class="chip" data-act="addset">Добавить подход</button>
      <button class="chip" data-act="exnote">${e.note ? 'Изменить заметку' : 'Заметка к упражнению'}</button>
      <button class="chip" data-act="later">Занято, сделать позже</button>
    </div>`;
}

function stageHTML(e, j, last) {
  const s = e.sets[j], bw = e.kind === 'bodyweight';
  const pm = (k, name) => `<div class="tr-pm"><button data-act="${k}-" aria-label="Меньше ${name}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg></button><button data-act="${k}+" aria-label="Больше ${name}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5v14"/></svg></button></div>`;
  return `<div class="tr-stage${s.done ? ' done' : ''}" data-stage data-j="${j}">
    <div class="tr-st-h"><h2>Подход ${j + 1} из ${e.sets.length}</h2>${s.warmup ? '<span>разминка</span>' : ''}
      <button data-act="setmenu" aria-label="Изменить подход ${j + 1}: заметка, разминка, удаление">Изменить</button></div>
    ${s.note ? `<button class="tr-note" data-act="setmenu">${esc(s.note)}</button>` : ''}
    <div class="tr-nums">
      <div class="tr-col"><span class="tr-lab">${bw ? 'доп. вес, кг' : 'вес, кг'}</span><input class="tr-val" data-f="weight" inputmode="decimal" autocomplete="off" enterkeyhint="done" placeholder="—" aria-label="Вес, кг">${pm('w', 'вес')}</div>
      <div class="tr-col"><span class="tr-lab" data-plan></span><input class="tr-val" data-f="reps" inputmode="numeric" autocomplete="off" enterkeyhint="done" aria-label="Повторы">${pm('r', 'повторов')}</div>
    </div>
    ${barOf(e) != null ? '<div class="tr-plates" data-plates></div>' : ''}
    <dl class="tr-cmp" data-cmp></dl>
    ${s.done ? `<div class="tr-two"><button class="tr-undo" data-act="done" aria-pressed="true">Снять отметку</button><button class="tr-done" data-act="next">${nextLabel(e, j)}</button></div>`
      : '<button class="tr-done" data-act="done" aria-pressed="false">Подход выполнен</button>'}
  </div>`;
}

function cmpHTML(s, p) {
  const m = s.warmup ? null : e1rm(s.weight, s.reps), up = ahead(s, p);
  return `${p ? `<div><dt>В прошлый раз</dt><dd>${setText(p)}</dd></div>` : ''}
    ${m ? `<div><dt>Оценка 1ПМ</dt><dd>${fmt(m)} кг</dd></div>` : ''}
    ${up ? `<div class="up"><dt>К прошлому разу</dt><dd>${up}</dd></div>` : ''}`;
}

function rowsHTML(e, cur, last) {
  return e.sets.map((s, j) => {
    const p = last?.sets[j], up = s.done ? ahead(s, p) : '';
    const off = s.target_reps && s.reps !== s.target_reps;
    const info = [off && `<em class="${s.reps < s.target_reps ? 'less' : ''}">план ${s.target_reps}</em>`, up && `<em class="up">${up}</em>`,
      !s.done && p && setText(p) !== setText(s) && `<em>было ${setText(p)}</em>`, s.note && `<em>${esc(s.note)}</em>`].filter(Boolean).join('');
    return `<li><button class="tr-row${s.done ? ' done' : ''}${j === cur ? ' cur' : ''}${s.warmup ? ' warm' : ''}" data-act="pick" data-j="${j}"${j === cur ? ' aria-current="step"' : ''}>
      <span class="tr-no"><span class="tr-vh">Подход </span>${j + 1}</span><b>${setText(s)}</b><span class="tr-inf">${s.warmup ? '<em>разминка</em>' : ''}${info}</span>${s.done ? `${CHECK}<span class="tr-vh">выполнен</span>` : '<i class="tr-un"></i>'}</button></li>`;
  }).join('');
}

/** Значения и подсказки текущего подхода — без пересборки кнопок, чтобы не терять нажатие и фокус. */
function fillStage(i, keep) {
  const e = W.exercises[i], el = root.querySelector(`.tr-ex[data-i="${i}"]`), st = el?.querySelector('[data-stage]');
  if (!st) return;
  const j = +st.dataset.j, s = e.sets[j], last = prevOf(e);
  const put = (f, v) => { const inp = st.querySelector(`[data-f="${f}"]`); if (inp !== keep) inp.value = v; inp.dataset.len = String(inp.value).length; };
  put('weight', s.weight == null ? '' : fmt(s.weight, 2).replace(/\s/g, ''));
  put('reps', s.reps);
  const plan = st.querySelector('[data-plan]'), off = s.target_reps && s.reps !== s.target_reps;
  plan.textContent = s.target_reps ? `повторы, план ${s.target_reps}` : 'повторы';
  plan.className = 'tr-lab' + (off ? (s.reps < s.target_reps ? ' less' : ' more') : '');
  const pl = st.querySelector('[data-plates]');
  if (pl) { const h = barHTML(e, s); pl.innerHTML = h; pl.classList.toggle('none', !h); }
  st.querySelector('[data-cmp]').innerHTML = cmpHTML(s, last?.sets[j]);
  el.querySelector('[data-rows]').innerHTML = rowsHTML(e, j, last);
}

/** Пересобрать одно упражнение (схему мышц в заголовке не трогаем: она тяжёлая и не меняется). */
function rerenderEx(i, swap) {
  const el = root.querySelector(`.tr-ex[data-i="${i}"]`), e = W.exercises[i];
  if (!el) return renderAll();
  const f = el.contains(document.activeElement) ? document.activeElement.dataset : null;
  const act = f?.act, jj = f?.j;
  const done = e.sets.filter(s => s.done).length, complete = isDone(e), body = el.querySelector('.tr-ex-b');
  el.classList.toggle('complete', complete);
  el.querySelector('[data-c]').innerHTML = countHTML(e, done, complete);
  if (body) {
    body.innerHTML = bodyHTML(e); fillStage(i);
    if (swap) body.querySelector('[data-stage]')?.classList.add('swap');
    if (act) (body.querySelector(`[data-act="${act}"]${jj != null ? `[data-j="${jj}"]` : ''}`) || body.querySelector('.tr-done'))?.focus({ preventScroll: true });
  }
  updateProgress();
}

function updateProgress() {
  const live = W.exercises.map((e, i) => ({ e, i })).filter(x => !x.e.skipped);
  const all = live.flatMap(x => x.e.sets), done = all.filter(s => s.done).length;
  const bar = root.querySelector('[data-prog]');
  bar.innerHTML = live.map(({ e, i }) => {
    const cur = W.open === i ? curSet(e) : -1;
    return `<span style="flex-grow:${e.sets.length}">${e.sets.map((s, j) => `<i class="${s.done ? 'on' : ''}${j === cur ? ' cur' : ''}"></i>`).join('')}</span>`;
  }).join('');
  bar.setAttribute('aria-label', `Сделано подходов: ${done} из ${all.length}`);
  root.querySelector('[data-count]').textContent = `${done} из ${all.length}`;
  root.querySelector('.tr-finish').classList.toggle('ready', W.editing || (all.length > 0 && done === all.length));
}

function renderDate() {
  root.querySelector('[data-date]').textContent = (W.editing ? 'Правка, ' : '') + fmtDateLong(W.date);
}

function updateTimers() {
  if (!root?.isConnected) return stopWorkoutTimers();
  const t = root.querySelector('[data-timer]');
  if (W.started && !W.editing) {
    const sec = Math.max(0, Math.floor((Date.now() - new Date(W.started)) / 1000)), z = n => String(n).padStart(2, '0');
    t.textContent = `${sec >= 3600 ? Math.floor(sec / 3600) + ':' : ''}${z(Math.floor(sec / 60) % 60)}:${z(sec % 60)}`;
  }
  updateRest();
}

/* ------------------------------ Таймер отдыха ------------------------------
   Конец отдыха лежит и в W.rest (необязательное поле): таймер переживает перерисовку и перезапуск приложения. */

let restEnd = 0, restTotal = 0, restBeeped = false;
function keepRest() {
  if (restEnd) W.rest = { end: restEnd, total: restTotal }; else delete W.rest;
  persist(W);
}
function restoreRest() {
  const r = W.rest;
  if (!r || r.end === restEnd) { if (!r) restEnd = 0; return; }
  if (Date.now() - r.end > 90000) { restEnd = 0; return; }
  restEnd = r.end; restTotal = r.total; restBeeped = r.end <= Date.now();
}
function startRest(sec) {
  if (setting('rest_timer', '1') !== '1' || !sec) return;
  restTotal = sec; restEnd = Date.now() + sec * 1000; restBeeped = false;
  keepRest(); updateRest();
}
function stopRest() { restEnd = 0; keepRest(); updateRest(); }
function updateRest() {
  const el = root?.querySelector('[data-rest]');
  if (!el) return;
  root.classList.toggle('resting', !!restEnd);
  if (!restEnd) { el.hidden = true; return; }
  const left = Math.round((restEnd - Date.now()) / 1000), over = left <= 0, a = Math.abs(left);
  el.hidden = false;
  el.classList.toggle('over', over);
  el.querySelector('[data-ring]').innerHTML = plateSVG({ size: 96, open: true, ticks: 30, progress: over ? 1 : Math.min(0.999, Math.max(0, 1 - left / restTotal)) });
  el.querySelector('[data-left]').textContent = `${over ? '+' : ''}${Math.floor(a / 60)}:${String(a % 60).padStart(2, '0')}`;
  const l = el.querySelector('[data-rest-l]'), text = over ? 'Отдых окончен' : 'Отдых';
  if (l.textContent !== text) l.textContent = text;
  if (over && !restBeeped) { restBeeped = true; vibrate([200, 100, 200]); beep(); }
  if (left < -90) { restEnd = 0; keepRest(); }
}
function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
    g.gain.setValueAtTime(0.15, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
    o.start(); o.stop(ctx.currentTime + 0.5);
  } catch (e) {}
}

/* -------------------------------- События -------------------------------- */

function ctx(target) {
  const sec = target.closest('.tr-ex'), row = target.closest('[data-j]');
  const i = sec ? +sec.dataset.i : -1, j = row ? +row.dataset.j : -1;
  return { i, j, e: W.exercises[i], s: i >= 0 && j >= 0 ? W.exercises[i].sets[j] : null };
}

let lastDone = -1e9;

function onClick(ev) {
  const b = ev.target.closest('[data-act]');
  if (!b) return;
  if (b.tagName === 'INPUT') { if (b.dataset.act === 'date') try { b.showPicker(); } catch (e) {} return; }
  const act = b.dataset.act, { i, j, e, s } = ctx(b);
  switch (act) {
    case 'back': location.hash = '#/'; return;
    case 'toggle': W.open = W.open === i ? -1 : i; persist(W); renderAll(); refocus(i); scrollToEx(i); return;
    case 'w-': case 'w+': {
      const step = e.step || 2.5;
      let v = (s.weight ?? 0) + (act === 'w+' ? step : -step);
      v = Math.max(0, Math.round(v * 100) / 100);
      s.weight = v === 0 && e.kind === 'bodyweight' ? null : v;
      persist(W); fillStage(i); return;
    }
    case 'r-': case 'r+':
      s.reps = Math.max(0, s.reps + (act === 'r+' ? 1 : -1));
      persist(W); fillStage(i); return;
    case 'done':
      // после отметки на том же месте уже кнопка следующего подхода: двойное касание не должно засчитать и его
      if (!s.done && ev.timeStamp - lastDone < 450) return;
      s.done = !s.done;
      if (!s.done) { e.cur = j; persist(W); rerenderEx(i); return; }
      lastDone = ev.timeStamp;
      vibrate(15);
      say(`Подход ${j + 1} выполнен`);
      advance(i, j);
      startRest(e.rest_sec);
      ensureButton(); return;
    case 'pick': e.cur = j; persist(W); rerenderEx(i, true); showStage(i); return;
    case 'next': advance(i, j); ensureButton(); return;
    case 'setmenu': return setMenu(i, j);
    case 'exmenu': return exMenu(i);
    case 'addset': {
      const last = e.sets[e.sets.length - 1];
      e.sets.push({ weight: last ? last.weight : 0, reps: e.target_reps, target_reps: e.target_reps, done: false, warmup: false, note: '' });
      if (e.sets.slice(0, -1).every(x => x.done)) e.cur = e.sets.length - 1;
      persist(W); rerenderEx(i); return;
    }
    case 'exnote': return exNote(i);
    case 'later': return moveToEnd(i);
    case 'addex': return addExercise();
    case 'finish': return finish();
    case 'wkmenu': return wkMenu();
    case 'rest-15': restEnd -= 15000; keepRest(); updateRest(); return;
    case 'rest+15': restEnd += 15000; if (restEnd > Date.now()) restBeeped = false; keepRest(); updateRest(); return;
    case 'rest-x': stopRest(); return;
  }
}

function nextSet(e, j) {
  const below = e.sets.findIndex((s, k) => k > j && !s.done);
  if (below >= 0) return below;
  const any = e.sets.findIndex(s => !s.done);
  return any < 0 && W.editing && j + 1 < e.sets.length ? j + 1 : any;   // при правке отмечено всё: листаем по порядку
}
function nextLabel(e, j) { const n = nextSet(e, j); return n >= 0 ? `К подходу ${n + 1}` : 'Дальше'; }

/** Следующий подход: сначала неотмеченный ниже, затем выше, затем следующее незаконченное упражнение. */
function advance(i, j) {
  const e = W.exercises[i], n = nextSet(e, j);
  if (n >= 0) { e.cur = n; persist(W); rerenderEx(i, true); return; }
  delete e.cur;
  if (W.editing && !W.exercises.some(pending)) { openNext(W.exercises.findIndex((x, k) => k > i && !x.skipped)); return; }
  const next = W.exercises.findIndex((x, k) => k > i && pending(x));
  openNext(next >= 0 ? next : W.exercises.findIndex(pending));
}
function openNext(i) {
  W.open = i; persist(W); renderAll();
  if (i >= 0) { refocus(i, '.tr-done'); scrollToEx(i); }
  else root.querySelector('.tr-foot').scrollIntoView({ block: 'center', behavior: motion() });
}

const say = t => { root.querySelector('[data-say]').textContent = t; };

function onInput(ev) {
  const inp = ev.target.closest('input.tr-val');
  if (!inp) return;
  const { i, s } = ctx(inp), v = num(inp.value);
  if (inp.dataset.f === 'weight') s.weight = v;
  else s.reps = v == null ? 0 : Math.round(v);
  persist(W); fillStage(i, inp);
}

function onChange(ev) {
  if (ev.target.dataset.act === 'date') { W.date = ev.target.value || todayISO(); ev.target.value = W.date; persist(W); renderDate(); return; }
  const inp = ev.target.closest('input.tr-val');
  if (inp) fillStage(ctx(inp).i);
}

/* ---------- Прокрутка ---------- */

const motion = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
const topH = () => root.querySelector('.tr-top').offsetHeight;

let aiming = false;     // экран уже едет к другому упражнению
function scrollToEx(i, behavior = motion()) {
  aiming = true;
  requestAnimationFrame(() => {
    aiming = false;
    const el = root.querySelector(`.tr-ex[data-i="${i}"]`);
    if (!el) return;
    const y = el.getBoundingClientRect().top + window.scrollY - topH() - 8;
    window.scrollTo({ top: y + lift(y), behavior });
  });
}
/** На сколько прокрутить дальше положения y, чтобы таймер отдыха не закрыл кнопку подхода. Под шапку может уйти строка «Подход N из M», но не числа. */
function lift(y) {
  const st = root.querySelector('.tr-ex.open [data-stage]'), rest = root.querySelector('[data-rest]');
  if (!st) return 0;
  const shift = window.scrollY - y, low = rest.hidden ? innerHeight : rest.getBoundingClientRect().top;
  const over = st.getBoundingClientRect().bottom + shift - low, room = st.querySelector('.tr-nums').getBoundingClientRect().top + shift - topH() - 4;
  return over > 0 ? Math.min(over + 8, Math.max(0, room)) : 0;
}
function ensureButton() {
  if (aiming) return;
  requestAnimationFrame(() => {
    const st = root.querySelector('.tr-ex.open [data-stage]');
    if (!st || st.closest('.tr-ex').getBoundingClientRect().top > innerHeight) return;
    const d = lift(window.scrollY);
    if (d) window.scrollBy({ top: d, behavior: motion() });
  });
}
/** После выбора подхода из строк внизу вернуть крупный подход в поле зрения. */
function showStage(i) {
  const st = root.querySelector(`.tr-ex[data-i="${i}"] [data-stage]`);
  if (st && st.getBoundingClientRect().top < topH()) window.scrollBy({ top: st.getBoundingClientRect().top - topH() - 8, behavior: motion() });
}
function refocus(i, sel = '[data-act="toggle"]') {
  if (document.activeElement !== document.body) return;
  root.querySelector(`.tr-ex[data-i="${i}"] ${sel}`)?.focus({ preventScroll: true });
}

function moveToEnd(i) {
  const [e] = W.exercises.splice(i, 1);
  W.exercises.push(e);
  W.open = W.exercises.findIndex(pending);
  persist(W); renderAll(); toast(`«${e.exercise}» перенесено в конец`); if (W.open >= 0) scrollToEx(W.open);
}

/* ------------------------------- Панели ------------------------------- */

const QUICK = [
  { t: 'На 1 меньше', fx: s => (s.reps = Math.max(0, (s.target_reps || s.reps) - 1)) },
  { t: 'На 1 больше', fx: s => (s.reps = (s.target_reps || s.reps) + 1) },
  { t: 'До отказа' }, { t: 'Со страховкой' }, { t: 'По указанию тренера' },
  { t: 'Тяжело' }, { t: 'Легко' }, { t: 'Техника поплыла' }, { t: 'Занят тренажёр' }
];

function setMenu(i, j) {
  const e = W.exercises[i], s = e.sets[j], draft = { reps: s.reps, target_reps: s.target_reps };
  sheet({
    title: `${e.exercise}, подход ${j + 1}`,
    body: `<div class="chips">${QUICK.map((q, k) => `<button class="chip" data-q="${k}">${q.t}</button>`).join('')}</div>
      <label class="field"><span>Заметка к подходу</span><textarea rows="2" data-note placeholder="Например: сделал 6 вместо 8, отказ">${esc(s.note)}</textarea></label>
      <label class="toggle"><input type="checkbox" data-warm ${s.warmup ? 'checked' : ''}><span>Разминочный подход, не учитывать в рекордах</span></label>
      <div class="row-btns"><button class="btn ghost danger-t" data-del>Удалить подход</button><button class="btn primary" data-ok>Готово</button></div>`,
    onMount: (el, close) => {
      const ta = el.querySelector('[data-note]');
      el.querySelectorAll('[data-q]').forEach(b => (b.onclick = () => {
        const q = QUICK[+b.dataset.q];
        if (q.fx) {
          q.fx(draft);
          const auto = `${draft.reps} вместо ${draft.target_reps}`;
          ta.value = ta.value ? ta.value : auto;
        } else ta.value = ta.value ? `${ta.value}, ${q.t.toLowerCase()}` : q.t;
        b.classList.add('on');
      }));
      el.querySelector('[data-ok]').onclick = () => {
        s.reps = draft.reps; s.note = ta.value.trim(); s.warmup = el.querySelector('[data-warm]').checked;
        persist(W); close(); rerenderEx(i);
      };
      el.querySelector('[data-del]').onclick = () => { e.sets.splice(j, 1); delete e.cur; persist(W); close(); rerenderEx(i); };
    }
  });
}

function exMenu(i) {
  const e = W.exercises[i], bar = barOf(e);
  const items = [
    i > 0 && ['up', 'Переместить выше'],
    i < W.exercises.length - 1 && ['down', 'Переместить ниже'],
    i < W.exercises.length - 1 && ['later', 'Тренажёр занят, сделать позже'],
    ['note', e.note ? 'Изменить заметку к упражнению' : 'Заметка к упражнению'],
    ['step', `Шаг веса: ${fmt(e.step, 2)} кг`],
    ['rest', `Отдых: ${e.rest_sec} сек`],
    e.kind !== 'bodyweight' && ['bar', bar != null ? `Вес грифа: ${fmt(bar, 2)} кг` : 'Показывать блины на грифе'],
    ['skip', e.skipped ? 'Вернуть упражнение' : 'Пропустить упражнение'],
    ['del', 'Убрать из тренировки']
  ].filter(Boolean);
  sheet({
    title: e.exercise,
    body: `<div class="menu">${items.map(([k, t]) => `<button class="menu-i${k === 'del' ? ' danger-t' : ''}" data-k="${k}">${t}</button>`).join('')}</div>`,
    onMount: (el, close) => el.querySelectorAll('[data-k]').forEach(b => (b.onclick = async () => {
      const k = b.dataset.k; close();
      if (k === 'up' || k === 'down') {
        const t = k === 'up' ? i - 1 : i + 1;
        [W.exercises[i], W.exercises[t]] = [W.exercises[t], W.exercises[i]];
        if (W.open === i) W.open = t; else if (W.open === t) W.open = i;
        persist(W); renderAll();
      } else if (k === 'later') moveToEnd(i);
      else if (k === 'note') exNote(i);
      else if (k === 'step') {
        const v = num(await promptSheet('Шаг изменения веса', { label: 'Кг на одно нажатие ±', value: fmt(e.step, 2), inputmode: 'decimal' }));
        if (v != null && v >= 0) { e.step = v; persist(W); }
      } else if (k === 'rest') {
        const v = num(await promptSheet('Отдых между подходами', { label: 'Секунды', value: e.rest_sec, inputmode: 'numeric' }));
        if (v != null && v >= 0) { e.rest_sec = Math.round(v); persist(W); }
      } else if (k === 'bar') {
        const v = num(await promptSheet('Вес грифа', { label: 'Кг. Если поставить 0, блины не показываются', value: fmt(bar ?? (isEZ(e.exercise) ? 10 : 20), 2), inputmode: 'decimal' }));
        if (v != null && v >= 0) { setPref('bars', { ...(setting('bars', {}) || {}), [e.exercise]: v }); rerenderEx(i); }
      } else if (k === 'skip') { e.skipped = !e.skipped; persist(W); renderAll(); }
      else if (k === 'del') {
        if (await confirmSheet('Убрать упражнение?', `«${e.exercise}» не попадёт в эту тренировку.`, 'Убрать', true)) {
          W.exercises.splice(i, 1); W.open = -1; persist(W); renderAll();
        }
      }
    }))
  });
}

function exNote(i) {
  const e = W.exercises[i];
  sheet({
    title: 'Заметка к упражнению',
    body: `<label class="field"><span>${esc(e.exercise)}</span><textarea rows="3" data-note placeholder="Например: другой тренажёр, веса тяжелее">${esc(e.note)}</textarea></label>
      <div class="row-btns"><button class="btn primary" data-ok>Сохранить</button></div>`,
    onMount: (el, close) => {
      el.querySelector('[data-ok]').onclick = () => { e.note = el.querySelector('[data-note]').value.trim(); persist(W); close(); rerenderEx(i); };
    }
  });
}

function addExercise() {
  const cat = exerciseCatalog();
  const groups = [...new Set(cat.map(c => c.group))];
  sheet({
    title: 'Добавить упражнение',
    body: `<label class="field"><span>Поиск или новое название</span><input data-q placeholder="Например: Жим Арнольда" autocomplete="off"></label>
      <div class="tr-pick ${planClass(W.plan)}" data-pick>${pickList(cat)}<p class="tr-tip" data-none hidden>Ничего не найдено. Добавьте как новое.</p></div>
      <div class="new-ex" data-new hidden>
        <label class="field"><span>Группа мышц</span><select data-g>${groups.map(g => `<option>${esc(g)}</option>`).join('')}<option>Другое</option></select></label>
        <div class="row-btns"><button class="btn primary" data-addnew>Добавить новое</button></div>
      </div>`,
    onMount: (el, close) => {
      const q = el.querySelector('[data-q]'), pick = el.querySelector('[data-pick]'), nw = el.querySelector('[data-new]');
      pick.onclick = ev => {
        const b = ev.target.closest('[data-ex]');
        if (!b) return;
        const c = cat.find(x => x.exercise === b.dataset.ex);
        close(); add({ exercise: c.exercise, group: c.group, kind: c.kind, step: c.step, sets: 3, reps: 10 });
      };
      q.oninput = () => {                       // строки прячем, а не пересобираем: в каждой своя схема мышц
        const v = q.value.trim().toLowerCase();
        let any = false;
        pick.querySelectorAll('section').forEach(g => {
          let n = 0;
          g.querySelectorAll('[data-ex]').forEach(b => { b.hidden = !b.dataset.ex.toLowerCase().includes(v); if (!b.hidden) n++; });
          g.hidden = !n; if (n) any = true;
        });
        pick.querySelector('[data-none]').hidden = any;
        nw.hidden = !v || cat.some(c => c.exercise.toLowerCase() === v);
      };
      el.querySelector('[data-addnew]').onclick = () => {
        close(); add({ exercise: q.value.trim(), group: el.querySelector('[data-g]').value, kind: 'weight', step: 2.5, sets: 3, reps: 10 });
      };
    }
  });
  function add(item) {
    W.exercises.push(buildExercise(item)); W.open = W.exercises.length - 1; persist(W); renderAll(); scrollToEx(W.open);
  }
}
function pickList(cat) {
  const by = new Map();
  for (const c of cat) { if (!by.has(c.group)) by.set(c.group, []); by.get(c.group).push(c); }
  return [...by].map(([g, list]) => `<section><h3>${esc(g)}</h3>${list.map(c =>
    `<button data-ex="${esc(c.exercise)}">${miniMap(c.exercise, c.group) || '<span class="bm-mini" aria-hidden="true"></span>'}<span>${esc(c.exercise)}</span></button>`).join('')}</section>`).join('');
}

function wkMenu() {
  const plans = activePlans().filter(p => p.name !== W.plan);
  sheet({
    title: W.editing ? 'Правка тренировки' : 'Тренировка',
    body: `<p class="sheet-text">${fmtDateLong(W.date)}</p><div class="menu">
      ${!W.editing ? plans.map(p => `<button class="menu-i" data-plan="${esc(p.id)}">Заменить на «${esc(p.name)}»</button>`).join('') : ''}
      <button class="menu-i danger-t" data-cancel>${W.editing ? 'Выйти без сохранения' : 'Отменить тренировку'}</button></div>`,
    onMount: (el, close) => {
      el.querySelectorAll('[data-plan]').forEach(b => (b.onclick = async () => {
        close();
        if (await confirmSheet('Заменить тренировку?', 'Отметки текущей тренировки пропадут.', 'Заменить', true)) {
          const p = state.plans.find(x => x.id === b.dataset.plan);
          restEnd = 0; createWorkout(p, W.date); renderWorkout(host, h => (location.hash = h));
        }
      }));
      el.querySelector('[data-cancel]').onclick = async () => {
        close();
        if (await confirmSheet(W.editing ? 'Выйти без сохранения?' : 'Отменить тренировку?', W.editing ? 'Изменения не сохранятся.' : 'Все отметки будут удалены. В журнал ничего не попадёт.', W.editing ? 'Выйти' : 'Отменить тренировку', true)) {
          restEnd = 0; clearActive(); location.hash = '#/';
        }
      };
    }
  });
}

const RATINGS = ['Тяжело', 'Так себе', 'Нормально', 'Хорошо', 'Отлично'];

function finish() {
  const live = W.exercises.filter(e => !e.skipped);
  const all = live.flatMap(e => e.sets), unchecked = all.filter(s => !s.done).length;
  const word = () => (W.rating ? RATINGS[W.rating - 1] : '');
  sheet({
    title: W.editing ? 'Сохранить изменения' : 'Как прошла тренировка?',
    body: `<div class="${planClass(W.plan)}">
      <div class="tr-rate" role="radiogroup" aria-label="Оценка">${RATINGS.map((r, k) => `<button role="radio" aria-checked="${W.rating === k + 1}" aria-label="${k + 1}, ${r.toLowerCase()}" data-r="${k + 1}">${k + 1}</button>`).join('')}</div>
      <p class="tr-rate-l"><span>${RATINGS[0]}</span><b data-word>${word()}</b><span>${RATINGS[4]}</span></p>
      <label class="field"><span>Комментарий к тренировке</span><textarea rows="2" data-c placeholder="Самочувствие, сон, что заметил тренер">${esc(W.comment || '')}</textarea></label>
      ${unchecked ? `<label class="toggle"><input type="checkbox" data-inc checked><span>Не отмечено подходов: ${unchecked} из ${all.length}. Засчитать их с введёнными значениями</span></label>` : ''}
      <div class="row-btns"><button class="btn ghost" data-no>Вернуться</button><button class="btn primary tr-save" data-ok>Сохранить</button></div></div>`,
    onMount: (el, close) => {
      el.querySelectorAll('[data-r]').forEach(b => (b.onclick = () => {
        W.rating = +b.dataset.r; persist(W);
        el.querySelectorAll('[data-r]').forEach(x => x.setAttribute('aria-checked', x === b));
        el.querySelector('[data-word]').textContent = word();
      }));
      el.querySelector('[data-no]').onclick = close;
      el.querySelector('[data-ok]').onclick = async () => {
        W.comment = el.querySelector('[data-c]').value.trim();
        const inc = el.querySelector('[data-inc]')?.checked ?? true;
        close();
        await doSave(inc);
      };
    }
  });
}

async function doSave(includeUnchecked) {
  const now = new Date();
  const session = {
    id: W.id, date: W.date, plan: W.plan, started: W.started || '',
    finished: W.editing ? (W.finished || '') : now.toISOString(),
    duration_min: W.editing ? (W.duration_min || '') : Math.round((now - new Date(W.started)) / 60000),
    rating: W.rating || '', comment: W.comment || '', source: W.editing ? (W.source || 'app') : 'app'
  };
  const sets = [];
  let order = 0;
  for (const e of W.exercises) {
    if (e.skipped) continue;
    const use = e.sets.filter(s => s.done || includeUnchecked).filter(s => s.reps > 0);
    if (!use.length) continue;
    order++;
    use.forEach((s, k) => sets.push({
      ex_order: order, exercise: e.exercise, group: e.group, set_no: k + 1,
      weight: s.weight ?? '', reps: s.reps, target_reps: s.target_reps ?? '', warmup: s.warmup ? 1 : 0,
      set_note: s.note || '', ex_note: k === 0 ? e.note || '' : ''
    }));
  }
  if (!sets.length) { toast('Нет ни одного подхода для сохранения', 'err'); return; }
  restEnd = 0;
  clearActive();
  const sent = saveSession(session, sets);   // запись на телефоне уже есть: итоги показываем сразу, ответа сервера не ждём
  location.hash = `#/result/${session.id}`;
  const ok = await sent;
  toast(ok ? 'Тренировка сохранена' : 'Сохранено на телефоне, отправлю при появлении сети', ok ? 'ok' : 'warn');
}

export { e1rm };
