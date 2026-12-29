// Экран итогов тренировки и карта мышц (её же показывают другие экраны).
import { esc, fmt, fmtMass, fmtDate, fmtDateLong, plural } from './util.js';
import { sessionSummary } from './calc.js';
import { state } from './store.js';
import { muscleLoad, bodyMap, bindBodyMap, miniMap, exerciseZones, ZONES, loadLabel } from './muscles.js';
import { planClass } from './plates.js';
import { shareSession } from './share.js';

const pl = (n, a, b, c) => `${fmt(n, 0)} ${plural(n, a, b, c)}`;
const setsWord = n => pl(n, 'подход', 'подхода', 'подходов');
/** «19 октября» без дня недели, с неразрывным пробелом. */
export const dayMonth = s => fmtDateLong(s).split(',')[0].replace(' ', '\u00a0');

/* ============================ Карта мышц ============================ */

const SHOWN = 6;
const SHARE_OF = k => (k === 1 ? 'полностью' : k === 0.5 ? 'наполовину' : k === 0.25 ? 'на четверть' : `с долей ${fmt(k, 2)}`);

/** Рабочие подходы, которые не попали на схему: незнакомое упражнение без группы, кардио. */
function offMap(sets) {
  const m = new Map();
  for (const s of sets) if (!s.warmup && !Object.keys(exerciseZones(s.exercise, s.group)).length) m.set(s.exercise, (m.get(s.exercise) || 0) + 1);
  return [...m.keys()];
}

function rowHTML(r, max, hidden) {
  const main = (r.main / max) * 100, help = ((r.sets - r.main) / max) * 100;
  return `<li${hidden ? ' hidden data-extra' : ''}><button type="button" class="mc-row" data-zone="${r.zone}" aria-label="${esc(`${r.name}, ${loadLabel(r)}. Показать упражнения`)}">
    <span class="mc-name">${esc(r.name)}</span>
    <span class="mc-bar" aria-hidden="true">${main > 0 ? `<i class="m" style="width:${main.toFixed(1)}%"></i>` : ''}${help > 0 ? `<i class="h" style="width:${help.toFixed(1)}%"></i>` : ''}</span>
    <span class="mc-num">${loadLabel(r)}</span></button></li>`;
}

/**
 * Тёмная панель: тело спереди и сзади и список мышц. Подключить нажатия — bindMuscleCard(root, sets).
 * planName задаёт цвет; без него цвет берётся у родителя (--heat).
 */
export function muscleCard(sets, { planName, animate = false, title = 'Какие мышцы работали' } = {}) {
  const load = muscleLoad(sets), off = offMap(sets), max = load[0]?.sets || 1;
  const extra = load.length > SHOWN + 1 ? load.length - SHOWN : 0;
  const names = off.map(esc).join(', ');
  const empty = !sets.length ? 'В этой тренировке нет подходов.'
    : off.length ? `Схема остаётся пустой: для этих упражнений мышцы не размечены (${names}).`
      : 'Рабочих подходов нет, только разминка. Она на схеме не отмечается.';
  return `<section class="mc${planName ? ' ' + planClass(planName) : ''}${load.length ? '' : ' mc-empty'}" data-mc>
    <h2>${esc(title)}</h2>
    <div class="mc-g">
      <div class="mc-map">${bodyMap(load, { interactive: !!load.length, animate })}</div>
      ${load.length ? `<div class="mc-side">
        <div class="mc-all">
          <p class="mc-key"><span class="m">целевая</span><span class="h">помогает</span><b>условные подходы</b></p>
          <ul class="mc-list">${load.map((r, i) => rowHTML(r, max, extra && i >= SHOWN)).join('')}</ul>
          ${extra ? `<button type="button" class="mc-more" data-more>Показать ещё ${pl(extra, 'мышцу', 'мышцы', 'мышц')}</button>` : ''}
        </div>
        <div class="mc-one" data-one hidden></div>
      </div>` : `<p class="mc-none">${empty}</p>`}
    </div>
    ${load.length ? `<p class="mc-note">Подход засчитывается целевой мышце целиком, помогающей наполовину или на четверть. Числа округлены. Это оценка по типу упражнений, а\u00a0не\u00a0измерение.${off.length ? ` На схему не попали: ${names}.` : ''}</p>` : ''}
  </section>`;
}

function oneHTML(zone, r) {
  const head = `<button type="button" class="mc-back" data-back><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>Все мышцы</button><h3>${esc(ZONES[zone].name)}</h3>`;
  if (!r) return head + '<p>Здесь без нагрузки.</p>';
  const help = r.ex.filter(e => e.k < 1).reduce((a, e) => a + e.sets, 0);
  const role = [r.main && `${setsWord(r.main)} как целевая мышца`, help && `${r.main ? fmt(help, 0) : setsWord(help)} как помогающая`].filter(Boolean).join(', ') + '.';
  return `${head}<p>${role}</p><ul>${r.ex.map(e => `<li><span>${esc(e.exercise)}</span><b>${setsWord(e.sets)}</b><small>считаем ${SHARE_OF(e.k)}</small></li>`).join('')}</ul>`;
}

/** Нажатие на мышцу на схеме или в списке: выделяет её и показывает упражнения. Возвращает { select(zone|null) }. */
export function bindMuscleCard(root, sets) {
  const el = root.matches?.('[data-mc]') ? root : root.querySelector('[data-mc]');
  if (!el || el.classList.contains('mc-empty')) return { select() {} };
  const by = new Map(muscleLoad(sets).map(r => [r.zone, r]));
  const all = el.querySelector('.mc-all'), one = el.querySelector('[data-one]'), pic = el.querySelector('.mc-map');
  let from = null;                                                  // строка списка, с которой пришли: вернуть на неё фокус
  const map = bindBodyMap(el, z => {
    all.hidden = !!z; one.hidden = !z;
    if (!z) { if (from) from.focus({ preventScroll: true }); from = null; return; }
    one.innerHTML = oneHTML(z, by.get(z));
    one.querySelector('[data-back]').onclick = () => map.select(null);
    if (from) one.querySelector('[data-back]').focus({ preventScroll: true });
  });
  all.addEventListener('click', e => {
    const row = e.target.closest('[data-zone]');
    if (row) {
      from = row; map.select(row.dataset.zone);
      // список длиннее экрана: возвращаем схему в кадр, чтобы было видно, где эта мышца
      if (pic.getBoundingClientRect().top < 0) pic.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
    if (e.target.closest('[data-more]')) {
      const first = el.querySelector('[data-extra]');
      el.querySelectorAll('[data-extra]').forEach(li => { li.hidden = false; });
      e.target.remove(); first?.querySelector('button').focus({ preventScroll: true });
    }
  });
  return map;
}

/* ========================= Итоги тренировки ========================= */

/** Вердикт тренировки: строки для крупной надписи. */
export function verdictLines(sm, ach) {
  const n = ach.filter(a => a.kind === 'record').length;
  if (n) return [`${n} ${plural(n, 'рекорд', 'рекорда', 'рекордов')}`];
  if (sm.tonDelta > 0.03) return ['Объём выше', 'прошлого раза'];
  if (sm.tonDelta < -0.1) return ['Лёгкая', 'тренировка'];
  return ['Тренировка', 'в журнале'];
}

/** Рекорды по упражнениям: [{ ex, items: [{ title, value, was }] }]. Тексты берём из calc.js, где они и считаются. */
export function recordsByExercise(ach) {
  const m = new Map();
  for (const a of ach) {
    if (a.kind !== 'record') continue;
    const d = a.detail.startsWith(a.ex + ': ') ? a.detail.slice(a.ex.length + 2) : a.detail;
    const grew = d.match(/^(.+?) → (.+?) кг$/), was = d.match(/^(.+) \(было (.+)\)$/);
    if (!m.has(a.ex)) m.set(a.ex, []);
    m.get(a.ex).push(grew ? { title: a.title, value: grew[2] + ' кг', was: grew[1] } : was ? { title: a.title, value: was[1], was: was[2] } : { title: a.title, value: d, was: '' });
  }
  return [...m].map(([ex, items]) => ({ ex, items }));
}

/** Число со знаком и настоящим минусом; почти ноль — «0». */
export function signed(v, digits = 1) {
  const r = Math.round(v * 10 ** digits) / 10 ** digits;
  return r > 0 ? '+' + fmt(r, digits) : r < 0 ? '−' + fmt(-r, digits) : '0';
}
const deltaTag = (v, unit) => (signed(v) === '0' ? '<span class="rs-d">без изменений</span>' : `<span class="rs-d ${v > 0 ? 'up' : 'down'}">${signed(v)} ${unit}</span>`);

/** Сравнение объёма с прошлой такой же тренировкой. Без весов сравниваем повторы. */
function volumeHTML(sm, sets) {
  const st = sm.stats, reps = !st.tonnage, d0 = dayMonth(sm.session.date);
  const now = reps ? st.reps : st.tonnage, old = sm.prevStats ? (reps ? sm.prevStats.reps : sm.prevStats.tonnage) : 0;
  const show = v => (reps ? pl(v, 'повтор', 'повтора', 'повторов') : fmtMass(v));
  const big = show(now).match(/^(.*?)\s(\D+)$/) || [0, now, ''];
  let text, bars = '';
  if (!sm.prev) text = `Первая «${esc(sm.session.plan)}» в журнале. Следующую можно будет сравнить с этой.`;
  else if (!old) text = `В прошлый раз, ${dayMonth(sm.prev.date)}, веса не записаны, сравнить не с чем.`;
  else {
    const d = Math.round(now - old), pct = (d / old) * 100, when = dayMonth(sm.prev.date), abs = reps ? show(Math.abs(d)) : `${fmt(Math.abs(d), 0)} кг`;
    text = !d ? `Столько же, сколько ${when}.`
      : Math.abs(pct) < 1 ? `Почти как ${when}: на ${abs} ${d > 0 ? 'больше' : 'меньше'}.`
        : `На ${abs} (${fmt(Math.abs(pct), 0)}\u00a0%) ${d > 0 ? 'больше' : 'меньше'}, чем ${when}.`;
    const max = Math.max(now, old), bar = (label, v, cls) => `<div class="rs-cmp ${cls}"><span>${label}</span><i><b style="width:${((v / max) * 100).toFixed(1)}%"></b></i><span>${show(v)}</span></div>`;
    bars = bar(d0 === when ? 'эта' : fmtDate(sm.session.date), now, 'now') + bar(d0 === when ? 'прошлая' : fmtDate(sm.prev.date), old, 'old');
  }
  const noW = [...new Set(sets.filter(x => x.weight == null).map(x => x.exercise))];
  return `<section class="rs-vol"><h2>${reps ? 'Повторы' : 'Поднято всего'}</h2>
    <p class="rs-big">${big[1]}<small>${big[2]}</small></p><p class="rs-say">${text}</p>${bars}
    ${!reps && noW.length ? `<p class="rs-foot">Без веса, в сумму не входит: ${noW.map(esc).join(', ')}.</p>` : ''}</section>`;
}

function factsHTML(sm) {
  const st = sm.stats, warm = st.sets - st.work;
  const f = (k, v, s) => `<div><dt>${k}</dt><dd>${v}${s ? `<small>${s}</small>` : ''}</dd></div>`;
  const t = sm.session.duration_min, h = t ? Math.floor(t / 60) : 0, m = t ? Math.round(t % 60) : 0;
  return `<dl class="rs-facts">
    ${f('Подходы', st.sets, warm ? `из них ${pl(warm, 'разминочный', 'разминочных', 'разминочных')}` : '')}
    ${st.tonnage ? f('Повторы', fmt(st.reps, 0), st.sets ? `${fmt(st.reps / st.sets, 0)} в среднем за подход` : '') : f('Упражнения', sm.perEx.length)}
    ${t ? f('Время', h ? `${h}<u>ч</u>${m ? ` ${m}<u>мин</u>` : ''}` : `${m}<u>мин</u>`) : ''}
    ${sm.completion != null ? f('План', `${Math.round(sm.completion * 100)}<u>%</u>`, 'повторов выполнено') : ''}
  </dl>`;
}

function exercisesHTML(sm, sets) {
  const group = new Map(sets.map(x => [x.exercise, x.group]));
  return `<section class="rs-sec"><h2>По упражнениям</h2>
    <p class="rs-foot">Справа 1ПМ, расчётный вес на один повтор.${sm.prev ? ` Изменение считаем от ${dayMonth(sm.prev.date)}.` : ''}</p>
    <ul class="rs-ex">${sm.perEx.map(r => {
      const d = r.cur.e1rm && r.prev?.e1rm ? r.cur.e1rm - r.prev.e1rm : null, dr = r.prev ? r.cur.reps - r.prev.reps : 0;
      const change = d != null ? deltaTag(d, 'кг') : r.prev ? deltaTag(dr, plural(dr, 'повтор', 'повтора', 'повторов')) : sm.prev ? '<span class="rs-d">в прошлый раз не было</span>' : '';
      return `<li><a href="#/progress/${encodeURIComponent(r.ex)}">${miniMap(r.ex, group.get(r.ex)) || '<span class="bm-mini" aria-hidden="true"></span>'}
        <span class="rs-n">${esc(r.ex)}<small>${setsWord(r.cur.sets)}${r.cur.maxW ? `, до ${fmt(r.cur.maxW, 2)} кг` : ''}</small></span>
        <span class="rs-v"><b>${r.cur.e1rm ? fmt(r.cur.e1rm) : fmt(r.cur.reps, 0)}</b> ${r.cur.e1rm ? 'кг' : plural(r.cur.reps, 'повтор', 'повтора', 'повторов')}${change}</span></a></li>`;
    }).join('')}</ul></section>`;
}

const seen = new Set();   // зоны загораются один раз: при возврате на экран схема уже цветная

/** Экран #/result/:id. ctx — { nav, bindCommon, syncBadge, exportOne, achList, achievements } из app.js. */
export function renderResult(main, id, ctx) {
  const sm = sessionSummary(id);
  if (!sm) return ctx.nav('#/');
  const s = sm.session, sets = state.bySession.get(id) || [], ach = ctx.achievements().get(id) || [];
  const lines = verdictLines(sm, ach), rec = recordsByExercise(ach);
  const rest = ach.filter(a => a.kind !== 'record' && (a.kind !== 'new' || ach.length < 4));
  const animate = !seen.has(id); seen.add(id);
  main.innerHTML = `<div class="rs ${planClass(s.plan)}">
    <header class="rs-top">
      <div class="rs-line"><p><b>${esc(s.plan)}</b><span>${fmtDateLong(s.date)}</span></p>
        <button type="button" class="rs-ic" data-share aria-label="Поделиться картинкой"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5M5 13v5.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
      <h1 style="--n:${Math.max(...lines.map(l => l.length))}">${lines.map(l => `<span>${esc(l)}</span>`).join(' ')}</h1>
    </header>
    ${muscleCard(sets, { animate })}
    <button class="btn primary big rs-share" data-share>Поделиться картинкой</button>
    ${ctx.syncBadge()}
    ${volumeHTML(sm, sets)}
    ${factsHTML(sm)}
    ${s.rating || s.comment ? `<section class="rs-sec">${s.rating ? `<p class="rs-say">Ваша оценка: ${esc(s.rating)} из 5</p>` : ''}${s.comment ? `<p class="quote">${esc(s.comment)}</p>` : ''}</section>` : ''}
    ${rec.length ? `<section class="rs-sec"><h2>Рекорды</h2><ul class="rs-rec">${rec.map(r => `<li><h3>${esc(r.ex)}</h3>${r.items.map(i => `<p><span>${esc(i.title)}</span><b>${esc(i.value)}</b>${i.was ? `<small>было ${esc(i.was)}</small>` : ''}</p>`).join('')}</li>`).join('')}</ul></section>` : ''}
    ${rest.length ? `<section class="rs-sec"><h2>Достижения</h2>${ctx.achList(rest)}</section>` : ''}
    ${exercisesHTML(sm, sets)}
    <div class="rs-act"><button class="btn ghost" data-text>Текст для тренера</button>
      <button class="btn ghost" data-go="#/session/${encodeURIComponent(id)}">Открыть в истории</button>
      <button class="btn primary big" data-go="#/">Готово</button></div>
  </div>`;
  ctx.bindCommon(main);
  bindMuscleCard(main, sets);
  main.querySelectorAll('[data-share]').forEach(b => (b.onclick = () => shareSession(id)));
  main.querySelector('[data-text]').onclick = () => ctx.exportOne(id);
}
