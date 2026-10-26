// Экран текущей тренировки.
import { state, lastSetsFor, saveSession, exerciseCatalog, setting, activePlans } from './store.js';
import { esc, fmt, num, storage, todayISO, fmtDate, uid, toast, vibrate, fmtDateLong } from './util.js';
import { sheet, closeSheet, confirmSheet, promptSheet } from './ui.js';
import { e1rm, exStats } from './calc.js';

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

/* --------------------------------- Рендер --------------------------------- */

let W = null, root = null, tick = null;

export function renderWorkout(el, nav) {
  W = getActive(); root = el;
  if (!W) { nav('#/'); return; }
  el.innerHTML = `
    <header class="wk-top">
      <button class="icon-btn" data-act="back" aria-label="На главную">‹</button>
      <div class="wk-title">
        <h1>${esc(W.plan)}</h1>
        <label class="wk-date"><span>${W.editing ? 'Правка' : ''}</span><input type="date" value="${W.date}" data-act="date" aria-label="Дата тренировки"> <b class="wk-timer" data-timer></b></label>
      </div>
      <button class="icon-btn" data-act="wkmenu" aria-label="Меню тренировки">⋯</button>
    </header>
    <div class="wk-progress"><span data-prog></span></div>
    <div class="wk-list" data-list></div>
    <div class="wk-foot">
      <button class="btn ghost" data-act="addex">Добавить упражнение</button>
      <button class="btn primary big" data-act="finish">${W.editing ? 'Сохранить изменения' : 'Завершить тренировку'}</button>
    </div>
    <div class="rest" data-rest hidden></div>`;
  renderList();
  el.onclick = onClick;
  el.onchange = onChange;
  el.oninput = onInput;
  clearInterval(tick);
  tick = setInterval(updateTimers, 1000);
  updateTimers();
}

export function stopWorkoutTimers() { clearInterval(tick); }

function renderList() {
  const list = root.querySelector('[data-list]');
  list.innerHTML = W.exercises.map((e, i) => exHTML(e, i)).join('');
  updateProgress();
}

function exHTML(e, i) {
  const done = e.sets.filter(s => s.done).length;
  const complete = e.sets.length && done === e.sets.length;
  const open = W.open === i;
  const last = lastSetsFor(e.exercise, W.id);
  const prev = last ? `<p class="prev"><span>${fmtDate(last.session.date)}:</span> ${last.sets.map(x => `${x.weight != null ? fmt(x.weight) + '×' : ''}${x.reps}`).join('  ')}${(() => { const s = exStats(last.sets); return s.e1rm ? ` <span class="muted">1ПМ ≈ ${fmt(s.e1rm)}</span>` : ''; })()}</p>
    ${last.sets.find(x => x.ex_note) ? `<p class="prev-note">«${esc(last.sets.find(x => x.ex_note).ex_note)}»</p>` : ''}` : '<p class="prev muted">Раньше не делали</p>';
  const bw = e.kind === 'bodyweight';
  return `<section class="ex${open ? ' open' : ''}${complete ? ' complete' : ''}${e.skipped ? ' skipped' : ''}" data-i="${i}">
    <div class="ex-h">
      <button class="ex-head" data-act="toggle" aria-expanded="${open}">
        <span class="ex-n">${i + 1}</span>
        <span class="ex-t"><b>${esc(e.exercise)}</b><small>${esc(e.group)} · ${e.target_sets}×${e.target_reps}${e.skipped ? ' · пропущено' : ''}</small></span>
        <span class="ex-c">${done}/${e.sets.length}</span>
      </button>
      <button class="icon-btn" data-act="exmenu" aria-label="Действия с упражнением">⋯</button>
    </div>
    ${open ? `<div class="ex-b">
      ${prev}
      ${e.planNote ? `<p class="plan-note">${esc(e.planNote)}</p>` : ''}
      <div class="set-cols"><span></span><span>${bw ? 'доп. вес' : 'вес, кг'}</span><span>повторы</span><span></span></div>
      ${e.sets.map((s, j) => setHTML(e, s, j)).join('')}
      <div class="ex-acts">
        <button class="chip" data-act="addset">+ подход</button>
        <button class="chip" data-act="exnote">${e.note ? 'Изменить заметку' : 'Заметка'}</button>
        <button class="chip" data-act="later">Занято — позже</button>
      </div>
      ${e.note ? `<p class="ex-note">${esc(e.note)}</p>` : ''}
    </div>` : ''}
  </section>`;
}

function setHTML(e, s, j) {
  const dev = s.target_reps && s.reps !== s.target_reps ? (s.reps < s.target_reps ? ' less' : ' more') : '';
  const wv = s.weight == null ? '' : fmt(s.weight, 2);
  return `<div class="set${s.done ? ' done' : ''}${dev}${s.warmup ? ' warm' : ''}" data-j="${j}">
    <button class="set-no${s.note ? ' has-note' : ''}" data-act="setmenu" aria-label="Подход ${j + 1}: заметка и действия">${s.warmup ? 'Р' : j + 1}</button>
    <div class="stp"><button data-act="w-" aria-label="Меньше вес">−</button><input class="val" data-f="weight" inputmode="decimal" value="${wv}" placeholder="—" aria-label="Вес"><button data-act="w+" aria-label="Больше вес">+</button></div>
    <div class="stp r"><button data-act="r-" aria-label="Меньше повторов">−</button><input class="val" data-f="reps" inputmode="numeric" value="${s.reps}" aria-label="Повторы"><button data-act="r+" aria-label="Больше повторов">+</button></div>
    <button class="check" data-act="done" aria-pressed="${s.done}" aria-label="Подход выполнен">✓</button>
    ${s.note ? `<div class="set-note">${esc(s.note)}</div>` : ''}
  </div>`;
}

function rerenderEx(i) {
  const sec = root.querySelector(`.ex[data-i="${i}"]`);
  if (!sec) return renderList();
  sec.outerHTML = exHTML(W.exercises[i], i);
  updateProgress();
}

function updateProgress() {
  const all = W.exercises.filter(e => !e.skipped).flatMap(e => e.sets);
  const done = all.filter(s => s.done).length;
  const bar = root.querySelector('[data-prog]');
  if (bar) bar.style.width = (all.length ? (done / all.length) * 100 : 0) + '%';
}

function updateTimers() {
  if (!root?.isConnected) return clearInterval(tick);
  const t = root.querySelector('[data-timer]');
  if (t && W.started && !W.editing) {
    const sec = Math.max(0, Math.floor((Date.now() - new Date(W.started)) / 1000));
    t.textContent = `${Math.floor(sec / 3600) ? Math.floor(sec / 3600) + ':' : ''}${String(Math.floor(sec / 60) % 60).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  }
  updateRest();
}

/* ------------------------------ Таймер отдыха ------------------------------ */

let restEnd = 0, restTotal = 0, restBeeped = false;
function startRest(sec) {
  if (setting('rest_timer', '1') !== '1' || !sec) return;
  restTotal = sec; restEnd = Date.now() + sec * 1000; restBeeped = false;
  updateRest();
}
function updateRest() {
  const el = root?.querySelector('[data-rest]');
  if (!el) return;
  if (!restEnd) { el.hidden = true; return; }
  const left = Math.round((restEnd - Date.now()) / 1000);
  el.hidden = false;
  const over = left <= 0;
  el.className = 'rest' + (over ? ' over' : '');
  const a = Math.abs(left);
  el.innerHTML = `<span class="rest-l">${over ? 'Отдых окончен' : 'Отдых'}</span>
    <b>${over ? '+' : ''}${Math.floor(a / 60)}:${String(a % 60).padStart(2, '0')}</b>
    <button data-act="rest-15">−15</button><button data-act="rest+15">+15</button><button data-act="rest-x" aria-label="Скрыть таймер">✕</button>
    <i style="width:${over ? 100 : (1 - left / restTotal) * 100}%"></i>`;
  if (over && !restBeeped) { restBeeped = true; vibrate([200, 100, 200]); beep(); }
  if (left < -90) restEnd = 0;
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
  const sec = target.closest('.ex'), row = target.closest('.set');
  const i = sec ? +sec.dataset.i : -1, j = row ? +row.dataset.j : -1;
  return { i, j, e: W.exercises[i], s: i >= 0 && j >= 0 ? W.exercises[i].sets[j] : null, row };
}

function onClick(ev) {
  const b = ev.target.closest('[data-act]');
  if (!b || b.tagName === 'INPUT') return;
  const act = b.dataset.act, { i, j, e, s, row } = ctx(b);
  switch (act) {
    case 'back': location.hash = '#/'; return;
    case 'toggle': W.open = W.open === i ? -1 : i; persist(W); renderList(); scrollToEx(i); return;
    case 'w-': case 'w+': {
      const step = e.step || 2.5;
      let v = (s.weight ?? 0) + (act === 'w+' ? step : -step);
      v = Math.max(0, Math.round(v * 100) / 100);
      s.weight = v === 0 && e.kind === 'bodyweight' ? null : v;
      row.querySelector('[data-f="weight"]').value = s.weight == null ? '' : fmt(s.weight, 2);
      persist(W); return;
    }
    case 'r-': case 'r+':
      s.reps = Math.max(0, s.reps + (act === 'r+' ? 1 : -1));
      persist(W); refreshRow(i, j); return;
    case 'done':
      s.done = !s.done; persist(W);
      if (s.done) {
        vibrate(15);
        startRest(e.rest_sec);
        if (e.sets.every(x => x.done)) {
          const next = W.exercises.findIndex((x, k) => k > i && !x.skipped && !x.sets.every(y => y.done));
          W.open = next >= 0 ? next : W.exercises.findIndex(x => !x.skipped && !x.sets.every(y => y.done));
          persist(W); renderList(); if (W.open >= 0) scrollToEx(W.open); return;
        }
      }
      refreshRow(i, j); return;
    case 'setmenu': return setMenu(i, j);
    case 'exmenu': return exMenu(i);
    case 'addset': {
      const last = e.sets[e.sets.length - 1];
      e.sets.push({ weight: last ? last.weight : 0, reps: e.target_reps, target_reps: e.target_reps, done: false, warmup: false, note: '' });
      persist(W); rerenderEx(i); return;
    }
    case 'exnote': return exNote(i);
    case 'later': return moveToEnd(i);
    case 'addex': return addExercise();
    case 'finish': return finish();
    case 'wkmenu': return wkMenu();
    case 'rest-15': restEnd -= 15000; updateRest(); return;
    case 'rest+15': restEnd += 15000; if (restEnd > Date.now()) restBeeped = false; updateRest(); return;
    case 'rest-x': restEnd = 0; updateRest(); return;
  }
}

function onInput(ev) {
  const inp = ev.target.closest('input.val');
  if (!inp) return;
  const { s } = ctx(inp);
  const v = num(inp.value);
  if (inp.dataset.f === 'weight') s.weight = v;
  else s.reps = v == null ? 0 : Math.round(v);
  persist(W);
}

function onChange(ev) {
  if (ev.target.dataset.act === 'date') { W.date = ev.target.value || todayISO(); persist(W); return; }
  const inp = ev.target.closest('input.val');
  if (inp) { const { i, j } = ctx(inp); refreshRow(i, j); }
}

function refreshRow(i, j) {
  const row = root.querySelector(`.ex[data-i="${i}"] .set[data-j="${j}"]`);
  if (!row) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = setHTML(W.exercises[i], W.exercises[i].sets[j], j);
  row.replaceWith(tmp.firstElementChild);
  const sec = root.querySelector(`.ex[data-i="${i}"]`), e = W.exercises[i];
  const d = e.sets.filter(x => x.done).length;
  sec.querySelector('.ex-c').textContent = `${d}/${e.sets.length}`;
  sec.classList.toggle('complete', d === e.sets.length);
  updateProgress();
}

function scrollToEx(i) {
  requestAnimationFrame(() => {
    const el = root.querySelector(`.ex[data-i="${i}"]`);
    if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 92, behavior: 'smooth' });
  });
}

function moveToEnd(i) {
  const [e] = W.exercises.splice(i, 1);
  W.exercises.push(e);
  W.open = W.exercises.findIndex(x => !x.skipped && !x.sets.every(y => y.done));
  persist(W); renderList(); toast(`«${e.exercise}» перенесено в конец`); if (W.open >= 0) scrollToEx(W.open);
}

/* ------------------------------- Панели ------------------------------- */

const QUICK = [
  { t: 'На 1 меньше', fx: s => (s.reps = Math.max(0, (s.target_reps || s.reps) - 1)) },
  { t: 'На 1 больше', fx: s => (s.reps = (s.target_reps || s.reps) + 1) },
  { t: 'До отказа' }, { t: 'Со страховкой' }, { t: 'По указанию тренера' },
  { t: 'Тяжело' }, { t: 'Легко' }, { t: 'Техника поплыла' }, { t: 'Занят тренажёр' }
];

function setMenu(i, j) {
  const e = W.exercises[i], s = e.sets[j];
  sheet({
    title: `${e.exercise}, подход ${j + 1}`,
    body: `<div class="chips">${QUICK.map((q, k) => `<button class="chip" data-q="${k}">${q.t}</button>`).join('')}</div>
      <label class="field"><span>Заметка к подходу</span><textarea rows="2" data-note placeholder="Например: сделал 6 вместо 8 — отказ">${esc(s.note)}</textarea></label>
      <label class="toggle"><input type="checkbox" data-warm ${s.warmup ? 'checked' : ''}><span>Разминочный подход — не учитывать в рекордах</span></label>
      <div class="row-btns"><button class="btn ghost danger-t" data-del>Удалить подход</button><button class="btn primary" data-ok>Готово</button></div>`,
    onMount: (el, close) => {
      const ta = el.querySelector('[data-note]');
      el.querySelectorAll('[data-q]').forEach(b => (b.onclick = () => {
        const q = QUICK[+b.dataset.q];
        if (q.fx) {
          q.fx(s);
          const auto = `${s.reps} вместо ${s.target_reps}`;
          ta.value = ta.value ? ta.value : auto;
        } else ta.value = ta.value ? `${ta.value}, ${q.t.toLowerCase()}` : q.t;
        b.classList.add('on');
      }));
      el.querySelector('[data-ok]').onclick = () => {
        s.note = ta.value.trim(); s.warmup = el.querySelector('[data-warm]').checked;
        persist(W); close(); rerenderEx(i);
      };
      el.querySelector('[data-del]').onclick = () => { e.sets.splice(j, 1); persist(W); close(); rerenderEx(i); };
    }
  });
}

function exMenu(i) {
  const e = W.exercises[i];
  const items = [
    i > 0 && ['up', 'Переместить выше'],
    i < W.exercises.length - 1 && ['down', 'Переместить ниже'],
    i < W.exercises.length - 1 && ['later', 'Тренажёр занят — сделать позже'],
    ['note', e.note ? 'Изменить заметку к упражнению' : 'Заметка к упражнению'],
    ['step', `Шаг веса: ${fmt(e.step, 2)} кг`],
    ['rest', `Отдых: ${e.rest_sec} сек`],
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
        persist(W); renderList();
      } else if (k === 'later') moveToEnd(i);
      else if (k === 'note') exNote(i);
      else if (k === 'step') {
        const v = num(await promptSheet('Шаг изменения веса', { label: 'Кг на одно нажатие ±', value: fmt(e.step, 2), inputmode: 'decimal' }));
        if (v != null && v >= 0) { e.step = v; persist(W); }
      } else if (k === 'rest') {
        const v = num(await promptSheet('Отдых между подходами', { label: 'Секунды', value: e.rest_sec, inputmode: 'numeric' }));
        if (v != null && v >= 0) { e.rest_sec = Math.round(v); persist(W); }
      } else if (k === 'skip') { e.skipped = !e.skipped; persist(W); renderList(); }
      else if (k === 'del') {
        if (await confirmSheet('Убрать упражнение?', `«${e.exercise}» не попадёт в эту тренировку.`, 'Убрать', true)) {
          W.exercises.splice(i, 1); W.open = -1; persist(W); renderList();
        }
      }
    }))
  });
}

async function exNote(i) {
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
      <div class="pick" data-pick>${pickList(cat, '')}</div>
      <div class="new-ex" data-new hidden>
        <label class="field"><span>Группа мышц</span><select data-g>${groups.map(g => `<option>${esc(g)}</option>`).join('')}<option>Другое</option></select></label>
        <div class="row-btns"><button class="btn primary" data-addnew>Добавить новое</button></div>
      </div>`,
    onMount: (el, close) => {
      const q = el.querySelector('[data-q]'), pick = el.querySelector('[data-pick]'), nw = el.querySelector('[data-new]');
      const bind = () => pick.querySelectorAll('[data-ex]').forEach(b => (b.onclick = () => {
        const c = cat.find(x => x.exercise === b.dataset.ex);
        add({ exercise: c.exercise, group: c.group, kind: c.kind, step: c.step, sets: 3, reps: 10 }); close();
      }));
      q.oninput = () => {
        const v = q.value.trim().toLowerCase();
        pick.innerHTML = pickList(cat.filter(c => c.exercise.toLowerCase().includes(v)), v);
        nw.hidden = !v || cat.some(c => c.exercise.toLowerCase() === v);
        bind();
      };
      el.querySelector('[data-addnew]').onclick = () => {
        add({ exercise: q.value.trim(), group: el.querySelector('[data-g]').value, kind: 'weight', step: 2.5, sets: 3, reps: 10 }); close();
      };
      bind();
    }
  });
  function add(item) {
    W.exercises.push(buildExercise(item)); W.open = W.exercises.length - 1; persist(W); renderList(); scrollToEx(W.open);
  }
}
function pickList(cat, v) {
  if (!cat.length) return '<p class="muted small">Ничего не найдено — добавьте как новое.</p>';
  let g = '', out = '';
  for (const c of cat) {
    if (c.group !== g) { g = c.group; out += `<h3 class="pick-g">${esc(g)}</h3>`; }
    out += `<button class="pick-i" data-ex="${esc(c.exercise)}">${esc(c.exercise)}</button>`;
  }
  return out;
}

function wkMenu() {
  const plans = activePlans().filter(p => p.name !== W.plan);
  sheet({
    title: 'Тренировка',
    body: `<p class="sheet-text">${fmtDateLong(W.date)}</p><div class="menu">
      ${!W.editing ? plans.map(p => `<button class="menu-i" data-plan="${p.id}">Заменить на «${esc(p.name)}»</button>`).join('') : ''}
      <button class="menu-i danger-t" data-cancel>${W.editing ? 'Выйти без сохранения' : 'Отменить тренировку'}</button></div>`,
    onMount: (el, close) => {
      el.querySelectorAll('[data-plan]').forEach(b => (b.onclick = async () => {
        close();
        if (await confirmSheet('Заменить тренировку?', 'Отметки текущей тренировки пропадут.', 'Заменить', true)) {
          const p = state.plans.find(x => x.id === b.dataset.plan);
          createWorkout(p, W.date); renderWorkout(root, h => (location.hash = h));
        }
      }));
      el.querySelector('[data-cancel]').onclick = async () => {
        close();
        if (await confirmSheet(W.editing ? 'Выйти без сохранения?' : 'Отменить тренировку?', W.editing ? 'Изменения не сохранятся.' : 'Все отметки будут удалены. В журнал ничего не попадёт.', W.editing ? 'Выйти' : 'Отменить', true)) {
          clearActive(); restEnd = 0; location.hash = '#/';
        }
      };
    }
  });
}

const RATINGS = ['Тяжело', 'Так себе', 'Нормально', 'Хорошо', 'Отлично'];

function finish() {
  const live = W.exercises.filter(e => !e.skipped);
  const unchecked = live.flatMap(e => e.sets).filter(s => !s.done).length;
  sheet({
    title: W.editing ? 'Сохранить изменения' : 'Как прошла тренировка?',
    body: `<div class="rating" role="radiogroup" aria-label="Оценка">${RATINGS.map((r, k) => `<button role="radio" aria-checked="${W.rating === k + 1}" class="rate${W.rating === k + 1 ? ' on' : ''}" data-r="${k + 1}"><b>${k + 1}</b><span>${r}</span></button>`).join('')}</div>
      <label class="field"><span>Комментарий к тренировке</span><textarea rows="2" data-c placeholder="Самочувствие, сон, что заметил тренер">${esc(W.comment || '')}</textarea></label>
      ${unchecked ? `<label class="toggle"><input type="checkbox" data-inc checked><span>Не отмечено подходов: ${unchecked}. Засчитать их с введёнными значениями</span></label>` : ''}
      <div class="row-btns"><button class="btn ghost" data-no>Вернуться</button><button class="btn primary" data-ok>Сохранить</button></div>`,
    onMount: (el, close) => {
      el.querySelectorAll('[data-r]').forEach(b => (b.onclick = () => {
        W.rating = +b.dataset.r;
        el.querySelectorAll('[data-r]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); });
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
  const ok = await saveSession(session, sets);
  toast(ok ? 'Тренировка сохранена' : 'Сохранено на телефоне, отправлю при появлении сети', ok ? 'ok' : 'warn');
  location.hash = `#/result/${session.id}`;
}

export { e1rm };
