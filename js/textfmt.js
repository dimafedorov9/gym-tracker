// Текстовый формат тренировок — как в заметках:
//
//   25.10.2026. Тренировка №1
//
//   Грудь. Жим штанги лежа на горизонтальной скамье — (20), (40), 50, 55, 60*^, 60*^ х 6
//   Пресс. Подъём корпуса на наклонной скамье — 15 х 3
//
//   *Со страховкой
//   ^5 раз
//
// (вес) — разминочный подход; метки *, ^, °, ¢ (и **, ^^ …) ссылаются на сноски под тренировкой.
// Метка после «х 6» — заметка ко всему упражнению. Упражнения «свой вес» пишутся как «повторы х подходы».
import { plural, num } from './util.js';

/** Название в журнале → полное название в заметках для тренера. */
export const EXPORT_NAMES = {
  'Жим лёжа': 'Жим штанги лежа на горизонтальной скамье',
  'Жим гантелей под наклоном': 'Жим гантелей на наклонной скамье',
  'Сведение рук в тренажёре «бабочка»': 'Сведение рук в тренажере «Бабочка»',
  'Тяга каната в блоке': 'Разгибание рук на верхнем блоке с канатной рукоятью',
  'Пресс на наклонной скамье': 'Подъём корпуса на наклонной скамье',
  'Подъём штанги стоя (EZ)': 'Подъем штанги на бицепс стоя (EZ-гриф)',
  'Жим ногами': 'Жим ногами в тренажере',
  'Разгибания ног сидя': 'Разгибание ног в тренажере сидя',
  'Сгибания ног лёжа': 'Сгибание ног в тренажере лежа',
  'Махи гантелями стоя': 'Махи гантелей в стороны стоя'
};

const MARKS = ['*', '^', '°', '¢', '**', '^^', '°°', '¢¢', '***', '^^^', '°°°', '¢¢¢', '****', '^^^^', '°°°°', '¢¢¢¢'];
const MARK_RE = /\*+|\^+|°+|¢+/g;
const REPS_RE = /(\d+(?:[.,]\d+)?)\s*раз/i;

const norm = s => String(s).toLowerCase().replace(/ё/g, 'е').replace(/[«»"'“”]/g, '').replace(/\s+/g, ' ').trim();
const wfmt = w => String(Math.round((w ?? 0) * 100) / 100);
const ddmmyyyy = iso => { const [y, m, d] = iso.split('-'); return `${d}.${m}.${y}`; };

function mode(arr) {
  const c = new Map(); let best = null, bc = 0;
  for (const v of arr) { if (v == null) continue; const n = (c.get(v) || 0) + 1; c.set(v, n); if (n > bc) { bc = n; best = v; } }
  return best;
}

/* ================================ Экспорт ================================ */

/**
 * session: { date, plan, comment, rating }, sets: подходы этой тренировки (как в state.sets).
 * names: 'full' — полные названия для тренера, 'short' — как в журнале.
 */
export function sessionToText(session, sets, { names = 'full' } = {}) {
  const out = [`${ddmmyyyy(session.date)}. ${session.plan}`, ''];
  const notes = [];
  const mark = t => {
    let i = notes.indexOf(t);
    if (i < 0) { notes.push(t); i = notes.length - 1; }
    return MARKS[i] || `[${i + 1}]`;
  };
  const byEx = new Map();
  [...sets].sort((a, b) => a.ex_order - b.ex_order || a.set_no - b.set_no)
    .forEach(x => { if (!byEx.has(x.exercise)) byEx.set(x.exercise, []); byEx.get(x.exercise).push(x); });

  for (const [ex, arr] of byEx) {
    const name = names === 'full' ? (EXPORT_NAMES[ex] || ex) : ex;
    const group = arr[0].group ? `${arr[0].group}. ` : '';
    const work = arr.filter(x => !x.warmup);
    const R = mode((work.length ? work : arr).map(x => x.target_reps ?? x.reps)) ?? arr[0].reps;
    const exNote = arr.find(x => x.ex_note)?.ex_note;
    const bodyweight = arr.every(x => !x.weight);
    if (bodyweight) {
      const reps = arr.map(x => x.reps);
      const R2 = mode(reps);
      let tail = exNote ? mark(exNote) : '';
      if (reps.some(r => r !== R2) || arr.some(x => x.set_note)) {
        tail += mark('по подходам: ' + arr.map(x => x.reps + (x.set_note ? ` (${x.set_note})` : '')).join(', '));
      }
      out.push(`${group}${name} — ${R2} х ${arr.length}${tail}`);
      continue;
    }
    const items = arr.map(x => {
      const m = noteParts(x, R).map(mark).join('');
      const w = wfmt(x.weight);
      return (x.warmup ? `(${w})` : w) + m;
    });
    out.push(`${group}${name} — ${items.join(', ')} х ${R}${exNote ? mark(exNote) : ''}`);
  }
  if (notes.length) out.push('', ...notes.map((t, i) => (MARKS[i] || `[${i + 1}]`) + t));
  const extra = [];
  if (session.rating) extra.push(`Оценка: ${session.rating}/5`);
  if (session.comment) extra.push(`Комментарий: ${session.comment}`);
  if (extra.length) out.push('', ...extra);
  return out.join('\n');
}

function noteParts(x, R) {
  const tgt = x.target_reps ?? R;
  const parts = String(x.set_note || '').split(/;\s*/).map(s => s.trim()).filter(Boolean)
    .filter(p => !/^\d+\s+вместо\s+\d+$/.test(p));
  const saysReps = parts.some(p => REPS_RE.test(p) || /сделал/i.test(p));
  if (!saysReps) {
    if (tgt !== R) parts.push(`Надо было ${tgt}, сделал ${x.reps}`);
    else if (x.reps !== R) parts.push(`${x.reps} ${plural(x.reps, 'раз', 'раза', 'раз')}`);
  }
  return parts;
}

export function sessionsToText(list, opts) {
  return list.map(({ session, sets }) => sessionToText(session, sets, opts)).join('\n\n___\n');
}

/* ================================ Импорт ================================ */

const HEAD = /^(\d{1,2})\.(\d{1,2})\.(\d{4})\.?\s+(.+?)\s*$/;
const EX = /^(.+?)\s+[—–]\s*(.+?)\s*[хxХX×]\s*(\d+)\s*((?:\*+|\^+|°+|¢+)*)\s*$/;
const FOOT = /^(\*+|\^+|°+|¢+)\s*(.+)$/;

/**
 * catalog: [{ exercise, group, kind }] — известные упражнения.
 * Возвращает { sessions: [{ date, plan, comment, rating, sets: [...], newExercises: [] }], errors: [строки] }.
 */
export function parseText(text, catalog = []) {
  const alias = new Map();
  for (const [short, full] of Object.entries(EXPORT_NAMES)) { alias.set(norm(full), short); alias.set(norm(short), short); }
  const known = new Map(catalog.map(c => [norm(c.exercise), c]));
  for (const c of catalog) alias.set(norm(c.exercise), c.exercise);
  // частые варианты написания
  alias.set(norm('Подъём штанги на бицепс стоя (EZ-гриф)'), 'Подъём штанги стоя (EZ)');
  alias.set(norm('Подъем корпуса на наклонной скамье'), 'Пресс на наклонной скамье');

  // строки, начинающиеся с тире, — продолжение предыдущей
  const lines = [];
  text.replace(/\r/g, '').split('\n').forEach((raw, i) => {
    const s = raw.trim();
    if (/^[—–]/.test(s) && lines.length) lines[lines.length - 1].s += ' ' + s;
    else lines.push({ s, n: i + 1 });
  });

  const blocks = [], errors = [];
  let cur = null;
  for (const { s, n } of lines) {
    if (!s || /^[_\-=—–\s]+$/.test(s)) continue;
    let m = s.match(HEAD);
    if (m) {
      const [, d, mo, y, plan] = m;
      cur = { date: `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`, plan, ex: [], notes: {}, comment: [], rating: null, line: n };
      blocks.push(cur); continue;
    }
    if (!cur) { errors.push(`Строка ${n}: нет даты перед «${s.slice(0, 40)}»`); continue; }
    if ((m = s.match(/^Комментарий:\s*(.+)$/i))) { cur.comment.push(m[1]); continue; }
    if ((m = s.match(/^Оценка:\s*([1-5])/i))) { cur.rating = +m[1]; continue; }
    if ((m = s.match(EX))) { cur.ex.push({ left: m[1], body: m[2], last: +m[3], tail: m[4], n }); continue; }
    if ((m = s.match(FOOT))) { cur.notes[m[1]] = m[2].trim(); continue; }
    errors.push(`Строка ${n}: не понял «${s.slice(0, 60)}»`);
  }

  const sessions = [];
  for (const b of blocks) {
    const sets = [], comments = [...b.comment], newEx = [];
    let order = 0, bad = false;
    const note = (t, n) => {
      if (b.notes[t] == null) { errors.push(`Строка ${n}: нет сноски «${t}» под тренировкой ${ddmmyyyy(b.date)}`); bad = true; return ''; }
      return b.notes[t];
    };
    for (const e of b.ex) {
      let group = '', rawName = e.left.trim();
      const dot = rawName.indexOf('. ');
      if (dot > 0) { group = rawName.slice(0, dot).trim(); rawName = rawName.slice(dot + 2).trim(); }
      const name = alias.get(norm(rawName)) || rawName;
      const cat = known.get(norm(name));
      if (!cat && !newEx.includes(name)) newEx.push(name);
      group = group || cat?.group || 'Другое';
      const tailNotes = (e.tail.match(MARK_RE) || []).map(t => note(t, e.n));
      if (tailNotes.some(t => /не разрешил|не делал|пропуст/i.test(t))) { comments.push(`${name}: ${tailNotes.join('; ').toLowerCase()}`); continue; }
      order++;
      const exNote = tailNotes.filter(t => !/^по подходам:/i.test(t)).join('; ');
      const perSet = tailNotes.find(t => /^по подходам:/i.test(t));
      const isBW = cat ? cat.kind === 'bodyweight' : /^\d+\s*[*^°¢]*$/.test(e.body.trim()) && /пресс|корпус|скручив|планк|подтяг|отжим/i.test(name);
      if (isBW && /^\d+$/.test(e.body.trim())) {
        const R = +e.body.trim();
        const per = perSet ? perSet.replace(/^по подходам:\s*/i, '').split(/,\s*(?![^()]*\))/).map(p => p.trim()) : [];
        for (let k = 0; k < e.last; k++) {
          const pm = (per[k] || '').match(/^(\d+)\s*(?:\((.+)\))?$/);
          sets.push(mkSet(order, name, group, k + 1, null, pm ? +pm[1] : R, R, false, pm?.[2] || '', k === 0 ? exNote : ''));
        }
        continue;
      }
      const target = e.last;
      const items = e.body.split(',').map(x => x.trim()).filter(Boolean);
      items.forEach((it, k) => {
        const m = it.match(/^(\()?\s*([\d.,]+)\s*\)?\s*((?:\*+|\^+|°+|¢+)*)$/);
        if (!m) { errors.push(`Строка ${e.n}: не понял подход «${it}»`); bad = true; return; }
        const w = num(m[2]);
        let reps = target, tgt = target;
        const parts = [];
        for (const t of m[3].match(MARK_RE) || []) {
          const nt = note(t, e.n);
          const mm = nt.match(/надо было\s+(\d+).*?сделал\D*(\d+)/i);
          if (mm) { tgt = +mm[1]; reps = +mm[2]; }
          else { const r = nt.match(REPS_RE); if (r) reps = Math.floor(parseFloat(r[1].replace(',', '.'))); }
          const pure = /^\d+(?:[.,]\d+)?\s*раза?$/i.test(nt.trim());
          parts.push(pure ? `${reps} вместо ${tgt}` : nt);
        }
        sets.push(mkSet(order, name, group, k + 1, w ? w : null, reps, tgt, !!m[1], parts.join('; '), k === 0 ? exNote : ''));
      });
    }
    if (!sets.length) { errors.push(`Тренировка ${ddmmyyyy(b.date)}: нет ни одного подхода`); continue; }
    sessions.push({ date: b.date, plan: b.plan, comment: comments.join('; '), rating: b.rating, sets, newExercises: newEx, hasErrors: bad });
  }
  return { sessions, errors };
}

function mkSet(ex_order, exercise, group, set_no, weight, reps, target_reps, warmup, set_note, ex_note) {
  return { ex_order, exercise, group, set_no, weight, reps, target_reps, warmup, set_note, ex_note };
}

/* ============================ Замеры тела ============================ */

const BODY_FIELDS = [
  ['waist', /тали[яи]/i], ['chest', /груд[ьи]/i], ['hips', /б[её]др[аы](?!о)/i],
  ['arm', /бицепс|рук[аи]|плеч[оа]/i], ['thigh', /бедро/i]
];
const NUM = '(\\d+(?:[.,]\\d+)?)';

/**
 * Разбирает записи вида «Нюдсы (11.07.26). 77-77,1 кг. Талия 86 см (хз, как так)».
 * Записи разделяются пустой строкой; дата — дд.мм.гг или дд.мм.гггг.
 * Диапазон веса (77–77,1) сохраняется как среднее, исходные цифры уходят в заметку.
 */
export function parseBodyText(text) {
  const out = [], errors = [];
  const blocks = text.replace(/\r/g, '').split(/\n\s*\n/).map(b => b.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
  for (const b of blocks) {
    const dm = b.match(/(\d{1,2})\.(\d{1,2})\.(\d{2,4})/);
    if (!dm) { errors.push(`Нет даты: «${b.slice(0, 50)}»`); continue; }
    const y = dm[3].length === 2 ? '20' + dm[3] : dm[3];
    const e = { date: `${y}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`, weight: null, waist: null, chest: null, hips: null, arm: null, thigh: null, photos: /нюдс|фото/i.test(b) ? 1 : 0, note: '' };
    const rest = b.slice(b.indexOf(dm[0]) + dm[0].length).replace(/^\)?\.?\s*/, '').trim();
    const wm = rest.match(new RegExp(NUM + '(?:\\s*[-–]\\s*' + NUM + ')?\\s*кг'));
    let bare = rest;
    if (wm) {
      const a = parseFloat(wm[1].replace(',', '.')), z = wm[2] ? parseFloat(wm[2].replace(',', '.')) : a;
      e.weight = Math.round(((a + z) / 2) * 100) / 100;
      bare = bare.replace(wm[0], '');
    }
    for (const [key, re] of BODY_FIELDS) {
      const m = rest.match(new RegExp('(?:' + re.source + ')[^\\d]*?' + NUM + '\\s*см', 'i'));
      if (m) { e[key] = parseFloat(m[1].replace(',', '.')); bare = bare.replace(new RegExp('(?:' + re.source + ')\\s*' + NUM + '\\s*см', 'i'), ''); }
    }
    // заметка — исходная фраза целиком, если в ней есть что-то кроме чисел (диапазон весов, «примерно», комментарии)
    if (/[a-zа-яё]/i.test(bare.replace(/нюдсы|фото/gi, '')) || (wm && wm[2])) e.note = rest;
    if (e.weight == null && BODY_FIELDS.every(([k]) => e[k] == null)) { errors.push(`Нет ни веса, ни замеров: «${b.slice(0, 50)}»`); continue; }
    out.push(e);
  }
  return { entries: out, errors };
}

export const BODY_LABELS = { weight: ['Вес', 'кг'], waist: ['Талия', 'см'], chest: ['Грудь', 'см'], hips: ['Бёдра', 'см'], arm: ['Бицепс', 'см'], thigh: ['Бедро', 'см'] };

export function bodyToText(entries) {
  const f = v => String(v).replace('.', ',');
  return entries.map(e => {
    const parts = [`${ddmmyyyy(e.date)}.`];
    if (e.weight != null) parts.push(`${f(e.weight)} кг.`);
    for (const k of ['waist', 'chest', 'hips', 'arm', 'thigh']) if (e[k] != null) parts.push(`${BODY_LABELS[k][0]} ${f(e[k])} см.`);
    if (e.photos) parts.push('Фото.');
    if (e.note) parts.push(e.note);
    return parts.join(' ');
  }).join('\n\n');
}
