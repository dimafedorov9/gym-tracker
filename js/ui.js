// Нижние панели (sheets) и подтверждения.
import { esc } from './util.js';

let openSheet = null;
const X = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m6.5 6.5 11 11m0-11-11 11"/></svg>';
/** Пока шторка открыта, экран под ней недоступен с клавиатуры и для скринридера. */
const lockPage = on => { document.querySelectorAll('#main, .tabbar').forEach(el => { el.inert = on; }); document.documentElement.classList.toggle('sheet-on', on); };

export function sheet({ title, body, onMount, onClose }) {
  closeSheet();
  const back = document.activeElement;
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet-bg"></div>
    <div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1">
      <div class="sheet-head"><div class="sheet-grip"></div><h2>${esc(title)}</h2><button class="icon-btn" data-close aria-label="Закрыть">${X}</button></div>
      <div class="sheet-body">${body}</div>
    </div>`;
  document.body.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('in'));
  const box = wrap.querySelector('.sheet');
  let closed = false;
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  const close = () => {
    if (closed) return;
    closed = true;
    wrap.classList.remove('in');
    setTimeout(() => wrap.remove(), 180);
    document.removeEventListener('keydown', onKey);
    openSheet = null; lockPage(false);
    if (back?.isConnected && wrap.contains(document.activeElement)) back.focus({ preventScroll: true });
    onClose && onClose();
  };
  // шторка ещё уезжает вниз: второе касание не должно сработать ни на её кнопках (удалить подход дважды), ни на экране под ней
  wrap.addEventListener('click', e => { if (closed) { e.stopPropagation(); e.preventDefault(); } }, true);
  document.addEventListener('keydown', onKey);
  wrap.querySelector('.sheet-bg').onclick = close;
  wrap.querySelector('[data-close]').onclick = close;
  bindSwipe(box, close);
  openSheet = close; lockPage(true);
  const first = wrap.querySelector('.sheet-body button, .sheet-body input, .sheet-body textarea');
  if (first && matchMedia('(pointer:fine)').matches) first.focus({ preventScroll: true }); else box.focus({ preventScroll: true });
  onMount && onMount(box, close);
  return close;
}

/** Шапку шторки можно потянуть вниз, чтобы закрыть. */
function bindSwipe(box, close) {
  const head = box.querySelector('.sheet-head');
  let y0 = null, dy = 0;
  head.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; y0 = e.clientY; dy = 0; head.setPointerCapture(e.pointerId); box.style.transition = 'none'; });
  head.addEventListener('pointermove', e => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); box.style.transform = `translateY(${dy}px)`; });
  const end = () => { if (y0 == null) return; y0 = null; box.style.transition = ''; box.style.transform = ''; if (dy > 90) close(); };
  head.addEventListener('pointerup', end); head.addEventListener('pointercancel', end);
}

export function closeSheet() { if (openSheet) openSheet(); }

export function confirmSheet(title, text, okLabel = 'Да', danger = false) {
  return new Promise(resolve => {
    let done = false;
    sheet({
      title,
      body: `<p class="sheet-text">${esc(text)}</p>
        <div class="row-btns"><button class="btn ghost" data-no>Отмена</button><button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${esc(okLabel)}</button></div>`,
      onMount: (el, close) => {
        el.querySelector('[data-yes]').onclick = () => { done = true; close(); resolve(true); };
        el.querySelector('[data-no]').onclick = () => close();
      },
      onClose: () => { if (!done) resolve(false); }
    });
  });
}

export function promptSheet(title, { label = '', value = '', type = 'text', okLabel = 'Готово', inputmode } = {}) {
  return new Promise(resolve => {
    let done = false;
    sheet({
      title,
      body: `<label class="field"><span>${esc(label)}</span><input type="${type}" ${inputmode ? `inputmode="${inputmode}"` : ''} value="${esc(value)}" data-in></label>
        <div class="row-btns"><button class="btn ghost" data-no>Отмена</button><button class="btn primary" data-yes>${esc(okLabel)}</button></div>`,
      onMount: (el, close) => {
        const inp = el.querySelector('[data-in]'); inp.focus(); inp.select();
        const ok = () => { done = true; close(); resolve(inp.value); };
        el.querySelector('[data-yes]').onclick = ok;
        inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); ok(); } };   // иначе Enter «дожмёт» кнопку, на которую вернётся фокус
        el.querySelector('[data-no]').onclick = () => close();
      },
      onClose: () => { if (!done) resolve(null); }
    });
  });
}
