// Офлайн-кэш оболочки приложения. Сеть в приоритете, кэш — запасной вариант.
const V = '4';                                   // номер выкладки: тот же, что ?v=… в index.html
const CACHE = 'gym-tracker-v' + V;
const CODE = ['css/fonts.css', 'css/tokens.css', 'css/app.css', 'css/workout.css', 'css/result.css', 'css/premium.css',
  'js/app.js', 'js/api.js', 'js/store.js', 'js/calc.js', 'js/charts.js', 'js/ui.js', 'js/util.js', 'js/textfmt.js',
  'js/workout.js', 'js/plates.js', 'js/result.js', 'js/share.js', 'js/year.js', 'js/logo.js', 'js/muscles.js', 'js/bodymap-data.js'];
const SHELL = ['./', 'index.html', 'manifest.webmanifest',
  'icon.svg', 'favicon-32.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png',
  'fonts/sofia-sans-cyrillic-wght-normal.woff2', 'fonts/sofia-sans-latin-wght-normal.woff2', 'fonts/sofia-sans-sym-wght-normal.woff2',
  'fonts/sofia-sans-extra-condensed-cyrillic-wght-normal.woff2', 'fonts/sofia-sans-extra-condensed-latin-wght-normal.woff2',
  ...CODE.map(u => `${u}?v=${V}`)];

self.addEventListener('install', e => {
  // cache: 'reload' — взять файлы с сервера, а не из HTTP-кэша: иначе после обновления новая страница может получить старые стили
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('gym-tracker-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

/** Сеть есть, но не отвечает (подвал зала): ждём WAIT мс и берём файл из кэша; следующие файлы той же загрузки уже не ждут. */
const WAIT = 4000;
let slowUntil = 0;

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;   // запросы к таблице и чужие адреса не трогаем
  let answered = false;
  // no-cache — спросить сервер, не изменился ли файл, а не верить HTTP-кэшу
  const net = fetch(req, { cache: 'no-cache' }).then(res => {
    answered = true; slowUntil = 0;
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  });
  const late = new Promise(r => setTimeout(r, Date.now() < slowUntil ? 0 : WAIT)).then(() => {
    if (answered) return net;
    slowUntil = Date.now() + 15000;
    return caches.match(req).then(r => r || net);   // точный адрес с номером: старое с новым не смешается
  });
  const saved = () => caches.match(req, { ignoreSearch: true }).then(r => r || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()));
  e.respondWith(Promise.race([net, late]).catch(saved));
});
