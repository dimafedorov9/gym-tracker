// Расчёты: 1ПМ, тоннаж, рекорды, ачивки, выводы.
import { state } from './store.js';
import { fmt, fmtMass, daysBetween, weekKey, linreg, plural, parseISO, todayISO, fmtDate } from './util.js';

/**
 * Оценка одноповторного максимума по формуле Эпли: 1ПМ = вес × (1 + повторы / 30).
 * Для 1 повтора — сам вес. При >12 повторов оценка ненадёжна, не считаем.
 */
export function e1rm(w, r) {
  if (!w || !r || r > 12) return null;
  return r === 1 ? w : w * (1 + r / 30);
}

export function exStats(sets) {
  let tonnage = 0, reps = 0, maxW = null, best = null, bestSet = null, work = 0;
  for (const x of sets) {
    reps += x.reps || 0;
    if (x.weight) tonnage += x.weight * x.reps;
    if (x.warmup) continue;
    work++;
    if (x.weight != null && (maxW == null || x.weight > maxW)) maxW = x.weight;
    const e = e1rm(x.weight, x.reps);
    if (e && (best == null || e > best)) { best = e; bestSet = x; }
  }
  return { sets: sets.length, work, reps, tonnage, maxW, e1rm: best, bestSet };
}

export function groupByExercise(sets) {
  const m = new Map();
  for (const x of sets) { if (!m.has(x.exercise)) m.set(x.exercise, []); m.get(x.exercise).push(x); }
  return m;
}

export function sessionStats(id) {
  const sets = state.bySession.get(id) || [];
  const s = exStats(sets);
  s.exercises = groupByExercise(sets).size;
  return s;
}

/** История упражнения по тренировкам. */
export function exerciseHistory(ex) {
  const out = [];
  for (const s of state.sessions) {
    const sets = (state.bySession.get(s.id) || []).filter(x => x.exercise === ex);
    if (sets.length) out.push({ ...exStats(sets), session: s, date: s.date, sets, count: sets.length });
  }
  return out;
}

export function exerciseRecords(ex) {
  const h = exerciseHistory(ex);
  const pick = key => h.reduce((b, r) => (r[key] != null && (!b || r[key] > b[key]) ? r : b), null);
  const maxReps = h.reduce((b, r) => Math.max(b, ...r.sets.map(x => x.reps)), 0);
  return { history: h, e1rm: pick('e1rm'), maxW: pick('maxW'), tonnage: pick('tonnage'), maxReps };
}

/* ============================ Ачивки ============================ */

const COUNT_MILESTONES = [1, 5, 10, 25, 50, 75, 100, 150, 200, 300, 500];
const TON_MILESTONES = [10, 25, 50, 100, 250, 500, 1000, 2000];

/**
 * Проигрывает всю историю по порядку и возвращает Map(sessionId → список ачивок).
 * Ачивка: { kind: 'record'|'volume'|'plan'|'milestone'|'streak'|'new', title, detail, ex }
 */
export function replayAchievements() {
  const best = new Map(), planTon = new Map(), weekCount = new Map(), out = new Map();
  let count = 0, totalTon = 0, lastDate = null;
  const weeksWith3 = new Set();

  for (const s of state.sessions) {
    const sets = state.bySession.get(s.id) || [];
    const list = [];
    const byEx = groupByExercise(sets);
    let sessTon = 0;

    for (const [ex, arr] of byEx) {
      const st = exStats(arr);
      sessTon += st.tonnage;
      const b = best.get(ex);
      if (!b) {
        list.push({ kind: 'new', title: 'Новое упражнение', detail: ex, ex });
        best.set(ex, { e1rm: st.e1rm, maxW: st.maxW, ton: st.tonnage, repsAt: repsMap(arr, new Map()), maxReps: Math.max(...arr.map(x => x.reps)) });
        continue;
      }
      let gotWeight = false;
      if (st.e1rm && b.e1rm && st.e1rm > b.e1rm + 0.05) {
        list.push({ kind: 'record', title: 'Рекорд 1ПМ', detail: `${ex}: ${fmt(b.e1rm)} → ${fmt(st.e1rm)} кг`, ex });
      }
      if (st.maxW != null && b.maxW != null && st.maxW > b.maxW) {
        gotWeight = true;
        list.push({ kind: 'record', title: 'Новый максимальный вес', detail: `${ex}: ${fmt(st.maxW)} кг (было ${fmt(b.maxW)})`, ex });
      }
      if (!gotWeight) {
        for (const x of arr) {
          if (x.warmup) continue;
          const key = x.weight ?? 0, prev = b.repsAt.get(key);
          if (prev != null && x.reps > prev) {
            list.push({ kind: 'record', title: 'Рекорд повторов', detail: `${ex}: ${x.weight ? fmt(x.weight) + ' кг × ' : ''}${x.reps} (было ${prev})`, ex });
            break;
          }
        }
      }
      if (st.tonnage > 0 && b.ton > 0 && st.tonnage > b.ton) {
        list.push({ kind: 'volume', title: 'Рекорд объёма', detail: `${ex}: ${fmtMass(st.tonnage)}`, ex });
      }
      if (st.e1rm && (!b.e1rm || st.e1rm > b.e1rm)) b.e1rm = st.e1rm;
      if (st.maxW != null && (b.maxW == null || st.maxW > b.maxW)) b.maxW = st.maxW;
      if (st.tonnage > b.ton) b.ton = st.tonnage;
      repsMap(arr, b.repsAt);
    }

    const pb = planTon.get(s.plan);
    if (pb && sessTon > pb) list.push({ kind: 'volume', title: 'Самая объёмная', detail: `«${s.plan}»: ${fmtMass(sessTon)} (было ${fmtMass(pb)})` });
    if (!pb || sessTon > pb) planTon.set(s.plan, sessTon);

    const targeted = sets.filter(x => x.target_reps && !x.warmup);
    if (targeted.length) {
      const plan = targeted.reduce((a, x) => a + x.target_reps, 0), done = targeted.reduce((a, x) => a + x.reps, 0);
      if (targeted.every(x => x.reps >= x.target_reps)) {
        list.push({ kind: 'plan', title: done > plan ? 'Сверх плана' : 'Всё по плану', detail: done > plan ? `+${done - plan} ${plural(done - plan, 'повтор', 'повтора', 'повторов')} к плану` : 'Все подходы выполнены полностью' });
      }
    }

    count++;
    if (COUNT_MILESTONES.includes(count)) list.push({ kind: 'milestone', title: `${count}-я тренировка`, detail: count === 1 ? 'Начало положено' : `${count} ${plural(count, 'тренировка', 'тренировки', 'тренировок')} в журнале` });
    const before = totalTon; totalTon += sessTon;
    for (const t of TON_MILESTONES) if (before < t * 1000 && totalTon >= t * 1000) list.push({ kind: 'milestone', title: `${t} тонн`, detail: 'Суммарный поднятый тоннаж' });

    if (lastDate) {
      const gap = daysBetween(lastDate, s.date);
      if (gap > 7) list.push({ kind: 'streak', title: 'Возвращение', detail: `Снова в зале после ${gap} ${plural(gap, 'дня', 'дней', 'дней')} перерыва` });
    }
    const wk = weekKey(s.date), wc = (weekCount.get(wk) || 0) + 1;
    weekCount.set(wk, wc);
    if (wc === 3) {
      weeksWith3.add(wk);
      const streak = weekStreak(weeksWith3, wk);
      list.push({ kind: 'streak', title: streak > 1 ? `${streak} ${plural(streak, 'неделя', 'недели', 'недель')} подряд` : 'Полная неделя', detail: '3 тренировки за неделю' + (streak > 1 ? ' — без пропусков' : '') });
    }
    lastDate = s.date;
    out.set(s.id, list);
  }
  return out;
}

function repsMap(arr, m) {
  for (const x of arr) { if (x.warmup) continue; const k = x.weight ?? 0; m.set(k, Math.max(m.get(k) || 0, x.reps)); }
  return m;
}
function weekStreak(set, wk) {
  let n = 0, [y, w] = wk.split('-W').map(Number);
  while (set.has(`${y}-W${String(w).padStart(2, '0')}`)) { n++; w--; if (w < 1) { y--; w = 52; } }
  return n;
}

/** Сводка тренировки для экрана результатов. */
export function sessionSummary(id) {
  const s = state.sessions.find(x => x.id === id);
  if (!s) return null;
  const sets = state.bySession.get(id) || [];
  const st = exStats(sets);
  const idx = state.sessions.indexOf(s);
  const prev = [...state.sessions.slice(0, idx)].reverse().find(x => x.plan === s.plan);
  const prevSt = prev ? exStats(state.bySession.get(prev.id) || []) : null;
  const targeted = sets.filter(x => x.target_reps);
  const planReps = targeted.reduce((a, x) => a + x.target_reps, 0);
  const doneReps = targeted.reduce((a, x) => a + Math.min(x.reps, x.target_reps), 0);
  const perEx = [];
  for (const [ex, arr] of groupByExercise(sets)) {
    const cur = exStats(arr);
    const prevSets = prev ? (state.bySession.get(prev.id) || []).filter(x => x.exercise === ex) : [];
    const p = prevSets.length ? exStats(prevSets) : null;
    perEx.push({ ex, cur, prev: p });
  }
  return {
    session: s, stats: st, prev, prevStats: prevSt,
    tonDelta: prevSt && prevSt.tonnage ? (st.tonnage - prevSt.tonnage) / prevSt.tonnage : null,
    completion: planReps ? doneReps / planReps : null, perEx
  };
}

/* ============================ Выводы ============================ */

export function insights() {
  const out = [];
  const S = state.sessions;
  if (!S.length) return out;
  const today = todayISO(), last = S[S.length - 1];
  const since = daysBetween(last.date, today);
  if (since >= 5) out.push({ tone: 'warn', text: `С последней тренировки прошло ${since} ${plural(since, 'день', 'дня', 'дней')}.` });

  const in28 = S.filter(s => daysBetween(s.date, today) < 28).length;
  const prev28 = S.filter(s => { const d = daysBetween(s.date, today); return d >= 28 && d < 56; }).length;
  if (in28) {
    const t = `За 4 недели ${in28} ${plural(in28, 'тренировка', 'тренировки', 'тренировок')}, в среднем ${fmt(in28 / 4)} в\u00a0неделю` +
      (prev28 ? (in28 > prev28 ? ', чаще, чем месяцем раньше.' : in28 < prev28 ? `, реже, чем месяцем раньше (${prev28}).` : ', как и месяцем раньше.') : '.');
    out.push({ tone: in28 >= 10 ? 'good' : 'info', text: t });
  }

  const trends = exerciseTrends();
  const growing = trends.filter(t => t.pctMonth > 1).sort((a, b) => b.pctMonth - a.pctMonth);
  if (growing.length) {
    const top = growing.slice(0, 3).map(t => `${t.ex} (+${fmt(t.pctMonth, 0)}%)`).join(', ');
    out.push({ tone: 'good', text: `Быстрее всего растёт оценка 1ПМ: ${top} в месяц.` });
  }
  const plateau = trends.filter(t => t.plateau >= 4);
  if (plateau.length) {
    out.push({ tone: 'warn', text: `Давно без рекорда: ${plateau.sort((a, b) => b.plateau - a.plateau).slice(0, 3).map(t => `${t.ex} (${t.plateau}\u00a0${plural(t.plateau, 'тренировка', 'тренировки', 'тренировок')})`).join(', ')}. Можно обсудить с тренером смену схемы.` });
  }
  const longest = trends.filter(t => t.first && t.lastBest).sort((a, b) => b.totalPct - a.totalPct)[0];
  if (longest && longest.totalPct > 0) {
    out.push({ tone: 'good', text: `С начала журнала ${longest.ex}: оценка 1ПМ выросла с ${fmt(longest.first)} до ${fmt(longest.lastBest)} кг, это\u00a0+${fmt(longest.totalPct, 0)}%.` });
  }

  const vol = groupVolume(9);
  const total = Object.values(vol).reduce((a, b) => a + b, 0);
  if (total) {
    const push = (vol['Грудь'] || 0) + (vol['Трицепс'] || 0) + (vol['Плечи'] || 0);
    const pull = (vol['Спина'] || 0) + (vol['Бицепс'] || 0);
    if (push && pull) {
      const r = push / pull;
      if (r > 1.3) out.push({ tone: 'warn', text: `За последние 9 тренировок жимовых рабочих подходов (грудь, трицепс, плечи) ${push}, тяговых (спина, бицепс) ${pull}. Это в\u00a0${fmt(r)}\u00a0раза меньше.` });
      else if (r < 0.77) out.push({ tone: 'warn', text: `За последние 9 тренировок тяговых рабочих подходов ${pull}, жимовых ${push}. Это в\u00a0${fmt(1 / r)}\u00a0раза меньше.` });
      else out.push({ tone: 'info', text: `Баланс жимов и тяг ровный: ${push} против ${pull} рабочих подходов за последние 9 тренировок.` });
    }
  }
  return out;
}

/** Тренды оценки 1ПМ по упражнениям. */
export function exerciseTrends() {
  const today = todayISO();
  const exs = new Set(state.sets.map(x => x.exercise));
  const out = [];
  for (const ex of exs) {
    const h = exerciseHistory(ex).filter(r => r.e1rm);
    if (h.length < 3) continue;
    const recent = h.filter(r => daysBetween(r.date, today) <= 90);
    let pctMonth = 0;
    if (recent.length >= 4) {
      const x0 = parseISO(recent[0].date);
      const reg = linreg(recent.map(r => (parseISO(r.date) - x0) / 86400000), recent.map(r => r.e1rm));
      const mean = recent.reduce((a, r) => a + r.e1rm, 0) / recent.length;
      if (reg) pctMonth = (reg.slope * 30.4 / mean) * 100;
    }
    let bestSoFar = 0, sinceBest = 0;
    for (const r of h) { if (r.e1rm > bestSoFar + 0.05) { bestSoFar = r.e1rm; sinceBest = 0; } else sinceBest++; }
    out.push({ ex, pctMonth, plateau: sinceBest, first: h[0].e1rm, lastBest: bestSoFar, totalPct: (bestSoFar / h[0].e1rm - 1) * 100, n: h.length });
  }
  return out;
}

/** Рабочие подходы по группам мышц за последние n тренировок (3 цикла по 3 тренировки). */
export function groupVolume(n = 9) {
  const ids = new Set(state.sessions.slice(-n).map(s => s.id)), m = {};
  for (const x of state.sets) {
    if (x.warmup || !ids.has(x.session_id)) continue;
    m[x.group] = (m[x.group] || 0) + 1;
  }
  return m;
}

export function totals() {
  let ton = 0, reps = 0;
  for (const x of state.sets) { reps += x.reps; if (x.weight) ton += x.weight * x.reps; }
  return { sessions: state.sessions.length, ton, reps, first: state.sessions[0]?.date };
}

export const ACH_ICON = { record: '▲', volume: '■', plan: '✓', milestone: '★', streak: '●', new: '+' };
export { fmtDate };
