/**
 * Gym Tracker — бэкенд на Google Apps Script.
 * Хранит планы, тренировки и подходы в Google Таблице и отдаёт их фронтенду (GitHub Pages).
 *
 * Первый запуск: выбрать функцию setup → Выполнить → посмотреть токен и PIN в журнале.
 * Потом: Развернуть → Новое развёртывание → Веб-приложение (выполнять от моего имени, доступ: все).
 */

var API_VERSION = 1;

var TABLES = {
  sessions: { name: 'Сессии', text: [1, 2, 3, 4, 5, 10], cols: [
    ['id', 'ID'], ['date', 'Дата'], ['plan', 'Тренировка'], ['started', 'Начало'], ['finished', 'Конец'],
    ['duration_min', 'Длительность, мин'], ['rating', 'Оценка (1–5)'], ['comment', 'Комментарий'],
    ['source', 'Источник'], ['updated', 'Изменено']] },
  sets: { name: 'Подходы', text: [1, 2, 3], cols: [
    ['session_id', 'ID сессии'], ['date', 'Дата'], ['plan', 'Тренировка'], ['ex_order', '№'],
    ['exercise', 'Упражнение'], ['group', 'Группа'], ['set_no', 'Подход'], ['weight', 'Вес, кг'],
    ['reps', 'Повторы'], ['target_reps', 'План повт.'], ['warmup', 'Разминка'],
    ['set_note', 'Заметка к подходу'], ['ex_note', 'Заметка к упражнению']] },
  plans: { name: 'Планы', text: [1], cols: [
    ['plan_id', 'ID плана'], ['order', 'Порядок'], ['name', 'Название'], ['active', 'В ротации (1/0)']] },
  items: { name: 'План_упражнения', text: [1], cols: [
    ['plan_id', 'ID плана'], ['order', '№'], ['exercise', 'Упражнение'], ['group', 'Группа'],
    ['sets', 'Подходов'], ['reps', 'Повторов'], ['step', 'Шаг веса, кг'], ['rest_sec', 'Отдых, сек'],
    ['kind', 'Тип (weight/bodyweight)'], ['note', 'Заметка']] },
  body: { name: 'Замеры', text: [1, 2, 11], cols: [
    ['id', 'ID'], ['date', 'Дата'], ['weight', 'Вес, кг'], ['waist', 'Талия, см'], ['chest', 'Грудь, см'],
    ['hips', 'Бёдра, см'], ['arm', 'Бицепс, см'], ['thigh', 'Бедро, см'], ['photos', 'Фото (1/0)'],
    ['note', 'Заметка'], ['updated', 'Изменено']] },
  settings: { name: 'Настройки', text: [1], cols: [['key', 'Ключ'], ['value', 'Значение']] }
};

var DEFAULT_SETTINGS = [
  ['rest_timer', '1'],          // показывать таймер отдыха после подхода
  ['default_rest_sec', '90'],
  ['units', 'кг']
];

/* ============================ Установка ============================ */

function setup() {
  ensureSheets_(true);
  showSecrets();
}

/** Создаёт недостающие листы и заголовки. seedEmpty — наполнить пустые листы из Seed.gs. */
function ensureSheets_(seedEmpty) {
  var ss = getSS_();
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('TOKEN')) props.setProperty('TOKEN', randomToken_(24));
  if (!props.getProperty('ADMIN_PIN')) props.setProperty('ADMIN_PIN', String(Math.floor(1000 + Math.random() * 9000)));

  Object.keys(TABLES).forEach(function (key) {
    var t = TABLES[key];
    var sh = ss.getSheetByName(t.name);
    var isNew = !sh;
    if (!sh) sh = ss.insertSheet(t.name);
    var labels = t.cols.map(function (c) { return c[1]; });
    sh.getRange(1, 1, 1, labels.length).setValues([labels]).setFontWeight('bold').setBackground('#eef1f4');
    sh.setFrozenRows(1);
    t.text.forEach(function (col) { sh.getRange(1, col, sh.getMaxRows(), 1).setNumberFormat('@'); });
    if (seedEmpty && (isNew || sh.getLastRow() < 2)) {
      var seed = null;
      if (key === 'settings') seed = DEFAULT_SETTINGS;
      else if (typeof SEED !== 'undefined' && SEED[key]) seed = SEED[key];
      if (seed && seed.length) writeRows_(sh, seed, labels.length);
    }
    sh.autoResizeColumns(1, labels.length);
  });

  var def = ss.getSheetByName('Sheet1') || ss.getSheetByName('Лист1');
  if (def && def.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(def);
}

/** Показать токен и PIN админа в журнале выполнения. */
function showSecrets() {
  var p = PropertiesService.getScriptProperties();
  Logger.log('TOKEN (вставить в приложение при первом входе): ' + p.getProperty('TOKEN'));
  Logger.log('ADMIN_PIN (для режима администратора): ' + p.getProperty('ADMIN_PIN'));
}

/** Сменить PIN админа: поменяйте значение и запустите функцию. */
function setAdminPin() {
  PropertiesService.getScriptProperties().setProperty('ADMIN_PIN', '1234');
  showSecrets();
}

/**
 * Догрузить историю из Seed.gs в уже настроенную таблицу.
 * Добавляет только тренировки, которых ещё нет (по ID), существующие не трогает.
 * Запускать после замены файла Seed.gs на новую версию. Можно запускать повторно.
 */
function importSeed() {
  if (typeof SEED === 'undefined') throw new Error('Нет файла Seed.gs');
  ensureSheets_();
  var added = withLock_(function () {
    var have = {};
    readRows_('sessions').forEach(function (r) { have[String(r[0])] = 1; });
    var newSess = SEED.sessions.filter(function (r) { return !have[String(r[0])]; });
    var ids = {};
    newSess.forEach(function (r) { ids[String(r[0])] = 1; });
    var newSets = SEED.sets.filter(function (r) { return ids[String(r[0])]; });
    writeRows_(sheet_('sessions'), newSess, TABLES.sessions.cols.length);
    writeRows_(sheet_('sets'), newSets, TABLES.sets.cols.length);
    sortByDate_('sessions', 2, [3]);
    sortByDate_('sets', 2, [4, 7]);
    var haveB = {};
    readRows_('body').forEach(function (r) { haveB[String(r[0])] = 1; });
    var newBody = (SEED.body || []).filter(function (r) { return !haveB[String(r[0])]; });
    writeRows_(sheet_('body'), newBody, TABLES.body.cols.length);
    sortByDate_('body', 2, []);
    return { sessions: newSess.length, sets: newSets.length, body: newBody.length };
  });
  Logger.log('Добавлено тренировок: ' + added.sessions + ', подходов: ' + added.sets + ', замеров: ' + added.body);
}

/** Заменить планы тренировок на планы из Seed.gs (история не меняется). */
function resetPlansFromSeed() {
  withLock_(function () {
    replaceAll_('plans', SEED.plans);
    replaceAll_('items', SEED.items);
  });
  Logger.log('Планы обновлены: ' + SEED.plans.map(function (p) { return p[2]; }).join(', '));
}

function sortByDate_(key, dateCol, thenCols) {
  var sh = sheet_(key), last = sh.getLastRow();
  if (last < 3) return;
  var spec = [{ column: dateCol, ascending: true }].concat(thenCols.map(function (c) { return { column: c, ascending: true }; }));
  sh.getRange(2, 1, last - 1, TABLES[key].cols.length).sort(spec);
}

/** Выпустить новый токен (старые устройства придётся заново подключить). */
function rotateToken() {
  PropertiesService.getScriptProperties().setProperty('TOKEN', randomToken_(24));
  showSecrets();
}

/* ============================== API ============================== */

function doGet(e) {
  return json_({ ok: true, app: 'gym-tracker', version: API_VERSION, hint: 'Используйте POST' });
}

function doPost(e) {
  var req;
  try { req = JSON.parse(e.postData.contents); }
  catch (err) { return json_({ ok: false, error: 'Неверный JSON' }); }

  var props = PropertiesService.getScriptProperties();
  if (!req.token || req.token !== props.getProperty('TOKEN')) return json_({ ok: false, error: 'auth', message: 'Неверный токен' });

  var adminOk = !!req.pin && String(req.pin) === String(props.getProperty('ADMIN_PIN'));
  var adminActions = { deleteSession: 1, savePlans: 1, saveSettings: 1 };
  if (adminActions[req.action] && !adminOk) return json_({ ok: false, error: 'admin', message: 'Неверный PIN администратора' });

  try {
    switch (req.action) {
      case 'ping': return json_({ ok: true, version: API_VERSION });
      case 'checkAdmin': return json_({ ok: adminOk, error: adminOk ? null : 'admin', message: adminOk ? '' : 'Неверный PIN' });
      case 'bootstrap': return json_({ ok: true, data: bootstrap_() });
      case 'saveSession': return json_(withLock_(function () { return saveSession_(req.payload); }));
      case 'saveSessions': return json_(withLock_(function () { return saveSessions_(req.payload.items || []); }));
      case 'deleteSession': return json_(withLock_(function () { return deleteSession_(req.payload.id); }));
      case 'saveBody': return json_(withLock_(function () { return saveBody_(req.payload); }));
      case 'deleteBody': return json_(withLock_(function () { upsertBy_('body', req.payload.id, []); return { ok: true }; }));
      case 'savePlans': return json_(withLock_(function () { return savePlans_(req.payload); }));
      case 'saveSettings': return json_(withLock_(function () { return saveSettings_(req.payload); }));
      default: return json_({ ok: false, error: 'Неизвестное действие: ' + req.action });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

/* ============================ Логика ============================ */

function bootstrap_() {
  var out = {};
  Object.keys(TABLES).forEach(function (k) {
    out[k] = { cols: TABLES[k].cols.map(function (c) { return c[0]; }), rows: readRows_(k) };
  });
  return out;
}

function saveSession_(p) {
  if (!p || !p.session || !p.session.id) throw new Error('Нет данных тренировки');
  var s = p.session;
  s.updated = new Date().toISOString();
  var sessRow = rowFromObj_('sessions', s);
  var setRows = (p.sets || []).map(function (x) {
    x.session_id = s.id; x.date = s.date; x.plan = s.plan;
    return rowFromObj_('sets', x);
  });
  upsertBy_('sessions', s.id, [sessRow]);
  upsertBy_('sets', s.id, setRows);
  return { ok: true, id: s.id, sets: setRows.length };
}

/** Пакетное сохранение (очередь с телефона, импорт из текста): одна перезапись листа на все тренировки. */
function saveSessions_(items) {
  if (!items.length) return { ok: true, count: 0 };
  var now = new Date().toISOString(), ids = {}, sessRows = [], setRows = [];
  items.forEach(function (p) {
    var s = p.session;
    if (!s || !s.id) throw new Error('Нет данных тренировки');
    s.updated = now; ids[String(s.id)] = 1;
    sessRows.push(rowFromObj_('sessions', s));
    (p.sets || []).forEach(function (x) {
      x.session_id = s.id; x.date = s.date; x.plan = s.plan;
      setRows.push(rowFromObj_('sets', x));
    });
  });
  replaceIds_('sessions', ids, sessRows);
  replaceIds_('sets', ids, setRows);
  if (items.length > 1) { sortByDate_('sessions', 2, [3]); sortByDate_('sets', 2, [4, 7]); }
  return { ok: true, count: items.length };
}

function replaceIds_(key, ids, newRows) {
  var sh = sheet_(key), n = TABLES[key].cols.length, rows = readRows_(key);
  var kept = rows.filter(function (r) { return !ids[String(r[0])]; });
  if (kept.length === rows.length) { writeRows_(sh, newRows, n); return; }
  rewrite_(sh, kept.concat(newRows), n, rows.length);
}

function saveBody_(items) {
  var now = new Date().toISOString(), ids = {}, rows = [];
  (items || []).forEach(function (b) {
    if (!b || !b.id || !b.date) throw new Error('Нет даты замера');
    b.updated = now; ids[String(b.id)] = 1; rows.push(rowFromObj_('body', b));
  });
  replaceIds_('body', ids, rows);
  if (rows.length) sortByDate_('body', 2, []);
  return { ok: true, count: rows.length };
}

function deleteSession_(id) {
  upsertBy_('sessions', id, []);
  upsertBy_('sets', id, []);
  return { ok: true };
}

function savePlans_(p) {
  replaceAll_('plans', (p.plans || []).map(function (o) { return rowFromObj_('plans', o); }));
  replaceAll_('items', (p.items || []).map(function (o) { return rowFromObj_('items', o); }));
  return { ok: true };
}

function saveSettings_(obj) {
  var rows = Object.keys(obj || {}).map(function (k) { return [k, String(obj[k])]; });
  replaceAll_('settings', rows);
  return { ok: true };
}

/* ========================== Хранилище ========================== */

function getSS_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

function sheet_(key) {
  var sh = getSS_().getSheetByName(TABLES[key].name);
  if (!sh) {
    // лист появился в новой версии (например, «Замеры») — создаём без повторного setup()
    ensureSheets_(false);
    sh = getSS_().getSheetByName(TABLES[key].name);
  }
  return sh;
}

function readRows_(key) {
  var sh = sheet_(key), n = TABLES[key].cols.length, last = sh.getLastRow();
  if (last < 2) return [];
  var tz = Session.getScriptTimeZone();
  return sh.getRange(2, 1, last - 1, n).getValues()
    .filter(function (r) { return String(r[0]) !== ''; })
    .map(function (r) {
      return r.map(function (v, i) {
        if (v instanceof Date) return Utilities.formatDate(v, tz, i === 1 ? 'yyyy-MM-dd' : "yyyy-MM-dd'T'HH:mm:ss");
        return v;
      });
    });
}

function rowFromObj_(key, o) {
  return TABLES[key].cols.map(function (c) {
    var v = o[c[0]];
    return (v === undefined || v === null) ? '' : v;
  });
}

function writeRows_(sh, rows, n) {
  if (!rows.length) return;
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, n).setValues(rows);
}

/** Заменяет все строки, у которых первая колонка == id, на newRows (или удаляет). */
function upsertBy_(key, id, newRows) {
  var sh = sheet_(key), n = TABLES[key].cols.length;
  var rows = readRows_(key);
  var kept = rows.filter(function (r) { return String(r[0]) !== String(id); });
  if (kept.length === rows.length) { writeRows_(sh, newRows, n); return; }
  rewrite_(sh, kept.concat(newRows), n, rows.length);
}

function replaceAll_(key, rows) {
  var sh = sheet_(key);
  rewrite_(sh, rows, TABLES[key].cols.length, Math.max(sh.getLastRow() - 1, 0));
}

function rewrite_(sh, rows, n, oldCount) {
  if (oldCount > 0) sh.getRange(2, 1, oldCount, n).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, n).setValues(rows);
}

/* ============================ Утилиты ============================ */

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function randomToken_(len) {
  var a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789', s = '';
  for (var i = 0; i < len; i++) s += a.charAt(Math.floor(Math.random() * a.length));
  return s;
}
