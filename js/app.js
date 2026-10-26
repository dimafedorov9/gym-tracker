// Точка входа: маршрутизация и экраны.
import { $, esc, uid, fmt, fmtMass, fmtDate, fmtDateLong, fmtDateShort, daysBetween, todayISO, plural, toast, weekKey, mondayOf, parseISO, toISO, storage, fmtDuration, num } from './util.js';
import { call, getConfig, setConfig, isConfigured, adminPin, setAdminPin, resetDemo, DEMO_PIN } from './api.js';
import { state, loadCache, refresh, onChange, nextPlan, activePlans, lastSetsFor, pendingCount, flushQueue, deleteSession, savePlans, saveSessions, saveBody, deleteBody, bodyWeightAt, exerciseCatalog, setting, setPref } from './store.js';
import { sessionToText, sessionsToText, parseText, parseBodyText, bodyToText, BODY_LABELS } from './textfmt.js';
import { exStats, exerciseRecords, replayAchievements, sessionSummary, insights, groupVolume, totals, exerciseTrends, groupByExercise, ACH_ICON } from './calc.js';
import { lineChart, bindCharts, hbars, vbars, heatmap } from './charts.js';
import { renderWorkout, getActive, createWorkout, editSession, stopWorkoutTimers } from './workout.js';
import { sheet, confirmSheet, promptSheet } from './ui.js';

const main = $('#main');
const nav = h => (location.hash = h);
let achCache = null;
const achievements = () => (achCache ||= replayAchievements());
onChange(() => { achCache = null; });

/* ================================ Роутер ================================ */

const routes = [
  [/^#\/?$/, home], [/^#\/workout$/, workout], [/^#\/result\/(.+)$/, result],
  [/^#\/history$/, history], [/^#\/session\/(.+)$/, sessionView],
  [/^#\/progress(?:\/(.+))?$/, progress], [/^#\/stats$/, stats], [/^#\/body$/, body],
  [/^#\/settings$/, settings], [/^#\/admin$/, adminPlans], [/^#\/admin\/plan\/(.+)$/, adminPlan],
  [/^#\/setup$/, setup]
];

function route() {
  stopWorkoutTimers();
  const h = location.hash || '#/';
  if (!isConfigured() && h !== '#/setup') return nav('#/setup');
  for (const [re, fn] of routes) {
    const m = h.match(re);
    if (m) {
      const tab = h.split('/')[1] || '';
      document.body.dataset.view = tab || 'home';
      document.querySelectorAll('.tabbar a').forEach(a => a.setAttribute('aria-current', a.dataset.tab === (tab || 'home') ? 'page' : 'false'));
      main.className = 'view-' + (tab || 'home');
      fn(...m.slice(1).map(x => x && decodeURIComponent(x)));
      if (!h.startsWith('#/workout')) window.scrollTo(0, 0);
      return;
    }
  }
  nav('#/');
}
window.addEventListener('hashchange', route);

function syncBadge() {
  const n = pendingCount();
  if (n) return `<button class="banner warn" data-sync>Не отправлено на сервер: ${n} ${plural(n, 'тренировка', 'тренировки', 'тренировок')}. Отправить сейчас</button>`;
  if (state.offline) return `<div class="banner">Нет связи с сервером — показываю сохранённые данные.</div>`;
  return '';
}
function bindSync(root) {
  const b = root.querySelector('[data-sync]');
  if (b) b.onclick = async () => {
    b.disabled = true; b.textContent = 'Отправляю…';
    const ok = await flushQueue(); toast(ok ? 'Всё отправлено' : 'Пока нет связи', ok ? 'ok' : 'warn'); route();
  };
}
const isAdmin = () => !!adminPin();

/* ================================ Главная ================================ */

function home() {
  const active = getActive();
  const last = state.sessions[state.sessions.length - 1];
  const next = nextPlan();
  const today = todayISO();
  const weekN = state.sessions.filter(s => weekKey(s.date) === weekKey(today)).length;
  let body = '';

  if (active) {
    const all = active.exercises.filter(e => !e.skipped).flatMap(e => e.sets), done = all.filter(s => s.done).length;
    body += `<section class="hero live">
      <p class="hero-k">${active.editing ? 'Незаконченная правка' : 'Тренировка идёт'}</p>
      <h1>${esc(active.plan)}</h1>
      <p class="hero-sub">${fmtDateLong(active.date)} — ${done} из ${all.length} подходов</p>
      <button class="btn primary big" data-go="#/workout">Продолжить</button></section>`;
  } else if (next) {
    body += `<section class="hero">
      <p class="hero-k">${fmtDateLong(today)}</p>
      <h1>${esc(next.name)}</h1>
      <ol class="plan-list">${next.items.map(it => {
        const l = lastSetsFor(it.exercise);
        const w = l ? exStats(l.sets).maxW : null;
        return `<li><span>${esc(it.exercise)}</span><b>${it.sets}×${it.reps}${w ? ` <em>${fmt(w)} кг</em>` : ''}</b></li>`;
      }).join('')}</ol>
      <button class="btn primary big" data-start="${next.id}">Начать тренировку</button>
      ${activePlans().length > 1 ? `<button class="link" data-other>Другая тренировка</button>` : ''}
    </section>`;
  } else {
    body += `<section class="hero"><h1>Нет плана тренировок</h1><p class="hero-sub">Добавьте план в режиме администратора: Настройки → Войти как администратор.</p>
      <button class="btn primary" data-go="#/settings">Открыть настройки</button></section>`;
  }

  const facts = [];
  if (last) {
    const d = daysBetween(last.date, today);
    facts.push([d === 0 ? 'сегодня' : d === 1 ? 'вчера' : `${d} ${plural(d, 'день', 'дня', 'дней')} назад`, `последняя — ${last.plan}`]);
  }
  facts.push([`${weekN}`, `${plural(weekN, 'тренировка', 'тренировки', 'тренировок')} на этой неделе`]);
  facts.push([`${state.sessions.length}`, 'всего в журнале']);
  body += `<div class="facts">${facts.map(([a, b]) => `<div><b>${esc(a)}</b><span>${esc(b)}</span></div>`).join('')}</div>`;

  if (last) {
    const ach = (achievements().get(last.id) || []).filter(a => a.kind !== 'new');
    if (ach.length) body += `<section class="block"><h2>Итоги последней тренировки</h2>${achList(ach.slice(0, 4))}
      <button class="link" data-go="#/session/${encodeURIComponent(last.id)}">Подробнее</button></section>`;
  }
  const ins = insights().slice(0, 2);
  if (ins.length) body += `<section class="block"><h2>Выводы</h2>${insightList(ins)}<button class="link" data-go="#/stats">Вся статистика</button></section>`;

  main.innerHTML = `<header class="top"><span class="brand">Журнал зала</span><button class="icon-btn" data-go="#/settings" aria-label="Настройки">${ICON_GEAR}</button></header>${syncBadge()}${body}`;
  bindCommon(main);
  main.querySelectorAll('[data-start]').forEach(b => (b.onclick = () => startPlan(b.dataset.start)));
  const other = main.querySelector('[data-other]');
  if (other) other.onclick = choosePlan;
}

function startPlan(id) {
  const p = state.plans.find(x => x.id === id);
  createWorkout(p); nav('#/workout');
}
function choosePlan() {
  const next = nextPlan();
  sheet({
    title: 'Выбрать тренировку',
    body: `<div class="menu">${state.plans.map(p => `<button class="menu-i" data-p="${p.id}"><b>${esc(p.name)}</b>${p.id === next?.id ? ' — по очереди' : ''}${!p.active ? ' <span class="muted">(не в ротации)</span>' : ''}<small>${p.items.map(i => esc(i.exercise)).join(', ')}</small></button>`).join('')}</div>`,
    onMount: (el, close) => el.querySelectorAll('[data-p]').forEach(b => (b.onclick = () => { close(); startPlan(b.dataset.p); }))
  });
}

function workout() { renderWorkout(main, nav); }

/* ========================== Результат тренировки ========================== */

function result(id) {
  const sm = sessionSummary(id);
  if (!sm) return nav('#/');
  const ach = (achievements().get(id) || []);
  const st = sm.stats;
  const records = ach.filter(a => a.kind === 'record');
  const verdict = records.length ? `${records.length} ${plural(records.length, 'рекорд', 'рекорда', 'рекордов')}` :
    sm.tonDelta > 0.03 ? 'Объём выше прошлого раза' : sm.tonDelta < -0.1 ? 'Лёгкая тренировка' : 'Тренировка в журнале';
  main.innerHTML = `
    <section class="result-head">
      <p class="hero-k">${esc(sm.session.plan)}, ${fmtDateLong(sm.session.date)}</p>
      <h1>${esc(verdict)}</h1>
    </section>
    ${syncBadge()}
    <div class="tiles">
      ${tile('Тоннаж', fmtMass(st.tonnage), sm.tonDelta != null ? delta(sm.tonDelta * 100, '%') + ' к прошлой' : '')}
      ${tile('Подходов', st.sets, `${st.reps} ${plural(st.reps, 'повтор', 'повтора', 'повторов')}`)}
      ${tile('Время', sm.session.duration_min ? fmtDuration(sm.session.duration_min) : '—', '')}
      ${tile('План', sm.completion != null ? Math.round(sm.completion * 100) + '%' : '—', 'выполнено повторов')}
    </div>
    ${ach.length ? `<section class="block"><h2>Достижения</h2>${achList(ach.filter(a => a.kind !== 'new' || ach.length < 4))}</section>` : ''}
    <section class="block"><h2>По упражнениям</h2>${exCompare(sm.perEx)}</section>
    <div class="row-btns pad"><button class="btn ghost" data-text>Текст для тренера</button><button class="btn ghost" data-go="#/session/${encodeURIComponent(id)}">Открыть в истории</button></div>
    <div class="row-btns"><button class="btn primary big" data-go="#/">Готово</button></div>`;
  bindCommon(main);
  main.querySelector('[data-text]').onclick = () => exportOne(id);
}

function exCompare(rows) {
  return `<table class="tbl"><thead><tr><th>Упражнение</th><th>1ПМ</th><th>к прошлой</th></tr></thead><tbody>${rows.map(r => {
    const d = r.cur.e1rm && r.prev?.e1rm ? r.cur.e1rm - r.prev.e1rm : null;
    return `<tr><td>${esc(r.ex)}</td><td>${r.cur.e1rm ? fmt(r.cur.e1rm) : `${r.cur.reps} повт.`}</td><td>${d != null ? delta(d, ' кг') : r.prev ? deltaReps(r.cur.reps - r.prev.reps) : '—'}</td></tr>`;
  }).join('')}</tbody></table>`;
}
const delta = (v, u) => `<span class="dl ${v > 0.05 ? 'up' : v < -0.05 ? 'down' : ''}">${v > 0.05 ? '+' : ''}${fmt(v)}${u}</span>`;
const deltaReps = v => `<span class="dl ${v > 0 ? 'up' : v < 0 ? 'down' : ''}">${v > 0 ? '+' : ''}${v} повт.</span>`;
const tile = (k, v, s) => `<div class="tile"><span>${esc(k)}</span><b>${v}</b>${s ? `<small>${s}</small>` : ''}</div>`;

function achList(list) {
  return `<ul class="ach">${list.map(a => `<li class="a-${a.kind}"><i aria-hidden="true">${ACH_ICON[a.kind]}</i><div><b>${esc(a.title)}</b><span>${esc(a.detail)}</span></div></li>`).join('')}</ul>`;
}
function insightList(list) {
  return `<ul class="ins">${list.map(i => `<li class="t-${i.tone}">${esc(i.text)}</li>`).join('')}</ul>`;
}

/* ================================ История ================================ */

function history() {
  const list = [...state.sessions].reverse();
  const ach = achievements();
  let month = '', out = '';
  for (const s of list) {
    const m = s.date.slice(0, 7);
    if (m !== month) {
      month = m;
      const d = parseISO(s.date);
      out += `<h2 class="month">${d.toLocaleString('ru-RU', { month: 'long', year: 'numeric' })}</h2>`;
    }
    const st = exStats(state.bySession.get(s.id) || []);
    const rec = (ach.get(s.id) || []).filter(a => a.kind === 'record').length;
    out += `<a class="hist" href="#/session/${encodeURIComponent(s.id)}">
      <span class="h-d"><b>${parseISO(s.date).getDate()}</b><small>${parseISO(s.date).toLocaleString('ru-RU', { weekday: 'short' })}</small></span>
      <span class="h-m"><b>${esc(s.plan)}</b><small>${fmtMass(st.tonnage)}, ${st.sets} ${plural(st.sets, 'подход', 'подхода', 'подходов')}${s.duration_min ? ', ' + fmtDuration(s.duration_min) : ''}</small></span>
      <span class="h-r">${rec ? `<em class="rec">${rec} ▲</em>` : ''}${s.rating ? `<em class="rt">${s.rating}/5</em>` : ''}${s.pending ? '<em class="pend">не отправлено</em>' : ''}</span></a>`;
  }
  main.innerHTML = `<header class="top"><h1 class="h1">История</h1><button class="chip" data-import>Импорт</button><button class="chip" data-export ${list.length ? '' : 'disabled'}>Экспорт</button></header>${syncBadge()}
    ${out || '<p class="empty">Здесь появятся сохранённые тренировки. Прошлые записи можно добавить через «Импорт».</p>'}`;
  bindCommon(main);
  main.querySelector('[data-import]').onclick = importSheet;
  main.querySelector('[data-export]').onclick = exportRange;
}

function sessionView(id) {
  const s = state.sessions.find(x => x.id === id);
  if (!s) return nav('#/history');
  const byEx = groupByExercise(state.bySession.get(id) || []);
  const st = exStats(state.bySession.get(id) || []);
  const ach = (achievements().get(id) || []).filter(a => a.kind !== 'new');
  main.innerHTML = `<header class="top"><button class="icon-btn" data-go="#/history" aria-label="Назад">‹</button><h1 class="h1">${esc(s.plan)}</h1><span></span></header>
    <p class="sub">${fmtDateLong(s.date)}${s.duration_min ? ', ' + fmtDuration(s.duration_min) : ''}${s.rating ? `, оценка ${s.rating}/5` : ''}</p>
    ${s.comment ? `<p class="quote">${esc(s.comment)}</p>` : ''}
    <div class="tiles three">${tile('Тоннаж', fmtMass(st.tonnage), '')}${tile('Подходов', st.sets, '')}${tile('Повторов', st.reps, '')}</div>
    ${ach.length ? `<section class="block">${achList(ach)}</section>` : ''}
    ${[...byEx].map(([ex, arr]) => {
      const es = exStats(arr), note = arr.find(x => x.ex_note)?.ex_note;
      return `<section class="block sx"><h3><a href="#/progress/${encodeURIComponent(ex)}">${esc(ex)}</a>${es.e1rm ? `<small>1ПМ ≈ ${fmt(es.e1rm)}</small>` : ''}</h3>
        <div class="sx-sets">${arr.map(x => `<span class="${x.warmup ? 'warm' : ''}${x.target_reps && x.reps < x.target_reps ? ' less' : ''}${x.target_reps && x.reps > x.target_reps ? ' more' : ''}" ${x.set_note ? `title="${esc(x.set_note)}"` : ''}>${x.weight != null ? fmt(x.weight) + '×' : ''}${x.reps}${x.set_note ? '*' : ''}</span>`).join('')}</div>
        ${arr.filter(x => x.set_note).map(x => `<p class="small muted">Подход ${x.set_no}: ${esc(x.set_note)}</p>`).join('')}
        ${note ? `<p class="small">${esc(note)}</p>` : ''}</section>`;
    }).join('')}
    <div class="row-btns pad"><button class="btn primary" data-text>Текст для тренера</button></div>
    <div class="row-btns"><button class="btn ghost" data-edit>Редактировать</button>${isAdmin() ? '<button class="btn ghost danger-t" data-del>Удалить</button>' : ''}</div>`;
  bindCommon(main);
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
      el.querySelector('[data-copy]').onclick = async () => toast((await copyText(ta)) ? 'Скопировано' : 'Не удалось скопировать — выделите текст вручную', 'ok');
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
    body: `<p class="sheet-text">Вставьте одну или несколько тренировок в формате заметок. Вес в скобках — разминка, «N раз» в сноске — сколько повторов сделано.</p>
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
              <span><b>${fmtDateShort(s.date)}.${s.date.slice(0, 4)} — ${esc(s.plan)}</b>
              <small>${ex} ${plural(ex, 'упражнение', 'упражнения', 'упражнений')}, ${s.sets.length} ${plural(s.sets.length, 'подход', 'подхода', 'подходов')}${planNames.has(s.plan) ? '' : ', такого плана нет — сохранится как есть'}</small>
              ${s.existing ? '<em class="st warn">Уже есть в журнале — отметьте, чтобы заменить</em>' : '<em class="st ok">Новая</em>'}</span></label>`;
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
        history();
      }
    }
  });
}

/* ================================== Тело ================================== */

const BODY_EXTRA = ['chest', 'hips', 'arm', 'thigh'];
const KEY_LIFTS = ['Жим лёжа', 'Жим ногами', 'Тяга горизонтального блока', 'Тяга вертикального блока'];

function body() {
  const B = state.body, today = todayISO();
  const width = Math.min(main.clientWidth || 360, 720) - 8;
  const head = `<header class="top"><h1 class="h1">Тело</h1><button class="chip" data-bimport>Импорт</button><button class="chip" data-bexport ${B.length ? '' : 'disabled'}>Экспорт</button></header>`;
  if (!B.length) {
    main.innerHTML = head + `<section class="hero"><h1>Замеров пока нет</h1><p class="hero-sub">Вес и талия раз в пару недель — и здесь появятся графики, темп и сила на килограмм веса.</p>
      <button class="btn primary big" data-badd>Добавить замер</button></section>`;
    bindBody(); return;
  }
  const last = B[B.length - 1];
  const series = k => B.filter(b => b[k] != null);
  const W = series('weight'), Wa = series('waist');
  const change = (arr, k) => arr.length > 1 ? arr[arr.length - 1][k] - arr[arr.length - 2][k] : null;
  const since = (arr, k) => arr.length > 1 ? arr[arr.length - 1][k] - arr[0][k] : null;
  const dSign = (v, u) => v == null ? '' : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmt(Math.abs(v), 2)} ${u}`;
  const ago = daysBetween(last.date, today);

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
    const weeks = Math.max(1, Math.round(xs[n - 1]));
    pace = `Темп за ${weeks} ${plural(weeks, 'неделю', 'недели', 'недель')} (${fmtDate(use[0].date)} — ${fmtDate(use[n - 1].date)}): ${slope >= 0 ? '+' : '−'}${fmt(Math.abs(slope), 2)} кг в неделю, это ${fmt(Math.abs(slope) / my * 100, 2)}% веса тела.`;
  }

  // сила на кг веса тела: лучшая оценка 1ПМ за последние 4 тренировки упражнения
  const rel = KEY_LIFTS.map(ex => {
    const h = exerciseRecords(ex).history.filter(r => r.e1rm);
    if (!h.length) return null;
    const lastBest = h.slice(-4).reduce((a, r) => (r.e1rm > a.e1rm ? r : a));
    const firstBw = bodyWeightAt(h[0].date), bw = bodyWeightAt(lastBest.date);
    const firstAfterBody = h.find(r => r.date >= W[0].date) || h[0];
    const r0 = firstAfterBody.e1rm / bodyWeightAt(firstAfterBody.date);
    return { ex, e1rm: lastBest.e1rm, bw, ratio: lastBest.e1rm / bw, r0, from: firstAfterBody.date };
  }).filter(Boolean);

  const chartW = lineChart([{ name: 'Вес', cls: 's1', points: W.map(b => ({ date: b.date, y: b.weight, note: b.note })) }], { width, unit: 'кг' });
  const chartWa = Wa.length ? lineChart([{ name: 'Талия', cls: 's1', points: Wa.map(b => ({ date: b.date, y: b.waist })) }], { width, unit: 'см', height: 160 }) : '';
  const extra = BODY_EXTRA.filter(k => series(k).length);

  main.innerHTML = head + `
    <div class="tiles">
      ${tile('Вес', fmt(last.weight ?? W[W.length - 1]?.weight, 2) + ' кг', [dSign(change(W, 'weight'), 'кг') && dSign(change(W, 'weight'), 'кг') + ' к прошлому', dSign(since(W, 'weight'), 'кг') && dSign(since(W, 'weight'), 'кг') + ' с ' + fmtDate(W[0].date)].filter(Boolean).join('<br>'))}
      ${tile('Талия', Wa.length ? fmt(Wa[Wa.length - 1].waist, 1) + ' см' : '—', Wa.length > 1 ? `${dSign(since(Wa, 'waist'), 'см')} с ${fmtDate(Wa[0].date)}` : '')}
      ${tile('Последний замер', ago === 0 ? 'сегодня' : `${ago} ${plural(ago, 'день', 'дня', 'дней')}`, fmtDate(last.date))}
      ${tile('Замеров', B.length, `${B.filter(b => b.photos).length} с фото`)}
    </div>
    <div class="row-btns pad-b"><button class="btn primary big" data-badd>Добавить замер</button></div>
    <section class="block"><h2>Вес</h2>${chartW}${pace ? `<p class="note">${esc(pace)}</p>` : ''}</section>
    ${chartWa ? `<section class="block"><h2>Талия</h2>${chartWa}</section>` : ''}
    ${extra.map(k => `<section class="block"><h2>${BODY_LABELS[k][0]}</h2>${lineChart([{ name: BODY_LABELS[k][0], cls: 's1', points: series(k).map(b => ({ date: b.date, y: b[k] })) }], { width, unit: 'см', height: 160 })}</section>`).join('')}
    ${rel.length ? `<section class="block"><h2>Сила на килограмм веса</h2>
      <table class="tbl"><thead><tr><th>Упражнение</th><th>1ПМ</th><th>× вес</th></tr></thead><tbody>
      ${rel.map(r => `<tr><td><a href="#/progress/${encodeURIComponent(r.ex)}">${esc(r.ex)}</a></td><td>${fmt(r.e1rm)}</td><td>${fmt(r.ratio, 2)} ${delta(r.ratio - r.r0, '')}</td></tr>`).join('')}
      </tbody></table>
      <p class="note">Лучшая оценка 1ПМ за последние 4 тренировки, делённая на вес тела по ближайшему замеру. В скобках — изменение с ${fmtDate(rel[0].from)}: если вес растёт, а это число тоже растёт, сила прибавляет быстрее массы.</p></section>` : ''}
    <section class="block"><h2>Все замеры</h2>
      <div class="blist">${[...B].reverse().map(b => `<button class="brow" data-bid="${esc(b.id)}">
        <span class="b-d">${fmtDateShort(b.date)}<small>${b.date.slice(0, 4)}</small></span>
        <span class="b-v"><b>${b.weight != null ? fmt(b.weight, 2) + ' кг' : '—'}</b>${[b.waist != null && `талия ${fmt(b.waist)}`, ...BODY_EXTRA.filter(k => b[k] != null).map(k => `${BODY_LABELS[k][0].toLowerCase()} ${fmt(b[k])}`)].filter(Boolean).join(', ')}${b.note ? `<small>${esc(b.note)}</small>` : ''}</span>
        ${b.photos ? '<em class="ph">фото</em>' : ''}</button>`).join('')}</div></section>`;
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
  const stepper = (k, step, label, unit) => `<div class="bf"><span>${label}, ${unit}</span><div class="stp"><button type="button" data-st="${k}" data-d="-${step}" aria-label="Меньше">−</button><input class="val" id="bf-${k}" inputmode="decimal" value="${e[k] != null ? fmt(e[k], 2) : ''}" placeholder="—"><button type="button" data-st="${k}" data-d="${step}" aria-label="Больше">+</button></div></div>`;
  sheet({
    title: entry ? 'Замер' : 'Новый замер',
    body: `<label class="field"><span>Дата</span><input type="date" id="bf-date" value="${e.date}"></label>
      <p class="small warn-t" data-dup hidden>За эту дату уже есть замер — он будет заменён.</p>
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
          await saveBody(list); close(); toast('Замер сохранён', 'ok'); body();
        } catch (err) { toast(err.code === 'network' ? 'Нет связи — замер не сохранён, попробуйте ещё раз' : err.message, 'err'); q('[data-bsave]').disabled = false; }
      };
      const del = q('[data-bdel]');
      if (del) del.onclick = async () => {
        close();
        if (!(await confirmSheet('Удалить замер?', `Замер от ${fmtDateLong(entry.date)}.`, 'Удалить', true))) return;
        try { await deleteBody(entry.id); toast('Удалено', 'ok'); body(); } catch (err) { toast(err.message, 'err'); }
      };
    }
  });
}

function bodyImport() {
  let parsed = null;
  sheet({
    title: 'Импорт замеров',
    body: `<p class="sheet-text">Каждый замер — с новой строки через пустую строку: дата, вес в кг, талия и другие замеры в см. Диапазон «77–77,1 кг» сохранится как среднее.</p>
      <textarea class="txt-out" id="bi-text" rows="8" placeholder="Нюдсы (11.07.26). 77,4 кг. Талия 86 см"></textarea>
      <div class="row-btns"><button class="btn primary" data-parse>Разобрать</button></div><div data-preview></div>`,
    onMount: (el, close) => {
      const pv = el.querySelector('[data-preview]');
      el.querySelector('[data-parse]').onclick = () => {
        parsed = parseBodyText(el.querySelector('#bi-text').value);
        parsed.entries.forEach(e => { e.existing = state.body.find(b => b.date === e.date); e.pick = !e.existing; });
        pv.innerHTML = `${parsed.errors.length ? `<div class="im-err"><b>Не разобрано</b>${parsed.errors.map(x => `<p>${esc(x)}</p>`).join('')}</div>` : ''}
          <div class="im-list">${parsed.entries.map((e, i) => `<label class="im-row"><input type="checkbox" data-i="${i}" ${e.pick ? 'checked' : ''}>
            <span><b>${fmtDateShort(e.date)}.${e.date.slice(0, 4)} — ${e.weight != null ? fmt(e.weight, 2) + ' кг' : 'без веса'}${e.waist != null ? `, талия ${fmt(e.waist)} см` : ''}</b>
            ${e.note ? `<small>${esc(e.note)}</small>` : ''}
            ${e.existing ? '<em class="st warn">Уже есть за эту дату — отметьте, чтобы заменить</em>' : '<em class="st ok">Новый</em>'}</span></label>`).join('')}</div>
          ${parsed.entries.length ? '<div class="row-btns"><button class="btn primary big" data-save></button></div>' : ''}`;
        const btn = pv.querySelector('[data-save]');
        if (!btn) return;
        const label = () => { const n = parsed.entries.filter(e => e.pick).length; btn.textContent = n ? `Сохранить ${n} ${plural(n, 'замер', 'замера', 'замеров')}` : 'Ничего не выбрано'; btn.disabled = !n; };
        pv.querySelectorAll('[data-i]').forEach(c => (c.onchange = () => { parsed.entries[+c.dataset.i].pick = c.checked; label(); }));
        label();
        btn.onclick = async () => {
          const list = parsed.entries.filter(e => e.pick).map(({ existing, pick, ...e }) => ({ ...e, id: existing?.id || 'b' + e.date.replace(/-/g, '') }));
          btn.disabled = true;
          try { await saveBody(list); close(); toast(`Сохранено: ${list.length}`, 'ok'); body(); }
          catch (err) { toast(err.message, 'err'); btn.disabled = false; }
        };
      };
    }
  });
}

/* ================================ Прогресс ================================ */

function progress(exName) {
  const cat = exerciseCatalog().filter(c => state.sets.some(x => x.exercise === c.exercise));
  if (!cat.length) { main.innerHTML = '<header class="top"><h1 class="h1">Прогресс</h1></header><p class="empty">Сделайте первую тренировку — здесь появятся графики.</p>'; return; }
  const ex = exName && cat.some(c => c.exercise === exName) ? exName : (storage('gt_last_ex') && cat.some(c => c.exercise === storage('gt_last_ex')) ? storage('gt_last_ex') : cat[0].exercise);
  storage('gt_last_ex', ex);
  const groups = [...new Set(cat.map(c => c.group))];
  const R = exerciseRecords(ex);
  const H = R.history;
  const weighted = H.some(h => h.maxW);
  const width = Math.min(main.clientWidth || 360, 720) - 8;
  const trend = exerciseTrends().find(t => t.ex === ex);

  const e1 = H.filter(h => h.e1rm);
  let bestRun = 0;
  const e1pts = e1.map(h => { const mark = h.e1rm > bestRun + 0.05; if (mark) bestRun = h.e1rm; return { date: h.date, y: h.e1rm, mark, note: h.sets.map(x => (x.weight != null ? fmt(x.weight) + '×' : '') + x.reps).join(' ') }; });
  const chart1 = weighted ? lineChart([
    { name: 'Оценка 1ПМ', cls: 's1', points: e1pts },
    { name: 'Макс. вес', cls: 's2', points: H.filter(h => h.maxW).map(h => ({ date: h.date, y: h.maxW })) }
  ], { width }) : lineChart([{ name: 'Повторов за тренировку', cls: 's1', points: H.map(h => ({ date: h.date, y: h.reps })) }], { width, unit: 'повт.' });
  const tonBars = vbars(H.slice(-14).map(h => ({ label: fmtDateShort(h.date), value: weighted ? h.tonnage : h.reps, title: fmtDate(h.date), hi: h === R.tonnage })), { width, unit: weighted ? ' кг' : ' повт.' });

  main.innerHTML = `<header class="top"><h1 class="h1">Прогресс</h1></header>
    <label class="field sel"><span class="vh">Упражнение</span><select data-ex>${groups.map(g => `<optgroup label="${esc(g)}">${cat.filter(c => c.group === g).map(c => `<option ${c.exercise === ex ? 'selected' : ''}>${esc(c.exercise)}</option>`).join('')}</optgroup>`).join('')}</select></label>
    <div class="tiles">
      ${weighted ? tile('Лучшая оценка 1ПМ', R.e1rm ? fmt(R.e1rm.e1rm) + ' кг' : '—', R.e1rm ? fmtDate(R.e1rm.date) : '') : tile('Макс. повторов', R.maxReps, 'в подходе')}
      ${weighted ? tile('Макс. вес', R.maxW ? fmt(R.maxW.maxW) + ' кг' : '—', R.maxW ? fmtDate(R.maxW.date) : '') : ''}
      ${weighted ? tile('Лучший объём', R.tonnage ? fmtMass(R.tonnage.tonnage) : '—', R.tonnage ? fmtDate(R.tonnage.date) : '') : ''}
      ${tile('Тренировок', H.length, trend && trend.pctMonth ? `${trend.pctMonth > 0 ? '+' : ''}${fmt(trend.pctMonth, 1)}% 1ПМ в месяц` : '')}
    </div>
    <section class="block"><h2>${weighted ? 'Сила' : 'Повторы'}</h2>${chart1}
      ${weighted ? '<p class="note">Оценка 1ПМ — расчётный максимум на один повтор по формуле Эпли: вес × (1 + повторы ÷ 30). Считается по лучшему подходу до 12 повторов, разминка не учитывается. Крупные точки — новые рекорды.</p>' : ''}</section>
    <section class="block"><h2>${weighted ? 'Тоннаж за тренировку' : 'Повторы за тренировку'}</h2>${tonBars}</section>
    <section class="block"><h2>Все подходы</h2>
      <table class="tbl"><thead><tr><th>Дата</th><th>Подходы</th><th>${weighted ? '1ПМ' : 'Σ'}</th></tr></thead><tbody>
      ${[...H].reverse().map(h => `<tr><td><a href="#/session/${encodeURIComponent(h.session.id)}">${fmtDateShort(h.date)}</a></td><td class="sets-c">${h.sets.map(x => `<span class="${x.warmup ? 'warm' : ''}">${x.weight != null ? fmt(x.weight) + '×' : ''}${x.reps}</span>`).join(' ')}</td><td>${weighted ? (h.e1rm ? fmt(h.e1rm) : '—') : h.reps}</td></tr>`).join('')}
      </tbody></table></section>`;
  main.querySelector('[data-ex]').onchange = e => nav('#/progress/' + encodeURIComponent(e.target.value));
  bindCharts(main); bindCommon(main);
}

/* ================================ Статистика ================================ */

function stats() {
  const T = totals();
  const today = todayISO();
  const width = Math.min(main.clientWidth || 360, 720) - 8;
  const ach = achievements();

  const days = new Map();
  for (const s of state.sessions) {
    const st = exStats(state.bySession.get(s.id) || []);
    days.set(s.date, { level: st.tonnage > 6000 ? 3 : st.tonnage > 3000 ? 2 : 1, title: `${s.plan}, ${fmtMass(st.tonnage)}` });
  }
  const weeks = [];
  for (let k = 11; k >= 0; k--) {
    const d = parseISO(mondayOf(today)); d.setDate(d.getDate() - k * 7);
    const key = weekKey(toISO(d));
    weeks.push({ label: fmtDateShort(toISO(d)), value: state.sessions.filter(s => weekKey(s.date) === key).length, title: 'Неделя с ' + fmtDate(toISO(d)), hi: k === 0 });
  }
  const tonWeeks = weeks.map((w, idx) => {
    const d = parseISO(mondayOf(today)); d.setDate(d.getDate() - (11 - idx) * 7);
    const key = weekKey(toISO(d));
    const ton = state.sessions.filter(s => weekKey(s.date) === key).reduce((a, s) => a + exStats(state.bySession.get(s.id) || []).tonnage, 0);
    return { label: w.label, value: Math.round(ton / 100) / 10, title: w.title, hi: idx === 11 };
  });
  const vol = Object.entries(groupVolume(9)).map(([g, v]) => ({ label: g, value: v })).sort((a, b) => b.value - a.value);

  const allAch = [...ach].flatMap(([sid, list]) => list.map(a => ({ ...a, sid, date: state.sessions.find(s => s.id === sid)?.date })));
  const recCount = allAch.filter(a => a.kind === 'record').length;
  const badges = allAch.filter(a => a.kind === 'milestone' || a.kind === 'streak').reverse();
  const recentRec = allAch.filter(a => a.kind === 'record').reverse().slice(0, 8);

  const trends = exerciseTrends().sort((a, b) => b.lastBest - a.lastBest);

  main.innerHTML = `<header class="top"><h1 class="h1">Статистика</h1></header>
    <div class="tiles">
      ${tile('Тренировок', T.sessions, T.first ? 'с ' + fmtDate(T.first) : '')}
      ${tile('Поднято', fmtMass(T.ton), 'суммарный тоннаж')}
      ${tile('Повторов', T.reps.toLocaleString('ru-RU'), '')}
      ${tile('Рекордов', recCount, 'за всё время')}
    </div>
    <section class="block"><h2>Выводы</h2>${insightList(insights()) || ''}</section>
    <section class="block"><h2>Календарь</h2>${heatmap(days, 18)}</section>
    <section class="block"><h2>Тренировок в неделю</h2>${vbars(weeks, { width, height: 120 })}</section>
    <section class="block"><h2>Тоннаж по неделям, т</h2>${vbars(tonWeeks, { width, height: 130 })}</section>
    <section class="block"><h2>Рабочие подходы по группам за 9 тренировок</h2>${hbars(vol)}</section>
    <section class="block"><h2>Рекорды по упражнениям</h2>
      <table class="tbl"><thead><tr><th>Упражнение</th><th>1ПМ</th><th>в месяц</th></tr></thead><tbody>
      ${trends.map(t => `<tr><td><a href="#/progress/${encodeURIComponent(t.ex)}">${esc(t.ex)}</a></td><td>${fmt(t.lastBest)}</td><td>${t.pctMonth ? delta(t.pctMonth, '%') : '—'}</td></tr>`).join('')}
      </tbody></table></section>
    <section class="block"><h2>Последние рекорды</h2>${recentRec.length ? achList(recentRec.map(a => ({ ...a, detail: `${fmtDate(a.date)} — ${a.detail}` }))) : '<p class="muted small">Пока нет.</p>'}</section>
    <section class="block"><h2>Ачивки</h2>${badges.length ? `<div class="badges">${badges.map(b => `<div class="badge b-${b.kind}"><b>${esc(b.title)}</b><span>${esc(b.detail)}</span><small>${fmtDate(b.date)}</small></div>`).join('')}</div>` : '<p class="muted small">Пока нет.</p>'}</section>`;
  bindCommon(main);
}

/* =============================== Настройки =============================== */

function settings() {
  const cfg = getConfig();
  const theme = setting('theme', 'auto');
  const rest = setting('rest_timer', '1') === '1';
  main.innerHTML = `<header class="top"><button class="icon-btn" data-go="#/" aria-label="Назад">‹</button><h1 class="h1">Настройки</h1><span></span></header>
    ${syncBadge()}
    <section class="block"><h2>Подключение</h2>
      <p class="small">${cfg.demo ? 'Демо-режим: данные хранятся только в этом браузере.' : `Google Таблица подключена.`}</p>
      <p class="small muted">${state.syncedAt ? 'Синхронизировано: ' + new Date(state.syncedAt).toLocaleString('ru-RU') : 'Ещё не синхронизировано'}</p>
      <div class="row-btns"><button class="btn ghost" data-refresh>Обновить данные</button><button class="btn ghost" data-go="#/setup">Сменить подключение</button></div>
    </section>
    <section class="block"><h2>Оформление</h2>
      <div class="skins" role="radiogroup" aria-label="Оформление">
        ${[['classic', 'Классика', 'Светлые карточки, цвета блинов'], ['premium', 'Премиум', 'Графит и шампанское, крупные цифры']].map(([k, t, d]) => `
        <button class="skin-opt${setting('skin', 'classic') === k ? ' on' : ''}" role="radio" aria-checked="${setting('skin', 'classic') === k}" data-skin="${k}">
          <span class="skin-pv sk-${k}"><i></i><i></i><i></i></span><b>${t}</b><small>${d}</small></button>`).join('')}
      </div>
    </section>
    <section class="block"><h2>На этом устройстве</h2>
      <label class="toggle"><input type="checkbox" data-rest ${rest ? 'checked' : ''}><span>Таймер отдыха после подхода</span></label>
      <label class="field"><span>Тема</span><select data-theme>
        <option value="auto" ${theme === 'auto' ? 'selected' : ''}>Как в системе</option>
        <option value="light" ${theme === 'light' ? 'selected' : ''}>Светлая</option>
        <option value="dark" ${theme === 'dark' ? 'selected' : ''}>Тёмная</option></select></label>
      <button class="btn ghost" data-export>Скачать историю (CSV)</button>
    </section>
    <section class="block"><h2>Администратор</h2>
      ${isAdmin() ? `<p class="small">Режим администратора включён на время сессии.</p>
        <div class="row-btns"><button class="btn primary" data-go="#/admin">Планы тренировок</button><button class="btn ghost" data-logout>Выйти</button></div>
        <p class="small muted">В истории появится кнопка «Удалить» у тренировок.</p>`
      : `<p class="small muted">Изменение планов и удаление тренировок.</p><button class="btn ghost" data-login>Войти как администратор</button>`}
    </section>
    ${cfg.demo ? `<section class="block"><h2>Демо</h2><p class="small muted">PIN администратора в демо: ${DEMO_PIN}</p><button class="btn ghost danger-t" data-resetdemo>Сбросить демо-данные</button></section>` : ''}`;
  bindCommon(main);
  const q = s => main.querySelector(s);
  q('[data-refresh]').onclick = async () => { try { await refresh(); toast('Данные обновлены', 'ok'); settings(); } catch (e) { toast(e.message, 'err'); } };
  q('[data-rest]').onchange = e => setPref('rest_timer', e.target.checked ? '1' : '0');
  q('[data-theme]').onchange = e => { setPref('theme', e.target.value); applyTheme(); };
  main.querySelectorAll('[data-skin]').forEach(b => (b.onclick = () => { setPref('skin', b.dataset.skin); applyTheme(); settings(); }));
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

function adminPlans() {
  if (!requireAdmin()) return;
  if (!draft) cloneDraft();
  const dirty = JSON.stringify(draft) !== JSON.stringify(state.plans);
  main.innerHTML = `<header class="top"><button class="icon-btn" data-back aria-label="Назад">‹</button><h1 class="h1">Планы</h1><span></span></header>
    <p class="sub">Тренировки «в ротации» идут по кругу в этом порядке. Следующая по очереди: <b>${esc(nextPlan()?.name || '—')}</b>.</p>
    <div class="plans">${draft.map((p, i) => `<div class="pl${p.active ? '' : ' off'}" data-i="${i}">
      <div class="pl-ord"><button class="icon-btn sm" data-a="up" ${i === 0 ? 'disabled' : ''} aria-label="Выше">▲</button><button class="icon-btn sm" data-a="down" ${i === draft.length - 1 ? 'disabled' : ''} aria-label="Ниже">▼</button></div>
      <a class="pl-main" href="#/admin/plan/${encodeURIComponent(p.id)}"><b>${esc(p.name)}</b><small>${p.items.length} ${plural(p.items.length, 'упражнение', 'упражнения', 'упражнений')}${p.active ? '' : ', не в ротации'}</small></a>
      <label class="sw" title="В ротации"><input type="checkbox" data-a="active" ${p.active ? 'checked' : ''} aria-label="В ротации"><span></span></label>
    </div>`).join('')}</div>
    <div class="row-btns pad"><button class="btn ghost" data-add>Новый план</button></div>
    <div class="savebar${dirty ? ' show' : ''}"><span>Есть несохранённые изменения</span><button class="btn ghost" data-undo>Отменить</button><button class="btn primary" data-save>Сохранить</button></div>`;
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
  main.innerHTML = `<header class="top"><button class="icon-btn" data-go="#/admin" aria-label="К списку планов">‹</button><h1 class="h1">${esc(p.name)}</h1><button class="icon-btn" data-menu aria-label="Действия с планом">⋯</button></header>
    <datalist id="exnames">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    <div class="items">${p.items.map((it, j) => `<div class="it" data-j="${j}">
      <div class="it-h"><span class="ex-n">${j + 1}</span>
        <input class="it-name" data-f="exercise" list="exnames" value="${esc(it.exercise)}" placeholder="Упражнение" aria-label="Название упражнения">
        <button class="icon-btn sm" data-a="up" ${j === 0 ? 'disabled' : ''} aria-label="Выше">▲</button>
        <button class="icon-btn sm" data-a="down" ${j === p.items.length - 1 ? 'disabled' : ''} aria-label="Ниже">▼</button>
        <button class="icon-btn sm danger-t" data-a="del" aria-label="Удалить">✕</button></div>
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
    <div class="savebar${dirty ? ' show' : ''}"><span>Есть несохранённые изменения</span><button class="btn ghost" data-undo>Отменить</button><button class="btn primary" data-save>Сохранить</button></div>`;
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
    <h1>Журнал зала</h1>
    <p>Тренировки хранятся в вашей Google Таблице. Вставьте адрес веб-приложения Apps Script и токен из журнала выполнения функции <code>setup</code>.</p>
    <label class="field"><span>Адрес веб-приложения</span><input data-url value="${esc(cfg.url || '')}" placeholder="https://script.google.com/macros/s/…/exec" autocomplete="off" inputmode="url"></label>
    <label class="field"><span>Токен</span><input data-token value="${esc(cfg.token || '')}" autocomplete="off"></label>
    <button class="btn primary big" data-connect>Подключить</button>
    <p class="or">или</p>
    <button class="btn ghost" data-demo>Посмотреть демо на моей истории</button>
    <p class="small muted">Демо работает без сервера: данные сохраняются только в этом браузере.</p>
  </section>`;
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
    setConfig({ demo: true }); storage('gt_cache', null);
    await refresh(); nav('#/');
  };
}

/* ================================ Общее ================================ */

function bindCommon(root) {
  root.querySelectorAll('[data-go]').forEach(b => (b.onclick = () => nav(b.dataset.go)));
  bindSync(root);
}

const PREMIUM_FONTS = 'https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&family=Unbounded:wght@400;500;600&display=swap';

function applyTheme() {
  const root = document.documentElement;
  const t = setting('theme', 'auto');
  if (t === 'auto') root.removeAttribute('data-theme'); else root.dataset.theme = t;
  const skin = setting('skin', 'classic');
  if (skin === 'premium') {
    root.dataset.skin = 'premium';
    if (!document.getElementById('premium-fonts')) {
      const l = document.createElement('link'); l.id = 'premium-fonts'; l.rel = 'stylesheet'; l.href = PREMIUM_FONTS;
      document.head.appendChild(l);
    }
  } else root.removeAttribute('data-skin');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(document.body).backgroundColor || '#1f4fa8';
}

const ICON_GEAR = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';

async function init() {
  applyTheme();
  if (!isConfigured()) return route();
  const cached = loadCache();
  if (cached) route();
  else main.innerHTML = '<p class="loading">Загружаю журнал…</p>';
  try { await refresh(); } catch (e) {
    if (!cached) {
      main.innerHTML = `<section class="setup"><h1>Не удалось загрузить</h1><p>${esc(e.message)}</p>
        <div class="row-btns"><button class="btn primary" data-retry>Повторить</button><button class="btn ghost" data-go="#/setup">Проверить подключение</button></div></section>`;
      main.querySelector('[data-retry]').onclick = init; bindCommon(main);
      return;
    }
  }
  if (!cached) route();
  else if (!location.hash.startsWith('#/workout') && !location.hash.startsWith('#/admin') && !document.querySelector('.sheet-wrap')) route();
}

window.addEventListener('online', () => flushQueue().then(ok => ok && toast('Синхронизировано', 'ok')));
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
init();
