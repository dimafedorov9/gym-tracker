// Связь с Google Apps Script (или локальный демо-бэкенд).
import { storage } from './util.js';

const COLS = {
  sessions: ['id', 'date', 'plan', 'started', 'finished', 'duration_min', 'rating', 'comment', 'source', 'updated'],
  sets: ['session_id', 'date', 'plan', 'ex_order', 'exercise', 'group', 'set_no', 'weight', 'reps', 'target_reps', 'warmup', 'set_note', 'ex_note'],
  plans: ['plan_id', 'order', 'name', 'active'],
  items: ['plan_id', 'order', 'exercise', 'group', 'sets', 'reps', 'step', 'rest_sec', 'kind', 'note'],
  body: ['id', 'date', 'weight', 'waist', 'chest', 'hips', 'arm', 'thigh', 'photos', 'note', 'updated'],
  settings: ['key', 'value']
};
export { COLS };

export const DEMO_PIN = '1234';

export function getConfig() { return storage('gt_config') || {}; }
export function setConfig(c) { storage('gt_config', c); }
export function isConfigured() { const c = getConfig(); return !!(c.demo || (c.url && c.token)); }

export function adminPin() { try { return sessionStorage.getItem('gt_pin') || ''; } catch (e) { return ''; } }
export function setAdminPin(p) { try { p ? sessionStorage.setItem('gt_pin', p) : sessionStorage.removeItem('gt_pin'); } catch (e) {} }

export class ApiError extends Error {
  constructor(msg, code) { super(msg); this.code = code; }
}

export async function call(action, payload, opts = {}) {
  const cfg = getConfig();
  const pin = opts.pin ?? adminPin();
  if (cfg.demo) return demoCall(action, payload, pin);
  if (!cfg.url) throw new ApiError('Не указан адрес API', 'config');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), opts.timeout || 25000);
  let res;
  try {
    res = await fetch(cfg.url, {
      method: 'POST', redirect: 'follow', signal: ctrl.signal,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, token: cfg.token, pin, payload })
    });
  } catch (e) {
    throw new ApiError(e.name === 'AbortError' ? 'Сервер не ответил вовремя' : 'Нет связи с сервером', 'network');
  } finally { clearTimeout(t); }
  let data;
  try { data = await res.json(); } catch (e) { throw new ApiError('Сервер вернул не JSON — проверьте адрес развёртывания', 'format'); }
  if (!data.ok) throw new ApiError(data.message || data.error || 'Ошибка сервера', data.error);
  return data;
}

/* ---------------- Демо-бэкенд в localStorage (повторяет Code.gs) ---------------- */

async function demoDB() {
  let db = storage('gt_demo_db_v2');
  if (!db) {
    const seed = await (await fetch(new URL('../seed.json', import.meta.url))).json();
    db = {
      sessions: seed.sessions, sets: seed.sets, plans: seed.plans, items: seed.items, body: seed.body || [],
      settings: [['rest_timer', '1'], ['default_rest_sec', '90'], ['units', 'кг']]
    };
    storage('gt_demo_db_v2', db);
  }
  if (!db.body) {  // демо-база из прошлой версии — добавляем замеры, не трогая тренировки
    const seed = await (await fetch(new URL('../seed.json', import.meta.url))).json();
    db.body = seed.body || []; storage('gt_demo_db_v2', db);
  }
  return db;
}
export function resetDemo() { storage('gt_demo_db_v2', null); }

const toRow = (t, o) => COLS[t].map(c => (o[c] ?? ''));

async function demoCall(action, p, pin) {
  await new Promise(r => setTimeout(r, 120));
  const db = await demoDB();
  const admin = pin === DEMO_PIN;
  const needAdmin = ['deleteSession', 'savePlans', 'saveSettings'];
  if (needAdmin.includes(action) && !admin) throw new ApiError('Неверный PIN администратора', 'admin');
  const save = () => storage('gt_demo_db_v2', db);
  switch (action) {
    case 'ping': return { ok: true };
    case 'checkAdmin': if (!admin) throw new ApiError('Неверный PIN', 'admin'); return { ok: true };
    case 'bootstrap': {
      const data = {}; for (const k in COLS) data[k] = { cols: COLS[k], rows: db[k] };
      return { ok: true, data };
    }
    case 'saveSession': {
      const s = { ...p.session, updated: new Date().toISOString() };
      db.sessions = db.sessions.filter(r => r[0] !== s.id).concat([toRow('sessions', s)]);
      db.sets = db.sets.filter(r => r[0] !== s.id).concat(p.sets.map(x => toRow('sets', { ...x, session_id: s.id, date: s.date, plan: s.plan })));
      save(); return { ok: true, id: s.id };
    }
    case 'saveSessions': {
      const now = new Date().toISOString(), ids = new Set(p.items.map(x => x.session.id));
      db.sessions = db.sessions.filter(r => !ids.has(r[0]));
      db.sets = db.sets.filter(r => !ids.has(r[0]));
      for (const it of p.items) {
        const s = { ...it.session, updated: now };
        db.sessions.push(toRow('sessions', s));
        it.sets.forEach(x => db.sets.push(toRow('sets', { ...x, session_id: s.id, date: s.date, plan: s.plan })));
      }
      save(); return { ok: true, count: p.items.length };
    }
    case 'saveBody': {
      const now = new Date().toISOString(), ids = new Set(p.map(b => b.id));
      db.body = db.body.filter(r => !ids.has(r[0])).concat(p.map(b => toRow('body', { ...b, updated: now })));
      db.body.sort((a, b) => String(a[1]).localeCompare(String(b[1])));
      save(); return { ok: true };
    }
    case 'deleteBody':
      db.body = db.body.filter(r => r[0] !== p.id); save(); return { ok: true };
    case 'deleteSession':
      db.sessions = db.sessions.filter(r => r[0] !== p.id); db.sets = db.sets.filter(r => r[0] !== p.id);
      save(); return { ok: true };
    case 'savePlans':
      db.plans = p.plans.map(o => toRow('plans', o)); db.items = p.items.map(o => toRow('items', o));
      save(); return { ok: true };
    case 'saveSettings':
      db.settings = Object.entries(p).map(([k, v]) => [k, String(v)]); save(); return { ok: true };
  }
  throw new ApiError('Неизвестное действие');
}
