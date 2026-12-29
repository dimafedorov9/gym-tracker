// В данных только левая половина рисунка, правая — её зеркало.
// Какие мышцы работают в упражнении, сколько подходов на них пришлось и схема тела (вид спереди и сзади).
// Коэффициенты — обычная тренерская разметка: 1 — целевая мышца, 0,5 — помогает, 0,25 — участвует слегка.
import { esc, fmt } from './util.js';
import { FRONT, BACK, CREDIT } from './bodymap-data.js';
export { CREDIT };

/** Зоны, которые видит пользователь: название, группа и области на схеме. */
export const ZONES = {
  chestUp: { name: 'Верх груди', group: 'Грудь', r: ['upper-chest'] },
  chest: { name: 'Грудь', group: 'Грудь', r: ['mid-chest'] },
  deltF: { name: 'Передняя дельта', group: 'Плечи', r: ['front-deltoid'] },
  deltS: { name: 'Средняя дельта', group: 'Плечи', r: ['side-deltoid'] },
  deltR: { name: 'Задняя дельта', group: 'Плечи', r: ['rear-deltoid'] },
  trapUp: { name: 'Верх трапеции', group: 'Спина', r: ['upper-trapezius'] },
  back: { name: 'Середина спины', group: 'Спина', r: ['middle-trapezius', 'lower-trapezius'] },
  lats: { name: 'Широчайшие', group: 'Спина', r: ['latissimus-dorsi', 'teres-major'] },
  cuff: { name: 'Вращатели плеча', group: 'Плечи', r: ['infraspinatus', 'teres-minor'] },
  erector: { name: 'Разгибатели спины', group: 'Спина', r: ['erector-spinae'] },
  biceps: { name: 'Бицепс', group: 'Руки', r: ['biceps-long-head', 'biceps-short-head'] },
  brach: { name: 'Плечевая мышца', group: 'Руки', r: ['brachialis'] },
  triceps: { name: 'Трицепс', group: 'Руки', r: ['triceps-long-head', 'triceps-lateral-head', 'triceps-medial-head'] },
  forearm: { name: 'Предплечья', group: 'Руки', r: ['brachioradialis', 'wrist-flexors', 'wrist-extensors', 'pronators'] },
  abs: { name: 'Пресс', group: 'Корпус', r: ['upper-abs', 'lower-abs'] },
  obliques: { name: 'Косые живота', group: 'Корпус', r: ['obliques', 'serratus-anterior'] },
  hipflex: { name: 'Сгибатели бедра', group: 'Ноги', r: ['iliopsoas', 'tensor-fasciae-latae', 'sartorius'] },
  glutes: { name: 'Ягодичные', group: 'Ноги', r: ['gluteus-maximus', 'gluteus-medius'] },
  quads: { name: 'Квадрицепс', group: 'Ноги', r: ['rectus-femoris', 'vastus-lateralis', 'vastus-medialis'] },
  hams: { name: 'Бицепс бедра', group: 'Ноги', r: ['biceps-femoris', 'semitendinosus', 'semimembranosus'] },
  adduct: { name: 'Приводящие', group: 'Ноги', r: ['main-adductors', 'gracilis'] },
  calves: { name: 'Икры', group: 'Ноги', r: ['calf-medial-head', 'calf-lateral-head', 'soleus'] }
};
const ZONE_OF = {};
for (const [z, v] of Object.entries(ZONES)) for (const r of v.r) ZONE_OF[r] = z;

const norm = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[«»"()]/g, ' ').replace(/\s+/g, ' ').trim();

const BENCH = { chest: 1, chestUp: 0.5, deltF: 0.5, triceps: 0.5 };
const CURL = { biceps: 1, brach: 0.5, forearm: 0.25 };
const RAISE = { deltS: 1, deltF: 0.25, trapUp: 0.25 };

/** Правила по названию: первое совпавшее побеждает, поэтому частные случаи стоят выше общих. */
const RULES = [
  [/жим ног|жим.*платформ/, { quads: 1, glutes: 0.5, adduct: 0.25 }],
  [/разгибани.*(ног|голен)/, { quads: 1 }],
  [/сгибани.*(ног|голен)/, { hams: 1, calves: 0.25 }],
  [/сведени.*(ног|бедр)/, { adduct: 1 }],
  [/(разведени|отведени).*(ног|бедр)/, { glutes: 1 }],
  [/(подъем|жим).*(носк|икр)|икр/, { calves: 1 }],
  [/румынск|мертв.*тяг|тяг.*прямых ног/, { hams: 1, glutes: 1, erector: 0.5 }],
  [/станов/, { erector: 1, glutes: 1, hams: 0.5, quads: 0.5, trapUp: 0.5, forearm: 0.5 }],
  [/болгар|выпад|зашагив/, { quads: 1, glutes: 1, hams: 0.5, adduct: 0.25 }],
  [/присед|гакк|гак-/, { quads: 1, glutes: 0.5, adduct: 0.5, erector: 0.25 }],
  [/ягодичн|подъем таза/, { glutes: 1, hams: 0.5 }],
  [/гиперэкст/, { erector: 1, glutes: 0.5, hams: 0.5 }],
  [/ко лбу|к лицу|фейс|face/, { deltR: 1, back: 0.5, cuff: 0.5 }],
  [/мах.*наклон|разведени.*наклон.*(стоя|сидя)|обратн.*бабочк|задн.*дельт/, { deltR: 1, back: 0.5 }],
  [/(мах|отведени|кик).*ног/, { glutes: 1, hams: 0.25 }],
  [/перед собой|фронтальн.*(подъем|мах)/, { deltF: 1, deltS: 0.25, chestUp: 0.25 }],
  [/мах|(подъем|разведени).*(через )?сторон/, RAISE],
  [/протяжк|тяга.*подбородк/, { deltS: 1, trapUp: 0.5, biceps: 0.25 }],
  [/шраг/, { trapUp: 1, forearm: 0.25 }],
  [/жим.*(узк)/, { triceps: 1, chest: 0.5, deltF: 0.5 }],
  [/французск|косичк|разгибани.*рук|тяга каната в блоке|трицепс|разгибани.*(блок|канат)/, { triceps: 1 }],
  [/жим арнольда/, { deltF: 1, deltS: 0.5, triceps: 0.5, trapUp: 0.25 }],
  [/армейск|жим.*(вверх|над головой|стоя|плеч)|жим гантелей сидя/, { deltF: 1, deltS: 0.5, triceps: 0.5, trapUp: 0.25 }],
  [/жим.*(наклон|под углом)/, { chestUp: 1, chest: 0.5, deltF: 0.5, triceps: 0.5 }],
  [/сведени|бабочк|кроссовер|разводк|разведени.*леж/, { chest: 1, chestUp: 0.5, deltF: 0.25 }],
  [/брусь/, { chest: 1, triceps: 1, deltF: 0.5 }],
  [/отжим|жим.*(леж|хаммер|груд)|жим штанги|жим гантелей/, BENCH],
  [/молот/, { brach: 1, biceps: 0.5, forearm: 0.5 }],
  [/бицепс|подъем (штанги|гантел)|сгибани.*рук|скамь.*скотт/, CURL],
  [/горизонтальн.*(блок|тяг)|тяга.*(пояс|наклон|т-гриф)|тяга.*горизонт/, { back: 1, lats: 1, biceps: 0.5, deltR: 0.5, forearm: 0.25 }],
  [/подтягив|вертикальн|тяга.*(груд|голов)|пуловер/, { lats: 1, back: 0.5, biceps: 0.5, deltR: 0.25, forearm: 0.25 }],
  [/косые|скручивани.*(бок|поворот)|русск.*скруч/, { obliques: 1, abs: 0.5 }],
  [/планк/, { abs: 1, obliques: 0.5 }],
  [/пресс|скручив|подъем (корпус|ног|туловищ)/, { abs: 1, hipflex: 0.5, obliques: 0.25 }]
];
const BY_GROUP = {
  'Грудь': { chest: 1, chestUp: 0.5 }, 'Спина': { lats: 1, back: 1 }, 'Ноги': { quads: 1, hams: 0.5, glutes: 0.5 },
  'Плечи': { deltF: 0.5, deltS: 0.5, deltR: 0.5 }, 'Бицепс': CURL, 'Трицепс': { triceps: 1 }, 'Пресс': { abs: 1 }, 'Ягодицы': { glutes: 1 }
};
const memo = new Map();

/** { зона: коэффициент } для упражнения. Незнакомое название — по группе; «Кардио» и пустая группа — {}. */
export function exerciseZones(exercise, group = '') {
  const k = exercise + '|' + group;
  if (!memo.has(k)) {
    const n = norm(exercise), rule = RULES.find(([re]) => re.test(n));
    memo.set(k, rule ? rule[1] : BY_GROUP[group] || {});
  }
  return memo.get(k);
}

/**
 * Нагрузка по зонам. sets — подходы { exercise, group, warmup }. Разминка не считается.
 * Возвращает массив по убыванию: [{ zone, name, group, sets, main, level: 1..3, ex: [{ exercise, sets, k }] }].
 * sets — подходы с учётом коэффициента, main — подходы, где мышца целевая. level — доля от самой нагруженной зоны;
 * у целевой мышцы с тремя и более подходами он не ниже 2.
 */
export function muscleLoad(sets) {
  const m = new Map();
  for (const s of sets) {
    if (s.warmup) continue;
    for (const [z, k] of Object.entries(exerciseZones(s.exercise, s.group))) {
      if (!m.has(z)) m.set(z, { zone: z, name: ZONES[z].name, group: ZONES[z].group, sets: 0, main: 0, ex: new Map() });
      const r = m.get(z);
      r.sets += k; if (k === 1) r.main++;
      const e = r.ex.get(s.exercise) || { exercise: s.exercise, sets: 0, k }; e.sets++; r.ex.set(s.exercise, e);
    }
  }
  const out = [...m.values()].sort((a, b) => b.sets - a.sets || b.main - a.main);
  const max = out[0]?.sets || 1;
  for (const r of out) { const q = r.sets / max; r.level = q >= 0.6 ? 3 : q >= 0.28 || r.main >= 3 ? 2 : 1; r.ex = [...r.ex.values()].sort((a, b) => b.k * b.sets - a.k * a.sets); }
  return out;
}

/** Нагрузка для плана (ещё не сделанного): items — [{ exercise, group, sets }]. */
export const planLoad = items => muscleLoad(items.flatMap(i => Array.from({ length: i.sets || 0 }, () => ({ exercise: i.exercise, group: i.group }))));

/* ------------------------------- Схема тела ------------------------------- */

const W = 400.3, H = 1000;
const VIEWS = { front: FRONT, back: BACK };
const LABEL = { front: 'Спереди', back: 'Сзади' };

function viewSVG(view, by, { interactive, animate, box }) {
  const d = VIEWS[view];
  const paths = d.regions.map(([id, p]) => {
    const z = ZONE_OF[id], r = z && by.get(z);
    const delay = animate && r ? ` style="--d:${r.order * 140}ms"` : '';
    return `<path class="bm-r${r ? ' l' + r.level : ''}"${z ? ` data-z="${z}"` : ''}${delay} d="${p}"/>`;
  }).join('');
  return `<svg class="bm-svg" viewBox="${box || `0 0 ${W} ${H}`}" ${interactive ? '' : 'aria-hidden="true"'} focusable="false"><path class="bm-o" d="${d.outline}"/><g>${paths}</g><g transform="translate(${W} 0) scale(-1 1)">${paths}</g></svg>`;
}

/**
 * Схема мышц, HTML. load — результат muscleLoad(). Цвет задаёт CSS-переменная --heat на любом родителе.
 * view: 'both' | 'front' | 'back'. interactive — зоны нажимаются (подключить bindBodyMap). animate — зоны загораются по очереди.
 */
export function bodyMap(load, { view = 'both', interactive = false, animate = false } = {}) {
  const by = new Map(load.map((r, i) => [r.zone, { ...r, order: i }]));
  const label = load.length ? 'Работали мышцы: ' + load.map(r => r.name.toLowerCase()).join(', ') : 'Схема мышц, нагрузки нет';
  const views = view === 'both' ? ['front', 'back'] : [view];
  return `<div class="bm${interactive ? ' bm-i' : ''}${animate ? ' bm-a' : ''}" role="img" aria-label="${esc(label)}">${views.map(v =>
    `<figure class="bm-v">${viewSVG(v, by, { interactive, animate })}${view === 'both' ? `<figcaption>${LABEL[v]}</figcaption>` : ''}</figure>`).join('')}</div>`;
}

/** Нажатия по зонам: onSelect(zone | null). Повторное нажатие или нажатие мимо снимает выбор. */
export function bindBodyMap(root, onSelect) {
  const el = root.querySelector('.bm-i');
  if (!el) return { select() {} };
  let cur = null;
  const select = z => {
    cur = z && z !== cur ? z : null;
    el.classList.toggle('has-sel', !!cur);
    el.querySelectorAll('.bm-r').forEach(p => p.classList.toggle('sel', !!cur && p.dataset.z === cur));
    onSelect && onSelect(cur);
  };
  el.addEventListener('click', e => select(e.target.closest('[data-z]')?.dataset.z || null));
  return { select };
}

const BOX = { up: '30 118 340 340', legs: '60 420 280 280', low: '60 640 280 280' };
const LEG = new Set(['quads', 'hams', 'glutes', 'adduct', 'hipflex', 'calves']);
const BACKISH = new Set(['lats', 'back', 'deltR', 'cuff', 'erector', 'triceps', 'hams', 'glutes', 'calves', 'trapUp']);

/** Маленькая схема одного упражнения: сама выбирает вид (спереди или сзади) и кадр. Декоративная. */
export function miniMap(exercise, group) {
  const z = exerciseZones(exercise, group), main = Object.entries(z).filter(([, k]) => k === 1).map(([k]) => k);
  if (!Object.keys(z).length) return '';
  const lead = main.length ? main : Object.keys(z);
  const view = lead.filter(k => BACKISH.has(k)).length * 2 > lead.length ? 'back' : 'front';
  const box = lead.every(k => k === 'calves') ? BOX.low : lead.every(k => LEG.has(k)) ? BOX.legs : BOX.up;
  const by = new Map(Object.entries(z).map(([k, v]) => [k, { level: v === 1 ? 3 : v >= 0.5 ? 2 : 1, order: 0 }]));
  return `<span class="bm-mini" aria-hidden="true">${viewSVG(view, by, { box })}</span>`;
}

/** Контуры для рисования на canvas: [{ d, level }] — level 0 у ненагруженных, null у фона тела.
 *  Мышцы даны для одной половины: вторую рисуют теми же путями с translate(MAP_SIZE.w, 0) и scale(-1, 1). */
export function mapShapes(view, load) {
  const by = new Map(load.map(r => [r.zone, r.level]));
  const d = VIEWS[view];
  return [{ d: d.outline, level: null }, ...d.regions.map(([id, p]) => ({ d: p, level: by.get(ZONE_OF[id]) || 0 }))];
}
export const MAP_SIZE = { w: W, h: H };

/** Условные подходы для показа: до половины, от 20 — до целого. Точнее оценка всё равно не бывает. */
export const loadLabel = r => fmt(r.sets >= 20 ? Math.round(r.sets) : Math.max(0.5, Math.round(r.sets * 2) / 2), 1);
