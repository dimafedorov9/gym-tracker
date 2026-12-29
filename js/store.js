// Данные приложения: кэш, синхронизация, очередь офлайн-сохранений.
import { call, COLS } from './api.js';
import { storage, num } from './util.js';

export const state = {
  sessions: [], sets: [], plans: [], settings: {}, body: [],
  bySession: new Map(), loaded: false, syncedAt: null, offline: false,
  error: '',      // сервер ответил, но с ошибкой (не сеть): неверный токен, не JSON
  sending: 0      // идёт отправка очереди
};

const listeners = new Set();
export const onChange = fn => listeners.add(fn);
const emit = () => listeners.forEach(fn => fn());

function objects(table, block) {
  const cols = block?.cols || COLS[table];
  return (block?.rows || []).map(r => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
}

function ingest(data) {
  const sessions = objects('sessions', data.sessions).map(s => ({
    ...s, id: String(s.id), date: String(s.date).slice(0, 10),
    rating: num(s.rating), duration_min: num(s.duration_min)
  }));
  const sets = objects('sets', data.sets).map(normSet);
  const items = objects('items', data.items).map(i => ({
    ...i, plan_id: String(i.plan_id), order: num(i.order) || 0, sets: num(i.sets) || 3, reps: num(i.reps) || 10,
    step: num(i.step) ?? 2.5, rest_sec: num(i.rest_sec) || 90, kind: i.kind || 'weight', exercise: String(i.exercise).trim()
  }));
  const plans = objects('plans', data.plans).map(p => ({
    id: String(p.plan_id), order: num(p.order) || 0, name: String(p.name),
    active: !(p.active === 0 || p.active === '0' || p.active === false || p.active === 'FALSE'),
    items: items.filter(i => i.plan_id === String(p.plan_id)).sort((a, b) => a.order - b.order)
  })).sort((a, b) => a.order - b.order);
  const settings = {};
  objects('settings', data.settings).forEach(r => (settings[r.key] = String(r.value)));
  const body = objects('body', data.body).map(b => ({
    id: String(b.id), date: String(b.date).slice(0, 10), weight: num(b.weight), waist: num(b.waist), chest: num(b.chest),
    hips: num(b.hips), arm: num(b.arm), thigh: num(b.thigh), photos: b.photos === 1 || b.photos === '1' || b.photos === true, note: b.note || ''
  })).sort((a, b) => a.date.localeCompare(b.date));
  return { sessions, sets, plans, settings, body };
}

function normSet(x) {
  return {
    ...x, session_id: String(x.session_id), date: String(x.date).slice(0, 10),
    ex_order: num(x.ex_order) || 0, set_no: num(x.set_no) || 0,
    weight: num(x.weight), reps: num(x.reps) || 0, target_reps: num(x.target_reps),
    warmup: x.warmup === 1 || x.warmup === '1' || x.warmup === true || x.warmup === 'TRUE',
    set_note: x.set_note || '', ex_note: x.ex_note || '', exercise: String(x.exercise).trim()
  };
}

function rebuild(base) {
  // накладываем несинхронизированные тренировки из очереди
  const queue = storage('gt_queue') || [];
  let { sessions, sets } = base;
  for (const q of queue) {
    sessions = sessions.filter(s => s.id !== q.session.id).concat([{ ...q.session, rating: num(q.session.rating), duration_min: num(q.session.duration_min), pending: true }]);
    sets = sets.filter(x => x.session_id !== q.session.id).concat(q.sets.map(x => normSet({ ...x, session_id: q.session.id, date: q.session.date, plan: q.session.plan })));
  }
  sessions.sort((a, b) => (a.date === b.date ? String(a.started).localeCompare(String(b.started)) : a.date.localeCompare(b.date)));
  const bySession = new Map();
  for (const x of sets) { if (!bySession.has(x.session_id)) bySession.set(x.session_id, []); bySession.get(x.session_id).push(x); }
  for (const arr of bySession.values()) arr.sort((a, b) => a.ex_order - b.ex_order || a.set_no - b.set_no);
  Object.assign(state, base, { sessions, sets, bySession, loaded: true });
}

let raw = null;

export function loadCache() {
  raw = storage('gt_cache');
  if (raw) { rebuild(ingest(raw.data)); state.syncedAt = raw.at; }
  return !!raw;
}

export async function refresh() {
  try {
    const load = async () => {
      const res = await call('bootstrap');
      raw = { data: res.data, at: new Date().toISOString() };
      storage('gt_cache', raw);
      state.offline = false; state.error = ''; state.syncedAt = raw.at;
      rebuild(ingest(res.data));
    };
    await load();
    // очередь ушла уже после загрузки: без второй загрузки этих тренировок не было бы в кэше при следующем запуске без сети
    if (pendingCount() && await flushQueue(true)) await load();
  } catch (e) {
    failed(e);
    if (!raw) throw e;
  }
  emit();
}

const failed = e => { state.offline = e.code === 'network'; state.error = state.offline ? '' : e.message; };

export const pendingCount = () => (storage('gt_queue') || []).length;

export async function saveSession(session, sets) {
  const queue = (storage('gt_queue') || []).filter(q => q.session.id !== session.id);
  queue.push({ session, sets, v: Date.now() });
  storage('gt_queue', queue);
  rebuild(raw ? ingest(raw.data) : { sessions: [], sets: [], plans: state.plans, settings: state.settings });
  emit();
  return flushQueue();
}

/** Отправляет очередь. Возвращает true, если всё ушло на сервер. */
/** Сохранить сразу несколько тренировок (импорт) — один запрос к серверу. */
export async function saveSessions(list) {
  const ids = new Set(list.map(x => x.session.id));
  const queue = (storage('gt_queue') || []).filter(q => !ids.has(q.session.id));
  storage('gt_queue', queue.concat(list.map(x => ({ ...x, v: Date.now() }))));
  rebuild(raw ? ingest(raw.data) : { sessions: [], sets: [], plans: state.plans, settings: state.settings });
  emit();
  return flushQueue();
}

/** Отправляет очередь одним запросом. Возвращает true, если всё ушло на сервер. */
export async function flushQueue(silent) {
  const queue = storage('gt_queue') || [];
  if (!queue.length) return true;
  state.sending++;
  try {
    try {
      await call('saveSessions', { items: queue.map(({ session, sets }) => ({ session, sets })) }, { timeout: 60000 });
    } catch (e) {
      // сервер со старой версией Code.gs не знает saveSessions — шлём по одной
      if (!/Неизвестное действие/.test(e.message)) throw e;
      for (const q of queue) await call('saveSession', { session: q.session, sets: q.sets });
    }
  } catch (e) {
    state.sending--; failed(e);
    if (!silent) emit();
    return false;
  }
  state.sending--;
  const sent = new Set(queue.map(q => q.session.id + '|' + (q.v || '')));
  storage('gt_queue', (storage('gt_queue') || []).filter(q => !sent.has(q.session.id + '|' + (q.v || ''))));
  state.offline = false; state.error = '';
  if (!silent) await refresh();
  return true;
}

export async function deleteSession(id) {
  storage('gt_queue', (storage('gt_queue') || []).filter(q => q.session.id !== id));
  await call('deleteSession', { id });
  await refresh();
}

export async function savePlans(plans) {
  const p = plans.map((pl, i) => ({ plan_id: pl.id, order: i + 1, name: pl.name, active: pl.active ? 1 : 0 }));
  const items = plans.flatMap(pl => pl.items.map((it, j) => ({
    plan_id: pl.id, order: j + 1, exercise: it.exercise, group: it.group, sets: it.sets, reps: it.reps,
    step: it.step, rest_sec: it.rest_sec, kind: it.kind, note: it.note || ''
  })));
  await call('savePlans', { plans: p, items });
  await refresh();
}

/** Замеры тела: list — массив записей { id, date, weight, waist, …, photos, note }. */
export async function saveBody(list) {
  await call('saveBody', list.map(b => {
    const o = { ...b, photos: b.photos ? 1 : 0 };
    for (const k of ['weight', 'waist', 'chest', 'hips', 'arm', 'thigh']) o[k] = b[k] ?? '';
    return o;
  }));
  await refresh();
}

export async function deleteBody(id) {
  await call('deleteBody', { id });
  await refresh();
}

/** Вес тела на дату: ближайший замер не позже даты (или первый, если раньше замеров). */
export function bodyWeightAt(date) {
  const w = state.body.filter(b => b.weight != null);
  if (!w.length) return null;
  let r = w[0];
  for (const b of w) if (b.date <= date) r = b;
  return r.weight;
}

export async function saveSettings(obj) {
  await call('saveSettings', obj);
  await refresh();
}

/* ------------------------------ Выборки ------------------------------ */

export const activePlans = () => state.plans.filter(p => p.active);

/** Следующая тренировка по ротации: после последней проведённой из активных планов. */
export function nextPlan() {
  const act = activePlans();
  if (!act.length) return null;
  for (let i = state.sessions.length - 1; i >= 0; i--) {
    const idx = act.findIndex(p => p.name === state.sessions[i].plan);
    if (idx >= 0) return act[(idx + 1) % act.length];
  }
  return act[0];
}

export function lastSession() { return state.sessions[state.sessions.length - 1] || null; }

/** Подходы упражнения в последней тренировке, где оно было (не считая excludeId). */
export function lastSetsFor(exercise, excludeId) {
  for (let i = state.sessions.length - 1; i >= 0; i--) {
    const s = state.sessions[i];
    if (s.id === excludeId) continue;
    const arr = (state.bySession.get(s.id) || []).filter(x => x.exercise === exercise);
    if (arr.length) return { session: s, sets: arr };
  }
  return null;
}

export function exerciseCatalog() {
  const map = new Map();
  for (const p of state.plans) for (const i of p.items) map.set(i.exercise, { exercise: i.exercise, group: i.group, kind: i.kind, step: i.step });
  for (const x of state.sets) if (!map.has(x.exercise)) map.set(x.exercise, { exercise: x.exercise, group: x.group, kind: x.weight == null ? 'bodyweight' : 'weight', step: 2.5 });
  return [...map.values()].sort((a, b) => a.group.localeCompare(b.group, 'ru') || a.exercise.localeCompare(b.exercise, 'ru'));
}

/** Локальные настройки устройства перекрывают общие из таблицы. */
export function setting(key, def) {
  const p = storage('gt_prefs') || {};
  return p[key] ?? state.settings[key] ?? def;
}
export function setPref(key, val) {
  const p = storage('gt_prefs') || {}; p[key] = val; storage('gt_prefs', p);
}
