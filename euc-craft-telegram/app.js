'use strict';
/* Мини-приложение Telegram: каталог моноколёс.
   Все тексты, цены и фото лежат в catalog.json — код менять не нужно. */

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const clone = o => JSON.parse(JSON.stringify(o));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeSrc = s => (/^(img\/|data:image\/|https:\/\/)/.test(s || '') ? esc(s) : '');

const app = $('#app'), screen = $('#screen'), dock = $('#dock');

/* ---------- Telegram ---------- */
const tg = window.Telegram && window.Telegram.WebApp;
const inTg = !!(tg && tg.initData);
const tgUser = inTg && tg.initDataUnsafe ? tg.initDataUnsafe.user : null;
const tgTry = fn => { try { if (inTg) fn(); } catch (e) { /* старая версия Telegram */ } };
tgTry(() => { tg.ready(); tg.expand(); });
tgTry(() => { tg.setHeaderColor('#05020c'); tg.setBackgroundColor('#05020c'); });
tgTry(() => tg.disableVerticalSwipes());
tgTry(() => tg.BackButton.onClick(() => back()));
const haptic = kind => tgTry(() => kind === 'ok' ? tg.HapticFeedback.notificationOccurred('success') : tg.HapticFeedback.impactOccurred('light'));

/* ---------- состояние ---------- */
const STATUS = { ask: 'Наличие уточняйте', stock: 'В наличии', order: 'Под заказ', none: 'Нет в наличии' };
const COLORS = { indigo: 'Синий', gold: 'Золотой', maroon: 'Бордовый', plum: 'Тёмно-фиолетовый' };
const SPEC_NAMES = ['Мотор', 'Батарея', 'Макс. скорость', 'Запас хода', 'Вес', 'Колесо'];

let catalog, fileCatalog, fileHash, staleDraft = null, dirty = false;
let cart = {};
const route = { page: 'home', id: null, from: 'home' };
let heroId = null, brandFilter = 'Все';

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* хранилище недоступно */ } }
};

/* черновик правок — в IndexedDB, чтобы помещались фотографии */
function idb(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('wheel-shop', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', mode);
      const req = run(tx.objectStore('kv'));
      tx.oncomplete = () => { open.result.close(); resolve(req.result); };
      tx.onerror = tx.onabort = () => { open.result.close(); reject(tx.error); };
    };
  });
}
const withTimeout = p => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 1500))]);
const draft = {
  get: () => withTimeout(idb('readonly', s => s.get('draft'))).catch(() => null),
  set: v => withTimeout(idb('readwrite', s => s.put(v, 'draft'))),
  del: () => withTimeout(idb('readwrite', s => s.delete('draft'))).catch(() => null)
};

const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };

function normalize(c) {
  c.shop = Object.assign({ name: 'Ваш магазин', tagline: '', manager: '', currency: '₽', adminIds: [], draftMode: false }, c.shop);
  c.products = (c.products || []).map((p, i) => Object.assign({ id: 'item-' + i, brand: '', model: '', price: '', oldPrice: '', status: 'ask', badge: '', color: 'indigo', photos: [], summary: '', description: '', specs: [], hidden: false }, p));
  c.info = c.info || [];
  return c;
}

/* Кто видит карандаш: в Telegram — только администраторы;
   в браузере — пока включён режим черновика или если открыть адрес с ?edit */
const editLink = /[?&]edit\b/.test(location.search) || location.hash === '#edit';
const canEdit = () => inTg
  ? (catalog.shop.adminIds || []).map(String).includes(String(tgUser && tgUser.id))
  : fileCatalog.shop.draftMode || editLink;
const visible = () => catalog.products.filter(p => !p.hidden);
const byId = id => catalog.products.find(p => p.id === id);
const title = p => `${p.brand} ${p.model}`.trim() || 'Без названия';

/* ---------- цены ---------- */
const num = v => { const s = String(v ?? '').replace(/[\s  ]/g, '').replace(',', '.'); return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null; };
const money = n => `${n.toLocaleString('ru-RU')} ${catalog.shop.currency}`;
const priceText = (v, empty = 'Цена по запросу') => num(v) !== null ? money(num(v)) : (String(v || '').trim() || empty);

/* ---------- значки ---------- */
const ICON = {
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.500 6.500l4 4"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
  eye: '<svg viewBox="0 0 24 24"><path d="M2 12s3.500-6 10-6 10 6 10 6-3.500 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.500"/></svg>',
  eyeOff: '<svg viewBox="0 0 24 24"><path d="M2 12s3.500-6 10-6 10 6 10 6-3.500 6-10 6S2 12 2 12zM4 20L20 4"/></svg>',
  bag: '<svg viewBox="0 0 24 24"><path d="M5 8h14l-1.200 12H6.200zM9 10V7a3 3 0 0 1 6 0v3"/></svg>'
};

const plural = (n, [one, few, many]) => n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;
const thumb = p => `<img class="wheel" src="${safeSrc(p.photos[0])}" alt="">`;
const cartCount = () => Object.entries(cart).reduce((n, [id, q]) => n + (byId(id) && !byId(id).hidden ? q : 0), 0);

function topBar(left) {
  return `<header class="bar">${left}
    ${canEdit() ? `<button class="icon-btn" data-edit aria-label="Режим правок">${ICON.edit}</button>` : ''}
    <button class="chip bag" data-go="cart" aria-label="Корзина">${ICON.bag}<b data-num>${cartCount()}</b></button></header>`;
}
const shopChip = () => `<div class="chip brand" data-id-tap><img class="emblem" src="img/logo.webp" alt=""><span>${esc(catalog.shop.name)}</span></div><span class="grow"></span>`;

/* ---------- страницы ---------- */
const pages = {
  home() {
    const list = visible();
    if (!list.length) return { html: topBar(shopChip()) + '<div class="empty">Скоро здесь появятся модели.</div>' };
    if (!list.some(p => p.id === heroId)) heroId = list[0].id;
    const p = byId(heroId);
    const ticks = list.map(x => `<button class="tick" data-open="${esc(x.id)}"><span class="thumb tint t-${esc(x.color)}">${thumb(x)}</span><span><small>${esc(x.brand)}</small><strong>${esc(x.model)}</strong></span></button>`).join('');
    // лента должна быть шире экрана, поэтому повторяем короткий список
    const loop = ticks.repeat(Math.max(1, Math.ceil(3 / list.length)));
    return {
      html: topBar(shopChip()) + `
      <h2 class="in-right">${esc(catalog.shop.tagline || 'Модельный ряд')}</h2>
      <div class="ticker in-right"><div class="ticker-track">${loop}${loop}</div></div>
      <div class="hero">
        <button class="hero-btn" id="heroBtn" data-open="${esc(p.id)}" aria-label="Открыть ${esc(title(p))}">
          <span class="hero-glow"></span>
          <span class="float" id="heroImg">${thumb(p)}</span>
          <i class="glint g1"></i><i class="glint g2"></i><i class="glint g3"></i>
        </button>
      </div>
      <div class="hero-name" id="heroName"><small>${esc(p.brand)}</small>${esc(p.model)}</div>
      <button class="center-title in-up" data-go="catalog" style="--d:.5s">Все модели${ICON.up}</button>
      <div class="rail">${list.map((x, i) => `
        <button class="mini tint t-${esc(x.color)} in-up" style="--d:${.6 + i * .12}s" data-hero="${esc(x.id)}" aria-pressed="${x.id === heroId}">
          ${thumb(x)}<span class="nm">${esc(x.brand)}<br>${esc(x.model)}</span><span class="pr">${esc(priceText(x.price, 'По запросу'))}</span>
        </button>`).join('')}</div>`,
      dock: `<button class="btn primary in-up" id="heroCta" style="--d:.45s;grid-column:1/-1" data-open="${esc(p.id)}">Подробнее <span class="tag">${esc(priceText(p.price))}</span></button>`
    };
  },

  catalog() {
    const brands = ['Все', ...new Set(visible().map(p => p.brand).filter(Boolean))];
    if (!brands.includes(brandFilter)) brandFilter = 'Все';
    const list = visible().filter(p => brandFilter === 'Все' || p.brand === brandFilter);
    return {
      html: topBar('<h1 class="grow">Каталог</h1>') + `
      <div class="peek">
        <p>${list.length} ${plural(list.length, ['модель', 'модели', 'моделей'])}</p>
        <div class="filters">${brands.map(b => `<button data-brand="${esc(b)}" aria-pressed="${b === brandFilter}">${esc(b)}</button>`).join('')}</div>
      </div>
      ${list.length ? `<div class="grid">${list.map((p, i) => `
        <button class="card tint t-${esc(p.color)} in-up ${p.status === 'none' ? 'off' : ''}" style="--d:${i * .07}s" data-open="${esc(p.id)}">
          ${p.badge ? `<span class="flag">${esc(p.badge)}</span>` : ''}
          ${thumb(p)}<span class="br">${esc(p.brand)}</span><span class="nm">${esc(p.model)}</span><span class="pr">${esc(priceText(p.price))}</span>
        </button>`).join('')}</div>` : '<div class="empty">В каталоге пока нет товаров.</div>'}`
    };
  },

  product() {
    const p = byId(route.id);
    if (!p) return pages.catalog();
    const edit = canEdit();
    const specs = p.specs.filter(([k, v]) => k && (v || edit));
    const photos = p.photos.length ? p.photos : [''];
    const backBtn = inTg ? '' : `<button class="icon-btn" data-back aria-label="Назад">${ICON.back}</button>`;
    return {
      html: topBar(`${backBtn}<div class="grow shout">${esc(p.brand)}</div>`) + `
      <div class="stage tint t-${esc(p.color)}" id="stage">
        <div class="slides" id="slides">${photos.map((s, i) => `<div class="slide"><img class="wheel" src="${safeSrc(s)}" alt="${esc(title(p))}, фото ${i + 1}"></div>`).join('')}</div>
        ${photos.length > 1 ? `<div class="dots">${photos.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>` : ''}
      </div>
      <div class="title-row">
        <div class="grow">
          <span class="badge">${esc(STATUS[p.status] || STATUS.ask)}</span>${p.badge ? `<span class="badge">${esc(p.badge)}</span>` : ''}
          <h1>${esc(title(p))}</h1>
          ${p.summary ? `<div class="sub">${esc(p.summary)}</div>` : ''}
        </div>
        <div class="pricebox"><b class="${num(p.price) === null ? 'ask' : ''}">${esc(priceText(p.price, 'По запросу'))}</b>
          ${p.oldPrice ? `<s>${esc(priceText(p.oldPrice))}</s>` : ''}<span>Цена</span></div>
      </div>
      ${specs.length ? `<table class="specs">${specs.map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td>${v ? esc(v) : '<span class="hint">не заполнено</span>'}</td></tr>`).join('')}</table>` : ''}
      ${p.description ? `<div class="text-block">${esc(p.description)}</div>` : edit ? '<div class="text-block hint">Здесь будет описание. Нажмите на карандаш сверху, чтобы добавить текст, цену и фото.</div>' : ''}`,
      dock: `<button class="btn secondary" data-ask="${esc(p.id)}">Спросить</button>
        <button class="btn primary" data-add="${esc(p.id)}" ${p.status === 'none' ? 'disabled style="opacity:.45"' : ''}>В корзину</button>`
    };
  },

  cart() {
    const items = Object.entries(cart).map(([id, q]) => [byId(id), q]).filter(([p]) => p && !p.hidden);
    if (!items.length) return { html: topBar('<h1 class="grow">Корзина</h1>') + '<div class="peek"></div><div class="empty">В корзине пока пусто.<br>Выберите модель в каталоге.<button class="btn primary" data-go="catalog">Открыть каталог</button></div>' };
    const t = totals(items), count = items.reduce((n, [, q]) => n + q, 0);
    return {
      html: topBar('<h1 class="grow">Корзина</h1>') + `<div class="peek"><p>В заказе ${count} ${plural(count, ['товар', 'товара', 'товаров'])}</p></div>` + items.map(([p, q]) => `
        <div class="row">
          <button class="thumb tint t-${esc(p.color)}" data-open="${esc(p.id)}" aria-label="Открыть ${esc(title(p))}">${thumb(p)}</button>
          <div class="grow"><strong>${esc(title(p))}</strong><small>${esc(priceText(p.price))}</small></div>
          <div class="qty"><button data-qty="${esc(p.id)}" data-step="-1" aria-label="Убрать один">−</button><b>${q}</b><button data-qty="${esc(p.id)}" data-step="1" aria-label="Добавить один">+</button></div>
        </div>`).join('') + `<div class="total"><span>Итого</span><span>${esc(t)}</span></div>`,
      dock: '<button class="btn primary" style="grid-column:1/-1" data-order>Оформить заказ</button>'
    };
  },

  info() {
    const edit = canEdit();
    const blocks = catalog.info.filter(b => b.text || edit);
    return {
      html: topBar(shopChip()) + `
      <div class="peek"><h1>Информация</h1>${catalog.shop.tagline ? `<p>${esc(catalog.shop.tagline)}</p>` : ''}</div>
      <div class="stack" style="margin-top:0">${blocks.map((b, i) => `
        <section class="info-card in-up" style="--d:${i * .08}s"><h2>${esc(b.title)}</h2>
          <p class="${b.text ? '' : 'hint'}">${b.text ? esc(b.text) : 'Добавьте текст в режиме правок.'}</p></section>`).join('')}
        <button class="btn primary" data-ask="">Написать менеджеру</button>
      </div>`
    };
  }
};

function totals(items) {
  let sum = 0, unknown = 0;
  items.forEach(([p, q]) => { const n = num(p.price); if (n === null) unknown++; else sum += n * q; });
  if (!sum) return 'по запросу';
  return money(sum) + (unknown ? ' + по запросу' : '');
}

/* ---------- навигация ---------- */
function render(keepScroll) {
  const top = screen.scrollTop;
  const view = pages[route.page]();
  screen.innerHTML = view.html;
  dock.innerHTML = view.dock || '';
  app.dataset.page = route.page;
  screen.style.paddingBottom = view.dock ? 'calc(var(--bottom) + 154px)' : '';
  screen.scrollTop = keepScroll ? top : 0;
  if (keepScroll) $$('.in-up,.in-right,.stage', app).forEach(e => e.style.animation = 'none');
  $$('#nav [data-go]').forEach(b => b.setAttribute('aria-current', b.dataset.go === (route.page === 'product' ? 'catalog' : route.page) ? 'page' : 'false'));
  tgTry(() => route.page === 'home' ? tg.BackButton.hide() : tg.BackButton.show());
  badge();
  const slides = $('#slides');
  if (slides) slides.addEventListener('scroll', () => {
    const i = Math.round(slides.scrollLeft / slides.clientWidth);
    $$('.dots i').forEach((d, n) => d.classList.toggle('on', n === i));
  }, { passive: true });
}

function go(page, id) {
  if (page === 'product' && route.page !== 'product') route.from = route.page;
  route.page = page; route.id = id || null;
  render();
  if (page === 'product') reveal();
}
const back = () => go(route.page === 'product' ? route.from : 'home');

/* вспышка и искры при открытии товара — как раскрытие кристалла в видео */
function reveal() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const f = $('#flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
  const stage = $('#stage'); if (!stage) return;
  const cx = screen.clientWidth / 2, cy = stage.offsetTop + stage.offsetHeight / 2;
  for (let i = 0; i < 22; i++) {
    const s = document.createElement('i'), a = Math.random() * Math.PI * 2, r = 90 + Math.random() * 130;
    s.className = 'spark';
    s.style.cssText = `left:${cx}px;top:${cy}px;--x:${Math.cos(a) * r}px;--y:${Math.sin(a) * r}px;animation-delay:${.12 + Math.random() * .18}s`;
    screen.appendChild(s);
    setTimeout(() => s.remove(), 1400);
  }
}

function setHero(id) {
  if (id === heroId) return go('product', id);
  heroId = id;
  const p = byId(id);
  $('#heroImg').innerHTML = thumb(p);
  $('#heroName').innerHTML = `<small>${esc(p.brand)}</small>${esc(p.model)}`;
  $('#heroBtn').dataset.open = id; $('#heroBtn').setAttribute('aria-label', 'Открыть ' + title(p));
  $('#heroCta').dataset.open = id; $('#heroCta .tag').textContent = priceText(p.price);
  $$('.mini').forEach(m => m.setAttribute('aria-pressed', m.dataset.hero === id));
  haptic();
}

/* ---------- корзина и заказ ---------- */
function badge(bump) {
  const n = cartCount();
  $$('[data-num]').forEach(e => e.textContent = n);
  $$('[data-count]').forEach(e => e.textContent = n || '');
  if (bump) $$('.bag,[data-count]').forEach(e => { e.classList.remove('bump'); void e.offsetWidth; e.classList.add('bump'); });
}
function setQty(id, q) {
  if (q > 0) cart[id] = Math.min(q, 99); else delete cart[id];
  store.set('wheel-cart', cart);
}

let toastTimer;
function toast(text) {
  const t = $('#toast'); t.textContent = text; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 2400);
}

const managerName = () => String(catalog.shop.manager || '').trim().replace(/^(https?:\/\/)?t\.me\//i, '').replace(/^@/, '').replace(/[^A-Za-z0-9_]/g, '');

function send(text, heading) {
  const user = managerName();
  const url = user ? `https://t.me/${user}?text=${encodeURIComponent(text)}` : '';
  if (url && inTg) return tgTry(() => tg.openTelegramLink(url));
  openSheet(heading, `
    ${user ? '' : `<p class="note">${canEdit() ? 'Менеджер ещё не указан. Добавьте его имя пользователя в режиме правок → «Магазин и контакты».' : 'Скопируйте сообщение и отправьте его продавцу.'}</p>`}
    <label class="field"><span>Сообщение</span><textarea id="msg" rows="7">${esc(text)}</textarea></label>
    <div class="actions">
      ${url ? `<a class="btn primary" style="text-decoration:none" href="${esc(url)}" target="_blank" rel="noopener">Открыть чат с @${esc(user)}</a>` : ''}
      <button class="btn secondary" id="copyMsg">Скопировать</button>
    </div>`);
  $('#copyMsg').onclick = () => copy($('#msg').value, $('#msg'));
}

function order() {
  const items = Object.entries(cart).map(([id, q]) => [byId(id), q]).filter(([p]) => p && !p.hidden);
  const lines = items.map(([p, q]) => `• ${title(p)} × ${q} — ${priceText(p.price)}`);
  send(`Здравствуйте! Хочу заказать:\n${lines.join('\n')}\nИтого: ${totals(items)}`, 'Ваш заказ');
}

async function copy(text, field) {
  try { await navigator.clipboard.writeText(text); toast('Скопировано'); }
  catch (e) { if (field) { field.focus(); field.select(); } toast('Выделено — скопируйте вручную'); }
}

/* ---------- шторка ---------- */
const sheetWrap = $('#sheetWrap'), sheet = $('#sheet');
function openSheet(heading, body, onBack) {
  sheet.innerHTML = `<div class="sheet-head">${onBack ? `<button class="icon-btn" id="sheetBack" aria-label="Назад">${ICON.back}</button>` : ''}<h2>${esc(heading)}</h2><button class="icon-btn" data-close aria-label="Закрыть">${ICON.close}</button></div>${body}`;
  sheetWrap.hidden = false;
  sheet.scrollTop = 0;
  if (onBack) $('#sheetBack').onclick = onBack;
}
const closeSheet = () => { sheetWrap.hidden = true; sheet.innerHTML = ''; };

/* кнопка «удалить» срабатывает со второго нажатия */
function confirmTap(btn, run) {
  if (btn.dataset.sure) return run();
  const was = btn.innerHTML;
  btn.dataset.sure = '1'; btn.textContent = 'Нажмите ещё раз';
  setTimeout(() => { delete btn.dataset.sure; btn.innerHTML = was; }, 2500);
}

/* ---------- редактор ---------- */
async function commit(message = 'Сохранено') {
  dirty = true; staleDraft = null;
  render(true);
  try { await draft.set({ base: fileHash, data: catalog }); toast(message); }
  catch (e) { toast('Не сохранилось на устройстве — скачайте catalog.json'); }
}

const field = (label, id, value, extra = '') => `<label class="field"><span>${label}</span><input id="${id}" value="${esc(value)}" ${extra}></label>`;

function editorMenu() {
  openSheet('Режим правок', `
    <p class="note">${dirty ? 'Есть правки, сохранённые только на этом устройстве. Покупатели увидят их после того, как вы скачаете catalog.json и замените файл на хостинге.' : 'Правки сохраняются на этом устройстве. Чтобы их увидели покупатели, скачайте catalog.json и замените файл на хостинге.'}</p>
    ${staleDraft ? '<button class="btn secondary small" id="restore" style="width:100%;margin-bottom:10px">Вернуть мои прошлые правки</button>' : ''}
    <div class="menu">${catalog.products.map((p, i) => `
      <div class="menu-row">
        <button class="name" data-form="${esc(p.id)}">${esc(title(p))}<small>${p.hidden ? 'Скрыт · ' : ''}${esc(priceText(p.price))}</small></button>
        <button class="icon-btn" data-move="${i}" data-step="-1" aria-label="Выше">${ICON.up}</button>
        <button class="icon-btn" data-move="${i}" data-step="1" aria-label="Ниже">${ICON.down}</button>
        <button class="icon-btn" data-hide="${i}" aria-label="${p.hidden ? 'Показать' : 'Скрыть'}">${p.hidden ? ICON.eyeOff : ICON.eye}</button>
      </div>`).join('')}</div>
    <div class="actions">
      <button class="btn primary" id="addItem">Добавить товар</button>
      <button class="btn secondary" id="shopBtn">Магазин и контакты</button>
      <button class="btn secondary" id="infoBtn">Тексты раздела «Информация»</button>
    </div>
    <h3 class="section-label">Публикация</h3>
    <div class="actions" style="margin-top:0">
      <button class="btn secondary" id="download">Скачать catalog.json</button>
      <button class="btn secondary" id="copyAll">Скопировать содержимое файла</button>
      <label class="upload">Загрузить catalog.json<input type="file" id="importFile" accept=".json,application/json"></label>
      <button class="btn danger" id="reset">Сбросить правки</button>
    </div>`);

  $$('[data-form]', sheet).forEach(b => b.onclick = () => productForm(b.dataset.form));
  $$('[data-move]', sheet).forEach(b => b.onclick = () => {
    const i = +b.dataset.move, j = i + +b.dataset.step, a = catalog.products;
    if (j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]];
    const y = sheet.scrollTop; commit('Порядок изменён'); editorMenu(); sheet.scrollTop = y;
  });
  $$('[data-hide]', sheet).forEach(b => b.onclick = () => {
    const p = catalog.products[+b.dataset.hide]; p.hidden = !p.hidden;
    const y = sheet.scrollTop; commit(p.hidden ? 'Товар скрыт' : 'Товар снова виден'); editorMenu(); sheet.scrollTop = y;
  });
  $('#addItem').onclick = () => productForm(null);
  $('#shopBtn').onclick = shopForm;
  $('#infoBtn').onclick = infoForm;
  $('#download').onclick = download;
  $('#copyAll').onclick = () => copy(JSON.stringify(catalog, null, 1));
  $('#importFile').onchange = importFile;
  $('#reset').onclick = e => confirmTap(e.currentTarget, async () => {
    await draft.del(); catalog = clone(fileCatalog); dirty = false; staleDraft = null;
    closeSheet(); go('home'); toast('Правки сброшены');
  });
  const r = $('#restore');
  if (r) r.onclick = () => { catalog = normalize(clone(staleDraft)); commit('Правки возвращены'); editorMenu(); };
}

function productForm(id) {
  const isNew = !id;
  const p = isNew
    ? { id: 'item-' + Date.now().toString(36), brand: '', model: '', price: '', oldPrice: '', status: 'ask', badge: '', color: 'indigo', photos: [], summary: '', description: '', specs: SPEC_NAMES.map(n => [n, '']), hidden: false }
    : clone(byId(id));

  openSheet(isNew ? 'Новый товар' : title(p), `
    <div class="two">${field('Бренд', 'f-brand', p.brand)}${field('Модель', 'f-model', p.model)}</div>
    <div class="two">${field(`Цена, ${esc(catalog.shop.currency)}`, 'f-price', p.price, 'inputmode="decimal" placeholder="по запросу"')}${field('Старая цена', 'f-old', p.oldPrice, 'inputmode="decimal"')}</div>
      <label class="field"><span>Наличие</span><select id="f-status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === p.status ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="field"><span>Цвет карточки</span><select id="f-color">${Object.entries(COLORS).map(([k, v]) => `<option value="${k}" ${k === p.color ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    ${field('Метка на карточке', 'f-badge', p.badge, 'placeholder="Например: Новинка"')}
    ${field('Короткая подпись под названием', 'f-summary', p.summary)}
    <label class="field"><span>Описание</span><textarea id="f-desc" rows="5">${esc(p.description)}</textarea></label>

    <h3 class="section-label">Фотографии</h3>
    <div class="photos" id="photos"></div>
    <label class="check"><input type="checkbox" id="cut" checked> Убирать белый фон у новых фото</label>
    <label class="upload">Добавить фото<input type="file" id="f-file" accept="image/*" multiple></label>

    <h3 class="section-label">Характеристики</h3>
    <div id="specs"></div>
    <button class="btn secondary small" id="addSpec">Добавить строку</button>

    <div class="actions">
      <button class="btn primary" id="save">Сохранить</button>
      ${isNew ? '' : '<button class="btn danger" id="remove">Удалить товар</button>'}
    </div>`, editorMenu);

  const drawPhotos = () => {
    $('#photos').innerHTML = p.photos.map((s, i) => `<div class="ph"><img src="${safeSrc(s)}" alt="Фото ${i + 1}"><div>
      ${i ? `<button data-main="${i}">В обложку</button>` : '<button disabled>★ обложка</button>'}<button data-del="${i}" aria-label="Удалить фото">✕</button></div></div>`).join('');
    $$('[data-main]', sheet).forEach(b => b.onclick = () => { p.photos.unshift(...p.photos.splice(+b.dataset.main, 1)); drawPhotos(); });
    $$('[data-del]', sheet).forEach(b => b.onclick = () => { p.photos.splice(+b.dataset.del, 1); drawPhotos(); });
  };
  const readSpecs = () => { p.specs = $$('.pair', sheet).map(r => $$('input', r).map(i => i.value)); };
  const drawSpecs = () => {
    $('#specs').innerHTML = p.specs.map(([k, v], i) => `<div class="pair"><input value="${esc(k)}" aria-label="Название характеристики" placeholder="Название"><input value="${esc(v)}" aria-label="Значение" placeholder="Значение"><button class="icon-btn" data-spec="${i}" aria-label="Удалить строку">${ICON.close}</button></div>`).join('');
    $$('[data-spec]', sheet).forEach(b => b.onclick = () => { readSpecs(); p.specs.splice(+b.dataset.spec, 1); drawSpecs(); });
  };
  drawPhotos(); drawSpecs();

  $('#addSpec').onclick = () => { readSpecs(); p.specs.push(['', '']); drawSpecs(); };
  $('#f-file').onchange = async e => {
    const files = [...e.target.files]; e.target.value = '';
    const saveBtn = $('#save'); saveBtn.disabled = true;
    for (const f of files) {
      try { p.photos.push(await processImage(f, $('#cut').checked)); }
      catch (err) { toast('Не удалось открыть фото. Попробуйте JPG или PNG'); }
      if (!saveBtn.isConnected) return;
      drawPhotos();
    }
    saveBtn.disabled = false;
  };
  $('#save').onclick = () => {
    readSpecs();
    const v = i => $(i).value.trim();
    Object.assign(p, { brand: v('#f-brand'), model: v('#f-model'), price: v('#f-price'), oldPrice: v('#f-old'), status: v('#f-status'), color: v('#f-color'), badge: v('#f-badge'), summary: v('#f-summary'), description: v('#f-desc') });
    p.specs = p.specs.map(r => r.map(x => x.trim())).filter(r => r[0]);
    if (!p.brand && !p.model) { toast('Укажите бренд или модель'); return $('#f-model').focus(); }
    const i = catalog.products.findIndex(x => x.id === p.id);
    if (i < 0) catalog.products.push(p); else catalog.products[i] = p;
    closeSheet(); commit();
  };
  const remove = $('#remove');
  if (remove) remove.onclick = () => confirmTap(remove, () => {
    catalog.products = catalog.products.filter(x => x.id !== p.id);
    setQty(p.id, 0);
    closeSheet(); if (route.page === 'product') go('catalog'); commit('Товар удалён');
  });
}

function shopForm() {
  const s = catalog.shop;
  openSheet('Магазин и контакты', `
    ${field('Название магазина', 's-name', s.name)}
    ${field('Заголовок на главной', 's-tag', s.tagline)}
    ${field('Telegram менеджера для заказов', 's-manager', s.manager, 'placeholder="@username" autocapitalize="off"')}
    ${field('Валюта', 's-cur', s.currency)}
    ${field('Telegram ID администраторов, через запятую', 's-admins', (s.adminIds || []).join(', '), 'inputmode="numeric"')}
    <p class="note">Внутри Telegram кнопка правок видна только этим ID. Свой ID можно узнать, нажав 5 раз на название магазина в разделе «Информация» внутри Telegram.</p>
    <label class="check"><input type="checkbox" id="s-draft" ${s.draftMode ? 'checked' : ''}> Черновик: карандаш виден всем в браузере</label>
    <p class="note">Перед запуском продаж снимите галочку. Тогда в браузере правки откроются только по адресу с ?edit в конце.</p>
    <div class="actions"><button class="btn primary" id="save">Сохранить</button></div>`, editorMenu);
  $('#save').onclick = () => {
    s.draftMode = $('#s-draft').checked;
    Object.assign(s, { name: $('#s-name').value.trim(), tagline: $('#s-tag').value.trim(), manager: $('#s-manager').value.trim(), currency: $('#s-cur').value.trim(), adminIds: $('#s-admins').value.split(/[,\s]+/).filter(x => /^\d+$/.test(x)) });
    closeSheet(); commit();
  };
}

function infoForm() {
  const blocks = clone(catalog.info);
  openSheet('Раздел «Информация»', `<div id="blocks"></div>
    <button class="btn secondary small" id="addBlock">Добавить блок</button>
    <div class="actions"><button class="btn primary" id="save">Сохранить</button></div>`, editorMenu);
  const read = () => $$('[data-block]', sheet).forEach((el, i) => { blocks[i] = { title: $('input', el).value, text: $('textarea', el).value }; });
  const draw = () => {
    $('#blocks').innerHTML = blocks.map((b, i) => `<div data-block><label class="field"><span>Заголовок</span><input value="${esc(b.title)}"></label>
      <label class="field"><span>Текст</span><textarea rows="4">${esc(b.text)}</textarea></label>
      <button class="btn danger small" data-rm="${i}" style="margin-bottom:14px">Удалить блок</button></div>`).join('');
    $$('[data-rm]', sheet).forEach(btn => btn.onclick = () => confirmTap(btn, () => { read(); blocks.splice(+btn.dataset.rm, 1); draw(); }));
  };
  draw();
  $('#addBlock').onclick = () => { read(); blocks.push({ title: '', text: '' }); draw(); };
  $('#save').onclick = () => { read(); catalog.info = blocks.filter(b => b.title.trim() || b.text.trim()); closeSheet(); commit(); };
}

/* ---------- фото: уменьшение и удаление белого фона ---------- */
function loadImage(file) {
  return new Promise((ok, no) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); ok(img); };
    img.onerror = () => { URL.revokeObjectURL(url); no(new Error('image')); };
    img.src = url;
  });
}

function removeWhite(ctx, w, h) {
  const data = ctx.getImageData(0, 0, w, h), px = data.data;
  const bg = [0, 1, 2].map(c => (px[c] + px[(w - 1) * 4 + c] + px[(h - 1) * w * 4 + c] + px[(w * h - 1) * 4 + c]) / 4);
  if (Math.min(...bg) < 225 || px[3] < 250) return; // фон не белый или уже прозрачный
  const seen = new Uint8Array(w * h), stack = [];
  const push = i => {
    if (seen[i]) return;
    const o = i * 4;
    if (Math.max(Math.abs(px[o] - bg[0]), Math.abs(px[o + 1] - bg[1]), Math.abs(px[o + 2] - bg[2])) > 9) return;
    seen[i] = 1; stack.push(i);
  };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop(), x = i % w;
    px[i * 4 + 3] = 0;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < w * (h - 1)) push(i + w);
  }
  for (let i = w; i < w * (h - 1); i++) if (!seen[i] && (seen[i - 1] || seen[i + 1] || seen[i - w] || seen[i + w])) px[i * 4 + 3] = 150;
  ctx.putImageData(data, 0, 0);
}

async function processImage(file, cut) {
  const img = await loadImage(file);
  const k = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, c.width, c.height);
  if (cut) removeWhite(ctx, c.width, c.height);
  const webp = c.toDataURL('image/webp', .86);
  if (webp.startsWith('data:image/webp')) return webp;
  const opaque = ctx.getImageData(0, 0, 1, 1).data[3] === 255;
  return opaque ? c.toDataURL('image/jpeg', .86) : c.toDataURL('image/png');
}

/* ---------- выгрузка и загрузка файла ---------- */
let saver = null;
if (window.claude && window.claude.use) window.claude.use('downloads').then(d => { saver = d; }).catch(() => {});

async function download() {
  const text = JSON.stringify(catalog, null, 1);
  if (window.claude) {
    if (!saver) return toast('Скачивание недоступно — используйте «Скопировать»');
    try { await saver.save({ filename: 'catalog.json', data: text }); toast('Файл сохранён'); }
    catch (e) { if (e.code !== 'declined') toast('Не удалось скачать — используйте «Скопировать»'); }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = 'catalog.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function importFile(e) {
  const f = e.target.files[0]; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!Array.isArray(data.products)) throw new Error('no products');
    data.products.forEach(p => { p.photos = Array.isArray(p.photos) ? p.photos : []; p.specs = Array.isArray(p.specs) ? p.specs : []; });
    catalog = normalize(data);
    closeSheet(); go('home'); commit('Файл загружен');
  } catch (err) { toast('Это не файл каталога. Выберите catalog.json'); }
}

/* ---------- клики ---------- */
let idTaps = 0;
app.addEventListener('click', e => {
  const el = e.target.closest('[data-go],[data-open],[data-hero],[data-brand],[data-add],[data-qty],[data-ask],[data-order],[data-back],[data-edit],[data-close],[data-id-tap]');
  if (!el) return;
  const d = el.dataset;
  if ('close' in d) return closeSheet();
  if (d.go) { haptic(); return go(d.go); }
  if (d.open) { haptic(); return go('product', d.open); }
  if (d.hero) return setHero(d.hero);
  if (d.brand) { brandFilter = d.brand; return render(); }
  if (d.add) { setQty(d.add, (cart[d.add] || 0) + 1); badge(true); haptic('ok'); return toast('Добавлено в корзину'); }
  if (d.qty) { setQty(d.qty, (cart[d.qty] || 0) + +d.step); haptic(); return render(true); }
  if ('ask' in d) { const p = byId(d.ask); return send(p ? `Здравствуйте! Интересует ${title(p)}. Подскажите цену и наличие.` : 'Здравствуйте! Есть вопрос по моноколёсам.', 'Сообщение менеджеру'); }
  if ('order' in d) return order();
  if ('back' in d) return back();
  if ('edit' in d) return route.page === 'product' ? productForm(route.id) : editorMenu();
  if ('idTap' in d && tgUser && route.page === 'info' && ++idTaps >= 5) { idTaps = 0; toast('Ваш Telegram ID: ' + tgUser.id); }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !sheetWrap.hidden) closeSheet(); });

/* запас для старых WebView без overflow: clip */
[app, screen].forEach(el => el.addEventListener('scroll', () => { if (el.scrollLeft) el.scrollLeft = 0; if (el === app && el.scrollTop) el.scrollTop = 0; }));

/* ---------- звёздное небо ---------- */
function starfield() {
  const c = $('#stars'), ctx = c.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let w, h, stars = [];
  const resize = () => {
    const r = Math.min(2, devicePixelRatio || 1);
    w = app.clientWidth; h = app.clientHeight; c.width = w * r; c.height = h * r; ctx.setTransform(r, 0, 0, r, 0, 0);
    stars = Array.from({ length: 90 }, (_, i) => ({ x: Math.random() * w, y: Math.random() * h, r: i < 6 ? 3 + Math.random() * 3 : .4 + Math.random() * .9, p: Math.random() * 7, s: .4 + Math.random() * 1.2, big: i < 6 }));
    if (still) draw(0);
  };
  let last = 0;
  function draw(t) {
    if (!still) requestAnimationFrame(draw);
    if (t - last < 40 && t) return;
    last = t;
    ctx.clearRect(0, 0, w, h);
    for (const s of stars) {
      const a = .25 + .75 * Math.abs(Math.sin(t / 1000 * s.s + s.p));
      const y = (s.y - t * .004 * s.s % h + h) % h;
      ctx.globalAlpha = s.big ? a * a * .8 : a * .55;
      ctx.fillStyle = '#e9e0ff';
      ctx.beginPath();
      if (s.big) {
        ctx.moveTo(s.x, y - s.r * 1.6);
        ctx.quadraticCurveTo(s.x, y, s.x + s.r * 1.6, y);
        ctx.quadraticCurveTo(s.x, y, s.x, y + s.r * 1.6);
        ctx.quadraticCurveTo(s.x, y, s.x - s.r * 1.6, y);
        ctx.quadraticCurveTo(s.x, y, s.x, y - s.r * 1.6);
      } else ctx.arc(s.x, y, s.r, 0, 7);
      ctx.fill();
    }
  }
  addEventListener('resize', resize);
  resize();
  if (!still) requestAnimationFrame(draw);
}

/* ---------- запуск ---------- */
async function start() {
  starfield();
  try {
    const res = await fetch('catalog.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status);
    const text = await res.text();
    fileHash = hash(text);
    fileCatalog = normalize(JSON.parse(text));
  } catch (e) {
    $('#splash').classList.add('gone');
    screen.innerHTML = '<div class="empty">Не удалось загрузить каталог. Проверьте, что файл catalog.json лежит рядом с index.html, и откройте страницу заново.</div>';
    return;
  }
  catalog = clone(fileCatalog);
  if (canEdit()) {
    const saved = await draft.get();
    if (saved && saved.data) {
      if (saved.base === fileHash) { catalog = normalize(saved.data); dirty = true; }
      else staleDraft = saved.data;
    }
  }
  const savedCart = store.get('wheel-cart', {});
  cart = Object.fromEntries(Object.entries(savedCart || {}).filter(([id, q]) => byId(id) && q > 0));
  $('#splashName').textContent = catalog.shop.name;

  // прямая ссылка на товар: t.me/<бот>/<приложение>?startapp=lynx-s
  const direct = inTg && tg.initDataUnsafe && tg.initDataUnsafe.start_param;
  setTimeout(() => {
    $('#splash').classList.add('gone');
    if (direct && byId(direct) && !byId(direct).hidden) go('product', direct);
    else go('home');
  }, 1500);
}
start();
