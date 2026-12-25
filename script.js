/* ============================================================================
   ARNISHOP — логика витрины
   ----------------------------------------------------------------------------
   Модуль отвечает за:
     • рендер карточек и фильтрацию по категориям;
     • поиск по названию и описанию;
     • корзину: добавление, количество, удаление, сохранение в localStorage;
     • промокоды с пересчётом итоговой суммы;
     • оформление заказа с валидацией и экраном успеха;
     • формирование ссылок Telegram для «Купить в 1 клик» и «Отправить заказ».
   Все данные берутся из products.js — править контент нужно там.
   ========================================================================== */

import {
  TELEGRAM_USERNAME,
  TELEGRAM_URL,
  CATEGORIES,
  CATEGORY_LABELS,
  DELIVERY_OPTIONS,
  CATALOG,
  REVIEWS,
  getProductById,
  formatPrice,
  findPromoCode,
  normalizePromoCode,
  getDeliveryOption,
  calculateDelivery,
  FREE_DELIVERY_FROM,
  DEFAULT_CITY,
  LEGAL_INFO,
  LEGAL_DOCUMENTS,
  getLegalDocument,
  fillLegalTemplate,
  TG_BOT_TOKEN,
  TG_CHAT_ID,
  TG_API_BASE,
  WEB3FORMS_KEY,
} from "./products.js";

/* ============================================================================
   КОНСТАНТЫ ХРАНИЛИЩА
   ========================================================================== */
const STORAGE_KEYS = {
  cart: "arnishop:cart:v1",
  promo: "arnishop:promo:v1",
  customer: "arnishop:customer:v1",
  delivery: "arnishop:delivery:v1",
  order: "arnishop:last-order:v1",
};

const MAX_QTY = 99;

/* ============================================================================
   СОСТОЯНИЕ ПРИЛОЖЕНИЯ
   ========================================================================== */

/* Корзина — массив позиций: { productId, variantId, qty }.
   Вариант входит в ключ позиции, поэтому разные комплектации
   одного товара лежат отдельными строками. */
let cart = [];

/* Выбранные варианты в карточках: { [productId]: variantId }. */
const selectedVariants = {};

/* Активный промокод: { code, discount, description } | null. */
let activePromo = null;

/* Идёт отправка заказа в Telegram — защита от повторных нажатий. */
let submitInFlight = false;

/* Идёт отправка вопроса из чата поддержки — защита от дублей. */
let chatInFlight = false;

/* Текущее состояние интерфейса. */
const state = {
  category: "all",
  query: "",
  deliveryId: DELIVERY_OPTIONS[0] ? DELIVERY_OPTIONS[0].id : "",
  lastFocused: null,
  /* Город, определённый по IP при загрузке. Пока null — считаем по Владивостоку. */
  detectedCity: null,
  cityWasDetected: false,
};

/* ============================================================================
   ГОРОД ПОКУПАТЕЛЯ
   ----------------------------------------------------------------------------
   Город влияет на стоимость и срок доставки, поэтому он нужен и до того,
   как покупатель откроет корзину. Берём его из поля ввода; если поле ещё
   пустое — подставляем город, определённый по IP.
   ========================================================================== */

/** Город из поля «Город» или автоопределённый/дефолтный. */
function getBuyerCity() {
  const fromInput = ($("#customerCity")?.value || "").trim();
  if (fromInput) return fromInput;
  return state.detectedCity || DEFAULT_CITY;
}

/** Почтовый индекс из поля «Индекс» (может быть пустым). */
function getBuyerIndex() {
  return ($("#customerIndex")?.value || "").trim();
}

/* ============================================================================
   ХЕЛПЕРЫ DOM
   ========================================================================== */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

/**
 * Безопасное создание элемента с атрибутами и содержимым.
 * Используется везде, чтобы не собирать HTML через innerHTML со строкшими данными.
 */
function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);

  Object.entries(attrs).forEach(([key, value]) => {
    if (value === null || value === undefined || value === false) return;

    if (key === "class") {
      node.className = value;
    } else if (key === "text") {
      node.textContent = value;
    } else if (key === "html") {
      node.innerHTML = value;
    } else if (key === "dataset") {
      Object.entries(value).forEach(([dataKey, dataValue]) => {
        node.dataset[dataKey] = dataValue;
      });
    } else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else {
      node.setAttribute(key, value);
    }
  });

  const list = Array.isArray(children) ? children : [children];
  list.forEach((child) => {
    if (child === null || child === undefined || child === false) return;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  });

  return node;
}

/** Иконка из SVG-спрайта. */
function icon(name, extraClass = "icon") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", extraClass);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

/* ============================================================================
   БЕЗОПАСНАЯ РАБОТА С localStorage
   В приватном режиме Safari хранилище может бросать исключения,
   поэтому каждое обращение обёрнуто в try/catch.
   ========================================================================== */
function storageGet(key, fallback = null) {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw);
  } catch (error) {
    return fallback;
  }
}

function storageSet(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    /* Хранилище недоступно — продолжаем работать в памяти. */
  }
}

function storageRemove(key) {
  try {
    window.localStorage.removeItem(key);
  } catch (error) {
    /* Игнорируем: удалять нечего. */
  }
}

/* Строковое значение без пробелов по краям; null/undefined → "". */
function cleanValue(value) {
  return String(value ?? "").trim();
}

/* ============================================================================
   ФОРМИРОВАНИЕ ССЫЛОК TELEGRAM
   ========================================================================== */

/**
 * Проверяет, можно ли отправлять сообщения через Telegram Bot API.
 * Токен бота теперь живёт на стороне Cloudflare Worker, поэтому в браузере
 * TG_BOT_TOKEN пустой — это норма, а не ошибка. Достаточно, чтобы был задан
 * TG_API_BASE (адрес воркера). Токен в клиенте поддерживается как аварийный
 * вариант: без воркера (например, с VPN) запрос уйдёт напрямую в api.telegram.org.
 */
function isTelegramDeliveryConfigured() {
  return Boolean(cleanValue(TG_API_BASE)) || Boolean(cleanValue(TG_BOT_TOKEN));
}

/**
 * Собирает адрес метода Telegram Bot API через Cloudflare Worker.
 *
 * Токена в браузере нет, поэтому путь получается вида
 * https://patient-salad-86ee.frugnom.workers.dev/bot/sendMessage —
 * воркер сам подставляет токен бота у себя на сервере и пересылает запрос
 * в api.telegram.org. Если TG_BOT_TOKEN всё-таки задан, путь будет обычным:
 * /bot<token>/sendMessage.
 */
function buildTelegramApiUrl(method) {
  const base = cleanValue(TG_API_BASE).replace(/\/+$/, "");
  const token = cleanValue(TG_BOT_TOKEN);
  const path = token ? `bot${token}` : "bot";
  return `${base}/${path}/${method}`;
}

/**
 * Экранирует пользовательские данные для parse_mode: "HTML".
 * Telegram принимает только &lt; &gt; &amp;, а любой «сырой» символ <
 * или & ломает разметку и заставляет API вернуть 400.
 */
function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Курсивная строка, если значение есть, иначе «—». */
function htmlValue(value, fallback = "—") {
  const text = String(value ?? "").trim();
  return text ? escapeHtml(text) : fallback;
}

/**
 * Строит ссылку вида https://t.me/{ник}?text=закодированный текст.
 * Использует encodeURIComponent, чтобы эмодзи, переносы строк
 * и кириллица корректно открывались в Telegram.
 */
function buildTelegramLink(text) {
  const base = `https://t.me/${TELEGRAM_USERNAME}`;
  if (!text) return base;
  return `${base}?text=${encodeURIComponent(text)}`;
}

/** Текст для «Купить в 1 клик» с карточки товара. */
function buildQuickBuyText(product, variant) {
  return `Здравствуйте! Хочу заказать в ARNISHOP: ${product.name} (${variant.label}) — ${formatPrice(variant.price)}`;
}

/** Применяет ссылки на все элементы с data-telegram-link. */
function initTelegramLinks() {
  $$("[data-telegram-link]").forEach((node) => {
    const text = node.dataset.telegramText || "";
    node.setAttribute("href", buildTelegramLink(text));
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  });

  const supportLink = $("#supportTelegramLink");
  if (supportLink) {
    supportLink.textContent = `Telegram-чат @${TELEGRAM_USERNAME}`;
  }
}

/* ============================================================================
   РАСЧЁТ КОРЗИНЫ
   ========================================================================== */

/** Позиции с данными товара и варианта (для рендера и подсчётов). */
function getCartLines() {
  return cart
    .map((line) => {
      const product = getProductById(line.productId);
      if (!product) return null;
      const variant = product.variants.find((item) => item.id === line.variantId);
      if (!variant) return null;
      return {
        ...line,
        product,
        variant,
        lineTotal: variant.price * line.qty,
        oldLineTotal: variant.oldPrice ? variant.oldPrice * line.qty : variant.price * line.qty,
      };
    })
    .filter(Boolean);
}

/** Пересчитывает все суммы по текущей корзине и промокоду. */
function calculateTotals() {
  const lines = getCartLines();

  const itemsCount = lines.reduce((sum, line) => sum + line.qty, 0);
  const subtotal = lines.reduce((sum, line) => sum + line.lineTotal, 0);

  const discount = activePromo ? Math.round(subtotal * activePromo.discount) : 0;
  const discountedSubtotal = subtotal - discount;

  /* Стоимость и срок зависят от города/индекса покупателя и количества
     единиц товара — считаем их тем же вызовом, что и интерфейс. */
  const deliveryInfo = lines.length
    ? calculateDelivery(
        state.deliveryId,
        discountedSubtotal,
        itemsCount,
        getBuyerCity(),
        getBuyerIndex()
      )
    : null;

  const delivery = deliveryInfo ? deliveryInfo.price : 0;
  const total = discountedSubtotal + delivery;

  return {
    lines,
    itemsCount,
    subtotal,
    discount,
    delivery,
    deliveryInfo,
    discountedSubtotal,
    total,
  };
}

/** Выбранная опция доставки. */
function getSelectedDelivery() {
  return DELIVERY_OPTIONS.find((option) => option.id === state.deliveryId) || DELIVERY_OPTIONS[0];
}

/* ============================================================================
   ОТРИСОВКА КАРТОЧЕК ТОВАРОВ
   ========================================================================== */

/**
 * Создаёт карточку товара.
 * @param {object} product — товар из CATALOG
 */
function createCard(product) {
  const variantId = selectedVariants[product.id] || product.variants[0].id;
  const variant = product.variants.find((item) => item.id === variantId) || product.variants[0];

  const card = el("article", { class: "card", dataset: { id: product.id } });

  /* --- Медиа с бейджем --- */
  const images = getGalleryImages(product);
  const hasManyPhotos = images.length > 1;

  /* Первое фото зависит от выбранного варианта (цвета) */
  const startIndex = hasManyPhotos ? Math.max(0, resolveVariantImageIndex(product, variant, images)) : 0;

  const mediaBtn = el("button", {
    class: "card__media",
    type: "button",
    "aria-label": `Подробнее о ${product.name}`,
    dataset: { action: "details" },
  }, [
    el("img", {
      src: images[startIndex] || product.image,
      alt: product.name,
      width: "800",
      height: "600",
      loading: "lazy",
      decoding: "async",
    }),
  ]);

  if (product.badge) {
    const label = product.badge === "new" ? "Новинка" : "Хит";
    const badgeClass = product.badge === "new" ? "badge badge--new card__badge" : "badge card__badge";
    mediaBtn.append(el("span", { class: badgeClass, text: label }));
  }

  /* Обёртка: фото-кнопка + стрелки и точки для листания без открытия модалки.
     Стрелки вынесены из <button>, иначе получились бы кнопки внутри кнопки
     (невалидный HTML и поломанные клики). */
  /* Начальный слайд: 0 при обычном рендере. Если вариантов нет —
     тоже 0. Значение сразу кладём в data-slide-index, чтобы первый клик
     по «›» переключил 0 → 1, а по «‹» — 0 → последний. */
  const initialSlide = Number(startIndex) || 0;
  const media = el(
    "div",
    {
      class: "card__media-wrap",
      dataset: { gallery: product.id, index: String(initialSlide), slideIndex: String(initialSlide) },
    },
    [mediaBtn]
  );

  if (hasManyPhotos) {
    media.classList.add("has-gallery");

    media.append(
      el("button", {
        class: "card__arrow card__arrow--prev",
        type: "button",
        dataset: { action: "card-prev" },
        "aria-label": `Предыдущее фото: ${product.name}`,
        text: "‹",
      }),
      el("button", {
        class: "card__arrow card__arrow--next",
        type: "button",
        dataset: { action: "card-next" },
        "aria-label": `Следующее фото: ${product.name}`,
        text: "›",
      })
    );

    /* Мини-индикаторы (точки) внизу картинки */
    const dots = el("div", { class: "card__dots", role: "group", "aria-label": "Фотографии товара" });
    images.forEach((src, index) => {
      dots.append(
        el("button", {
          class: `card__dot${index === startIndex ? " is-active" : ""}`,
          type: "button",
          dataset: { action: "card-dot", index: String(index) },
          "aria-label": `Фото ${index + 1} из ${images.length}`,
          "aria-current": index === startIndex ? "true" : "false",
        })
      );
    });
    media.append(dots);
  }

  /* --- Тело карточки --- */
  const body = el("div", { class: "card__body" });

  body.append(el("p", { class: "card__cat", text: CATEGORY_LABELS[product.category] || "" }));
  body.append(el("h3", { class: "card__title", text: product.name }));

  /* Цена — обновляется при смене варианта */
  const priceRow = el("p", { class: "card__price", dataset: { role: "price" } });
  const priceValue = el("span", { class: "card__now", text: formatPrice(variant.price) });
  priceRow.append(priceValue);
  if (variant.oldPrice) {
    priceRow.append(el("s", { class: "card__old", text: formatPrice(variant.oldPrice) }));
  }
  body.append(priceRow);

  /* Варианты */
  if (product.variants.length > 1) {
    const variantsWrap = el("div", { class: "card__variants" });
    variantsWrap.append(el("span", { class: "card__variants-label", text: "Вариант" }));

    const pills = el("div", { class: "pills", role: "group", "aria-label": "Выбор варианта" });
    product.variants.forEach((item) => {
      const isActive = item.id === variant.id;
      const pill = el("button", {
        class: `pill${isActive ? " is-active" : ""}`,
        type: "button",
        dataset: { action: "variant", variant: item.id },
        "aria-pressed": isActive ? "true" : "false",
        text: item.label,
      });
      pills.append(pill);
    });

    variantsWrap.append(pills);
    body.append(variantsWrap);
  }

  /* Кнопки */
  const actions = el("div", { class: "card__actions" });

  const buttons = el("div", { class: "card__buttons" });

  const addBtn = el("button", {
    class: "btn btn--primary",
    type: "button",
    dataset: { action: "add" },
  }, [
    /* Длинная и короткая подписи: CSS показывает нужную по ширине экрана,
       чтобы на телефоне текст не выталкивал кнопку Telegram за край */
    el("span", { class: "btn-label btn-label--full", text: "Добавить в корзину" }),
    el("span", { class: "btn-label btn-label--short", text: "В корзину", "aria-hidden": "true" }),
  ]);

  /* Кнопка «Купить в 1 клик» — компактная, с иконкой Telegram.
     Текст подписи доступен скринридерам через aria-label. */
  const tgBtn = el("a", {
    class: "btn btn--tg card__tg",
    href: buildTelegramLink(buildQuickBuyText(product, variant)),
    target: "_blank",
    rel: "noopener noreferrer",
    "aria-label": `Купить в 1 клик: ${product.name}, ${variant.label}`,
    title: "Купить в 1 клик",
    dataset: { action: "quick-buy" },
  }, [icon("telegram")]);

  buttons.append(addBtn, tgBtn);
  actions.append(buttons);

  actions.append(
    el("button", {
      class: "card__more",
      type: "button",
      dataset: { action: "details" },
      text: "Подробнее",
    })
  );

  body.append(actions);
  card.append(media, body);

  return card;
}

/**
 * Показывает в карточке каталога фото по индексу (с циклом).
 * Обновляет картинку, счётчик текущей точки и активные индикаторы.
 *
 * @param {Element} card — карточка .card в сетке
 * @param {object} product — товар
 * @param {number} index — желаемый индекс фото
 */
function showCardPhoto(card, product, index) {
  const wrap = card?.querySelector(".card__media-wrap");
  if (!wrap) return;

  const images = getGalleryImages(product);
  if (!images.length) return;

  /* Циклическое листание: с последнего — на первое и наоборот */
  const total = images.length;
  const requested = Number(index);
  const safe = Number.isFinite(requested) ? Math.trunc(requested) : 0;
  const next = ((safe % total) + total) % total;
  wrap.dataset.index = String(next);
  /* Дублируем в slideIndex — так значение переживает смену разметки */
  wrap.dataset.slideIndex = String(next);

  const img = wrap.querySelector("img");
  if (img) {
    const src = images[next];
    if (img.getAttribute("src") !== src) {
      img.setAttribute("src", src);
      img.alt = `${product.name} — фото ${next + 1} из ${total}`;
      /* Короткий fade, чтобы смена не была резкой */
      img.style.animation = "none";
      void img.offsetWidth;
      img.style.animation = "";
    }
  }

  wrap.querySelectorAll(".card__dot").forEach((dot, i) => {
    const isActive = i === next;
    dot.classList.toggle("is-active", isActive);
    dot.setAttribute("aria-current", isActive ? "true" : "false");
  });
}

/** Текущий список товаров с учётом фильтра и поиска. */
function getVisibleProducts() {
  const query = state.query.trim().toLowerCase();

  return CATALOG.filter((product) => {
    const matchesCategory = state.category === "all" || product.category === state.category;
    if (!matchesCategory) return false;
    if (!query) return true;

    const haystack = [product.name, product.short, product.description, CATEGORY_LABELS[product.category]]
      .join(" ")
      .toLowerCase();

    return haystack.includes(query);
  });
}

/** Перерисовывает витрину каталога. */
function renderCatalog() {
  const grid = $("#productGrid");
  const empty = $("#catalogEmpty");
  const count = $("#catalogCount");
  if (!grid) return;

  const products = getVisibleProducts();

  /* Новые элементы создаются без hover-состояния — старые удаляются
     вместе с replaceChildren, поэтому «залипнуть» нечему. */
  grid.replaceChildren(...products.map(createCard));

  /* Каскадное появление карточек: работает и при смене фильтра/поиска */
  revealGridItems(grid);

  if (empty) empty.hidden = products.length > 0;

  if (count) {
    const word = products.length === 1 ? "товар" : products.length < 5 ? "товара" : "товаров";
    count.textContent = `Показано ${products.length} ${word}`;
  }
}

/** Перерисовывает блок «Новинки» (товары с бейджем new). */
function renderNewArrivals() {
  const grid = $("#newGrid");
  if (!grid) return;

  const items = CATALOG.filter((product) => product.badge === "new");
  grid.replaceChildren(...items.map(createCard));
  revealGridItems(grid);
}

/** Создаёт табы категорий. */
function renderTabs() {
  const tabs = $("#categoryTabs");
  if (!tabs) return;

  tabs.replaceChildren(
    ...CATEGORIES.map((category) => {
      const isActive = category.id === state.category;
      return el("button", {
        class: `tab${isActive ? " is-active" : ""}`,
        type: "button",
        role: "tab",
        "aria-selected": isActive ? "true" : "false",
        dataset: { category: category.id },
        text: category.label,
      });
    })
  );
}

/** Обновляет активный таб без полной перерисовки. */
function syncTabs() {
  $$("#categoryTabs .tab").forEach((tab) => {
    const isActive = tab.dataset.category === state.category;
    tab.classList.toggle("is-active", isActive);
    tab.setAttribute("aria-selected", isActive ? "true" : "false");
  });
}

/* ============================================================================
   КОРЗИНА — МУТАЦИИ
   ========================================================================== */

/** Сохраняет корзину в localStorage. */
function persistCart() {
  storageSet(STORAGE_KEYS.cart, cart);
}

/**
 * Добавляет товар в корзину.
 * @param {string} productId
 * @param {string} variantId
 * @param {number} qty
 */
function addToCart(productId, variantId, qty = 1) {
  const product = getProductById(productId);
  if (!product) return;

  const variant = product.variants.find((item) => item.id === variantId) || product.variants[0];
  const existing = cart.find((line) => line.productId === product.id && line.variantId === variant.id);

  if (existing) {
    existing.qty = Math.min(MAX_QTY, existing.qty + qty);
  } else {
    cart.push({ productId: product.id, variantId: variant.id, qty: Math.min(MAX_QTY, qty) });
  }

  persistCart();
  renderCart();
  showToast(`${product.name} — добавлено`);
}

/** Меняет количество позиции. delta может быть +1 / -1. */
function changeQty(productId, variantId, delta) {
  const line = cart.find((item) => item.productId === productId && item.variantId === variantId);
  if (!line) return;

  const next = line.qty + delta;

  if (next <= 0) {
    removeFromCart(productId, variantId);
    return;
  }

  line.qty = Math.min(MAX_QTY, next);
  persistCart();
  renderCart();
}

/** Удаляет позицию из корзины. */
function removeFromCart(productId, variantId) {
  const line = cart.find((item) => item.productId === productId && item.variantId === variantId);
  cart = cart.filter((item) => !(item.productId === productId && item.variantId === variantId));
  persistCart();
  renderCart();

  if (line) {
    const product = getProductById(productId);
    if (product) showToast(`${product.name} — удалено из корзины`);
  }
}

/* ============================================================================
   КОРЗИНА — ОТРИСОВКА
   ========================================================================== */

/** Создаёт строку товара в корзине. */
function createCartItem(line) {
  const item = el("li", { class: "cart-item", dataset: { product: line.product.id, variant: line.variant.id } });

  const media = el("div", { class: "cart-item__media" }, [
    el("img", {
      src: line.product.image,
      alt: line.product.name,
      width: "72",
      height: "72",
      loading: "lazy",
      decoding: "async",
    }),
  ]);

  const info = el("div", { class: "cart-item__info" });
  info.append(el("p", { class: "cart-item__title", text: line.product.name }));
  info.append(el("p", { class: "cart-item__variant", text: line.variant.label }));

  const priceText = line.variant.oldPrice
    ? formatPrice(line.lineTotal)
    : formatPrice(line.variant.price);

  info.append(el("p", { class: "cart-item__price", text: priceText }));

  /* Количество и удаление */
  const controls = el("div", { class: "cart-item__controls" });

  const qty = el("div", { class: "qty", role: "group", "aria-label": `Количество: ${line.product.name}` });

  const minusBtn = el("button", {
    class: "qty__btn",
    type: "button",
    dataset: { action: "qty-minus" },
    "aria-label": `Уменьшить количество ${line.product.name}`,
  }, [icon("minus", "icon icon--sm")]);

  const plusBtn = el("button", {
    class: "qty__btn",
    type: "button",
    dataset: { action: "qty-plus" },
    "aria-label": `Увеличить количество ${line.product.name}`,
  }, [icon("plus", "icon icon--sm")]);

  if (line.qty >= MAX_QTY) plusBtn.disabled = true;

  qty.append(minusBtn, el("span", { class: "qty__value", text: String(line.qty), "aria-live": "polite" }), plusBtn);

  const removeBtn = el("button", {
    class: "remove-btn",
    type: "button",
    dataset: { action: "remove" },
    "aria-label": `Удалить ${line.product.name} из корзины`,
    title: "Удалить",
  }, [icon("trash", "icon icon--sm")]);

  const side = el("div", { class: "cart-item__side" }, [removeBtn]);

  controls.append(qty);
  info.append(controls);

  item.append(media, info, side);
  return item;
}

/** Отрисовывает корзину целиком: список, итоги, счётчик. */
function renderCart() {
  const totals = calculateTotals();

  /* Счётчик в шапке */
  const counter = $("#cartCount");
  if (counter) {
    const previousCount = counter.dataset.count || "0";
    counter.textContent = String(totals.itemsCount);
    counter.hidden = totals.itemsCount === 0;
    counter.dataset.count = String(totals.itemsCount);

    /* Пульсируем только когда товаров стало больше (добавление),
       а не при удалении или простой перерисовке. */
    if (totals.itemsCount > Number(previousCount)) pulseCartCount();
  }

  /* Подзаголовок */
  const subtitle = $("#cartSubtitle");
  if (subtitle) {
    const word = totals.itemsCount === 1 ? "товар" : totals.itemsCount < 5 ? "товара" : "товаров";
    subtitle.textContent = totals.itemsCount ? `${totals.itemsCount} ${word}` : "Пока пусто";
  }

  /* Переключение экранов */
  const isEmpty = totals.lines.length === 0;
  const cartEmpty = $("#cartEmpty");
  const cartMain = $("#cartMain");
  const cartFoot = $("#cartFoot");

  if (cartEmpty) cartEmpty.hidden = !isEmpty;
  if (cartMain) cartMain.hidden = isEmpty;
  if (cartFoot) cartFoot.hidden = isEmpty;

  /* Список товаров */
  const list = $("#cartList");
  if (list) {
    list.replaceChildren(...totals.lines.map(createCartItem));
  }

  /* Итоги */
  const setText = (selector, text) => {
    const node = $(selector);
    if (node) node.textContent = text;
  };

  setText("#cartSubtotal", formatPrice(totals.subtotal));
  setText(
    "#cartDelivery",
    totals.delivery === 0 ? "Бесплатно" : formatPrice(totals.delivery)
  );
  setText("#cartTotal", formatPrice(totals.total));

  /* Срок доставки рядом с суммой в итогах */
  const deliveryDays = $("#cartDeliveryDays");
  if (deliveryDays) {
    const info = totals.deliveryInfo;
    const isPickupOption = info && info.option && info.option.id === "pickup";
    deliveryDays.textContent =
      !info || isPickupOption ? "" : `${info.zone.title} · ${info.days} дн.`;
    deliveryDays.hidden = !deliveryDays.textContent;
  }

  /* Плашка о бесплатной доставке от порога.
     Показываем, сколько не хватает, чтобы покупатель видел выгоду. */
  const freeHint = $("#freeDeliveryHint");
  if (freeHint) {
    const remaining = FREE_DELIVERY_FROM - totals.discountedSubtotal;
    if (totals.lines.length === 0 || remaining <= 0) {
      freeHint.hidden = true;
    } else {
      freeHint.hidden = false;
      freeHint.textContent = `До бесплатной доставки — ${formatPrice(remaining)}`;
    }
  }

  const discountRow = $("#discountRow");
  if (discountRow) {
    discountRow.hidden = totals.discount <= 0;
    if (activePromo && totals.discount > 0) {
      setText("#discountLabel", `Скидка по промокоду ${activePromo.code}`);
      setText("#cartDiscount", `−${formatPrice(totals.discount)}`);
    }
  }

  /* Кнопки Telegram/заказа активны только при наличии товаров */
  const telegramBtn = $("#telegramOrderBtn");
  if (telegramBtn) telegramBtn.disabled = isEmpty;

  /* Во время отправки кнопку не трогаем — иначе её можно нажать повторно */
  const submitBtn = $("#submitOrderBtn");
  if (submitBtn && !submitInFlight) submitBtn.disabled = isEmpty;

  /* Пересчитываем цены и сроки в кнопках выбора доставки при каждом
     изменении города, индекса или количества товаров. */
  renderDeliveryOptions();
}

/* ============================================================================
   ПРОМОКОДЫ
   ========================================================================== */

/** Обновляет визуальную подсказку под полем промокода. */
function setPromoMessage(text, type = "") {
  const msg = $("#promoMsg");
  if (!msg) return;

  msg.textContent = text;
  msg.classList.remove("is-ok", "is-error");
  if (type === "ok") msg.classList.add("is-ok");
  if (type === "error") msg.classList.add("is-error");
}

/** Применяет промокод по введённой строке. */
function applyPromo(rawCode) {
  const input = $("#promoInput");
  const code = normalizePromoCode(rawCode);

  if (!code) {
    setPromoMessage("Введите промокод", "error");
    input?.focus();
    return;
  }

  const promo = findPromoCode(code);

  if (!promo) {
    activePromo = null;
    storageRemove(STORAGE_KEYS.promo);
    setPromoMessage("Такого промокода нет — проверьте написание", "error");
    renderCart();
    return;
  }

  if (getCartLines().length === 0) {
    setPromoMessage("Сначала добавьте товары в корзину", "error");
    return;
  }

  activePromo = { code: promo.code, discount: promo.discount };
  storageSet(STORAGE_KEYS.promo, activePromo);

  const percent = Math.round(promo.discount * 100);
  setPromoMessage(`Промокод ${promo.code} активирован: скидка ${percent}%`, "ok");

  if (input) input.value = promo.code;

  renderCart();
}

/* ============================================================================
   ДОСТАВКА
   ========================================================================== */

/** Рисует список вариантов доставки. */
function renderDeliveryOptions() {
  const container = $("#deliveryOptions");
  if (!container) return;

  const totals = calculateTotals();
  const city = getBuyerCity();
  const index = getBuyerIndex();

  container.replaceChildren(
    ...DELIVERY_OPTIONS.map((option) => {
      /* Считаем каждую опцию по её собственному тарифу,
         а не только выбранную — иначе у невыбранной не будет цены. */
      const calc = calculateDelivery(option.id, totals.discountedSubtotal, totals.itemsCount, city, index);
      const isChecked = option.id === state.deliveryId;

      /* Сдвоенная цена и срок прямо в кнопке выбора:
         «550 р. · 7–10 дн.» или «Бесплатно · 7–10 дн.» */
      const priceText =
        calc.option && calc.option.id === "pickup"
          ? "Бесплатно"
          : calc.isFree
            ? "Бесплатно"
            : formatPrice(calc.price);

      const daysText = calc.option && calc.option.id === "pickup" ? "сегодня" : `${calc.days} дн.`;

      /* Подсказка под названием: регион и пояснение бесплатной доставки */
      const hintParts = [option.hint];
      if (calc.option && calc.option.id !== "pickup") {
        hintParts.push(calc.zone.title);
      }

      const label = el("label", { class: "delivery-option" }, [
        el("input", {
          type: "radio",
          name: "delivery",
          value: option.id,
          checked: isChecked ? "checked" : null,
        }),
        el("span", { class: "delivery-option__label" }, [
          el("strong", { text: option.label }),
          el("small", { text: hintParts.join(" · ") }),
        ]),
        el("span", { class: "delivery-option__price" }, [
          el("span", {
            class: `delivery-option__amount${calc.isFree ? " is-free" : ""}`,
            text: priceText,
          }),
          el("span", { class: "delivery-option__days", text: daysText }),
        ]),
      ]);

      return label;
    })
  );
}

/* ============================================================================
   ОФОРМЛЕНИЕ ЗАКАЗА
   ========================================================================== */

/** Собирает данные формы. Contact необязателен, остальные поля
    читаются всегда — адрес нужен только при доставке СДЭК/Почтой. */
function readCustomerForm() {
  return {
    name: ($("#customerName")?.value || "").trim(),
    phone: ($("#customerPhone")?.value || "").trim(),
    contact: ($("#customerContact")?.value || "").trim(),
    city: ($("#customerCity")?.value || "").trim(),
    address: ($("#customerAddress")?.value || "").trim(),
    index: ($("#customerIndex")?.value || "").trim(),
    comment: ($("#customerComment")?.value || "").trim(),
  };
}

/** Показывает ошибку поля (и снимает её при пустом message). */
function setFieldError(inputId, errorId, message) {
  const input = $(`#${inputId}`);
  const error = $(`#${errorId}`);
  const field = input?.closest(".field");

  if (message) {
    field?.classList.add("is-invalid");
    if (input) input.setAttribute("aria-invalid", "true");
    if (error) {
      error.textContent = message;
      error.hidden = false;
    }
  } else {
    field?.classList.remove("is-invalid");
    if (input) input.removeAttribute("aria-invalid");
    if (error) {
      error.textContent = "";
      error.hidden = true;
    }
  }
}

/** Проверяет телефон: допускаются цифры, пробелы, скобки, дефис и «+». */
function isValidPhone(value) {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15;
}

/** Проверяет контакт: @username/username Telegram или email.
    Поле необязательное, поэтому пустая строка считается валидной. */
function isValidContact(value) {
  if (!value) return true;
  if (/^@?[a-zA-Z0-9_]{4,32}$/.test(value)) return true;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

/** Индекс Почты России: ровно 6 цифр. */
function isValidIndex(value) {
  return /^\d{6}$/.test(value);
}

/**
 * Отражает выбранный способ доставки в форме:
 * показывает/скрывает блок адреса, меняет подписи полей
 * и переключает обязательность индекса.
 */
function syncAddressBlock() {
  const option = getDeliveryOption(state.deliveryId);
  const block = $("#addressBlock");
  const needsAddress = Boolean(option && option.needsAddress);

  if (block) block.hidden = !needsAddress;

  if (!needsAddress) {
    /* При самовывозе чистим поля адреса и снимаем ошибки,
       чтобы они не мешали отправке и не попадали в сообщение. */
    ["customerCity", "customerAddress", "customerIndex"].forEach((id) => {
      const input = $(`#${id}`);
      if (input) input.value = "";
    });
    setFieldError("customerCity", "cityError", "");
    setFieldError("customerAddress", "addressError", "");
    setFieldError("customerIndex", "indexError", "");
    return;
  }

  const addressLabelText = $("#addressLabelText");
  if (addressLabelText && option.addressLabel) {
    addressLabelText.textContent = option.addressLabel;
  }

  const addressInput = $("#customerAddress");
  if (addressInput && option.addressPlaceholder) {
    addressInput.setAttribute("placeholder", option.addressPlaceholder);
  }

  const indexRequired = $("#indexRequired");
  const indexOptional = $("#indexOptional");
  if (indexRequired) indexRequired.hidden = !option.indexRequired;
  if (indexOptional) indexOptional.hidden = Boolean(option.indexRequired);

  /* Поле адреса при самовывозе не нужно — его больше нет в DOM-потоке */
  setFieldError("customerIndex", "indexError", "");
}

/**
 * Валидирует видимые обязательные поля.
 * Возвращает true, если можно отправлять заказ.
 * При false — подсвечивает все проблемные поля и ставит фокус на первое.
 */
function validateForm() {
  const option = getDeliveryOption(state.deliveryId);
  const data = readCustomerForm();
  let valid = true;

  /* --- Получатель (всегда обязателен) --- */
  if (!data.name) {
    setFieldError("customerName", "nameError", "Укажите ФИО получателя");
    valid = false;
  } else if (data.name.length < 3 || !/\s/.test(data.name)) {
    setFieldError("customerName", "nameError", "Укажите фамилию и имя");
    valid = false;
  } else {
    setFieldError("customerName", "nameError", "");
  }

  if (!data.phone) {
    setFieldError("customerPhone", "phoneError", "Укажите телефон");
    valid = false;
  } else if (!isValidPhone(data.phone)) {
    setFieldError("customerPhone", "phoneError", "Введите телефон из 10–15 цифр");
    valid = false;
  } else {
    setFieldError("customerPhone", "phoneError", "");
  }

  if (!isValidContact(data.contact)) {
    setFieldError("customerContact", "contactError", "Укажите username в Telegram или email");
    valid = false;
  } else {
    setFieldError("customerContact", "contactError", "");
  }

  /* --- Адрес (только для СДЭК и Почты России) --- */
  if (option && option.needsAddress) {
    if (!data.city) {
      setFieldError("customerCity", "cityError", "Укажите город");
      valid = false;
    } else {
      setFieldError("customerCity", "cityError", "");
    }

    if (!data.address) {
      setFieldError("customerAddress", "addressError", "Укажите адрес доставки");
      valid = false;
    } else {
      setFieldError("customerAddress", "addressError", "");
    }

    if (option.indexRequired) {
      if (!data.index) {
        setFieldError("customerIndex", "indexError", "Укажите почтовый индекс");
        valid = false;
      } else if (!isValidIndex(data.index)) {
        setFieldError("customerIndex", "indexError", "Индекс — 6 цифр");
        valid = false;
      } else {
        setFieldError("customerIndex", "indexError", "");
      }
    } else if (data.index && !isValidIndex(data.index)) {
      /* Индекс для СДЭК необязателен, но если указан — проверяем формат */
      setFieldError("customerIndex", "indexError", "Индекс — 6 цифр");
      valid = false;
    } else {
      setFieldError("customerIndex", "indexError", "");
    }
  }

  if (valid) {
    storageSet(STORAGE_KEYS.customer, data);
  } else {
    /* Прокручиваем к первому проблемному полю и фокусируем его */
    const firstInvalid = $("#checkoutForm .field.is-invalid .field__input");
    if (firstInvalid) {
      firstInvalid.focus({ preventScroll: true });
      firstInvalid.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  return valid;
}

/** Проверяет форму и при ошибке показывает уведомление. */
function ensureFormValid() {
  if (validateForm()) return true;
  showToast("Заполните обязательные поля");
  return false;
}

/** Генерирует номер заказа формата ARN-240622-4821. */
function generateOrderNumber() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  const date = `${String(now.getFullYear()).slice(2)}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const suffix = String(Math.floor(Math.random() * 9000) + 1000);
  return `ARN-${date}-${suffix}`;
}

/** Полный адрес доставки одной строкой (с индексом, если он есть). */
function formatDeliveryAddress(customer, option) {
  if (!option || !option.needsAddress) {
    return option?.pickupAddress || "Самовывоз";
  }

  const parts = [customer.city, customer.address].filter(Boolean);
  const address = parts.join(", ");
  return customer.index ? `${customer.index}, ${address}` : address;
}

/**
 * Собирает структурированный текст заказа для письма (Web3Forms).
 * Структура: состав заказа → итоги → доставка → получатель → комментарий.
 * Работает по снимку заказа, поэтому не зависит от состояния корзины,
 * которая очищается сразу после оформления.
 *
 * @param {object} order — снимок заказа (см. createOrderSnapshot)
 */
function buildOrderMessageText(order) {
  const { totals, option, customer, number } = order;
  const lines = [];

  lines.push("🛍 ЗАКАЗ В ARNISHOP");
  lines.push(`Номер заказа: ${number}`);
  lines.push("");

  /* --- Состав заказа --- */
  lines.push("📦 СОСТАВ ЗАКАЗА");
  totals.lines.forEach((line, index) => {
    lines.push(
      `${index + 1}. ${line.product.name} — ${line.variant.label} × ${line.qty} = ${formatPrice(line.lineTotal)}`
    );
  });
  lines.push("");

  /* --- Итоги --- */
  lines.push("💰 ИТОГИ");
  lines.push(`Товары: ${formatPrice(totals.subtotal)}`);

  if (order.promo && totals.discount > 0) {
    const percent = Math.round(order.promo.discount * 100);
    lines.push(`Промокод ${order.promo.code} (−${percent}%): −${formatPrice(totals.discount)}`);
  } else {
    lines.push("Промокод: не применён");
  }

  const deliveryText = totals.delivery === 0 ? "бесплатно" : formatPrice(totals.delivery);
  lines.push(`Доставка: ${deliveryText}`);
  lines.push(`ИТОГО: ${formatPrice(totals.total)}`);
  lines.push("");

  /* --- Доставка --- */
  lines.push("🚚 ДОСТАВКА");
  lines.push(`Способ: ${option ? option.label : "—"}`);
  if (order.deliveryZone) lines.push(`Регион: ${order.deliveryZone}`);
  lines.push(`Стоимость доставки: ${deliveryText}`);
  if (order.deliveryDays) lines.push(`Срок: ${order.deliveryDays} дн.`);
  lines.push(`Адрес: ${order.address || "—"}`);
  lines.push("");

  /* --- Получатель --- */
  lines.push("👤 ПОЛУЧАТЕЛЬ");
  lines.push(`ФИО: ${customer.name || "—"}`);
  lines.push(`Телефон: ${customer.phone || "—"}`);
  lines.push(`Телеграм/email: ${customer.contact || "не указан"}`);

  /* --- Комментарий --- */
  if (customer.comment) {
    lines.push("");
    lines.push("📝 КОММЕНТАРИЙ");
    lines.push(customer.comment);
  }

  return lines.join("\n");
}

/**
 * Собирает то же содержимое заказа, но в HTML-разметке Telegram.
 * Поддерживаются только теги, которые понимает parse_mode "HTML":
 * <b>, <i>, <s>, <u>, <code>, <pre>, <a href="">.
 *
 * @param {object} order — снимок заказа (см. createOrderSnapshot)
 */
function buildOrderMessageHtml(order) {
  const { totals, option, customer, number } = order;
  const parts = [];

  parts.push("🛍 <b>НОВЫЙ ЗАКАЗ В ARNISHOP</b>");
  parts.push(`<b>№ ${escapeHtml(number)}</b>`);
  parts.push("");

  /* --- Состав заказа --- */
  parts.push("📦 <b>Состав заказа</b>");
  totals.lines.forEach((line, index) => {
    parts.push(
      `${index + 1}. <b>${escapeHtml(line.product.name)}</b>\n` +
        `    ${escapeHtml(line.variant.label)} × ${line.qty} = ${formatPrice(line.lineTotal)}`
    );
  });
  parts.push("");

  /* --- Итоги --- */
  parts.push("💰 <b>Итоги</b>");
  parts.push(`Товары: ${formatPrice(totals.subtotal)}`);

  if (order.promo && totals.discount > 0) {
    const percent = Math.round(order.promo.discount * 100);
    parts.push(`Промокод <code>${escapeHtml(order.promo.code)}</code> (−${percent}%): −${formatPrice(totals.discount)}`);
  } else {
    parts.push("Промокод: не применён");
  }

  const deliveryText = totals.delivery === 0 ? "бесплатно" : formatPrice(totals.delivery);
  parts.push(`Доставка: ${deliveryText}`);
  parts.push(`<b>ИТОГО: ${formatPrice(totals.total)}</b>`);
  parts.push("");

  /* --- Доставка --- */
  parts.push("🚚 <b>Доставка</b>");
  parts.push(`Способ: ${htmlValue(option ? option.label : "")}`);
  if (order.deliveryZone) parts.push(`Регион: ${escapeHtml(order.deliveryZone)}`);
  parts.push(`Стоимость доставки: ${deliveryText}`);
  if (order.deliveryDays) parts.push(`Срок: ${escapeHtml(order.deliveryDays)} дн.`);
  parts.push(`Адрес: ${htmlValue(order.address)}`);
  parts.push("");

  /* --- Получатель --- */
  parts.push("👤 <b>Получатель</b>");
  parts.push(`ФИО: ${htmlValue(customer.name)}`);
  parts.push(`Телефон: ${htmlValue(customer.phone)}`);
  parts.push(`Telegram/Email: ${htmlValue(customer.contact, "не указан")}`);

  /* --- Комментарий --- */
  if (customer.comment) {
    parts.push("");
    parts.push("📝 <b>Комментарий клиента</b>");
    parts.push(escapeHtml(customer.comment));
  }

  return parts.join("\n");
}

/** Открывает Telegram с текстом заказа (после проверки формы). */
function sendOrderToTelegram() {
  if (getCartLines().length === 0) {
    showToast("Корзина пуста");
    return;
  }

  if (!ensureFormValid()) return;

  /* Кнопка в корзине открывает уже заполненное сообщение в чате продавца —
     дубль на случай, если фоновые каналы заблокированы у покупателя. */
  const order = createOrderSnapshot(generateOrderNumber());
  const url = buildTelegramLink(buildOrderMessageText(order));
  window.open(url, "_blank", "noopener,noreferrer");
}

/**
 * Снимок заказа «на момент оформления».
 * Важно: корзина и промокод очищаются при показе экрана успеха,
 * поэтому все данные фиксируем заранее — иначе итоги превратятся в ноль.
 */
function createOrderSnapshot(number) {
  const totals = calculateTotals();
  const option = getSelectedDelivery();
  const customer = readCustomerForm();

  return {
    number,
    totals,
    option,
    customer,
    promo: activePromo ? { ...activePromo } : null,
    address: formatDeliveryAddress(customer, option),
    /* Рассчитанные стоимость и срок доставки — уходят в Telegram и на почту */
    deliveryInfo: totals.deliveryInfo,
    deliveryPrice: totals.delivery,
    deliveryDays: totals.deliveryInfo ? totals.deliveryInfo.days : "",
    deliveryZone: totals.deliveryInfo ? totals.deliveryInfo.zone.title : "",
    unitsCount: totals.itemsCount,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Читает JSON-ответ, не падая на пустом или невалидном теле
 * (например, HTML-странице ошибки от прокси).
 */
async function readJsonSafe(response) {
  try {
    return await response.json();
  } catch (error) {
    return null;
  }
}

/**
 * Канал 1 — Telegram через Cloudflare Worker.
 * Воркер проксирует запрос в Telegram Bot API, поэтому заказы доходят
 * из России без VPN.
 * Возвращает { channel, ok, error } — никогда не бросает исключений.
 */
async function deliverOrderToTelegram(order) {
  if (!isTelegramDeliveryConfigured()) {
    return { channel: "telegram", ok: false, error: "Telegram не настроен" };
  }

  const url = buildTelegramApiUrl("sendMessage");
  const text = buildOrderMessageHtml(order);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: TG_CHAT_ID,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        text,
      }),
    });

    const data = await readJsonSafe(response);

    if (!response.ok || !data || data.ok !== true) {
      const description = data && data.description ? data.description : `HTTP ${response.status}`;
      return { channel: "telegram", ok: false, error: description };
    }

    return { channel: "telegram", ok: true, error: null };
  } catch (networkError) {
    return { channel: "telegram", ok: false, error: networkError?.message || "Ошибка сети" };
  }
}

/**
 * Канал 2 — почта через Web3Forms.
 * Работает без VPN и не зависит от доступности Telegram.
 * Возвращает { channel, ok, error } — никогда не бросает исключений.
 */
async function deliverOrderToEmail(order) {
  const url = "https://api.web3forms.com/submit";
  const plainText = buildOrderMessageText(order);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        access_key: WEB3FORMS_KEY,
        subject: `Новый заказ ARNISHOP #${order.number}`,
        from_name: "ARNISHOP",
        message: plainText,
      }),
    });

    const data = await readJsonSafe(response);

    /* Web3Forms отвечает { success: true } только при реальной доставке
       письма. Проверяем и HTTP-статус, и само поле. */
    if (!response.ok || !data || data.success !== true) {
      const description = data && data.message ? data.message : `HTTP ${response.status}`;
      return { channel: "email", ok: false, error: description };
    }

    return { channel: "email", ok: true, error: null };
  } catch (networkError) {
    return { channel: "email", ok: false, error: networkError?.message || "Ошибка сети" };
  }
}

/**
 * Отправляет заказ в оба канала параллельно.
 * Заказ считается доставленным, если сработал хотя бы один канал:
 * так он не потеряется при блокировке Telegram в РФ или сбое почты.
 *
 * Возвращает { ok, channels, errors }.
 */
async function deliverOrder(order) {
  const results = await Promise.allSettled([deliverOrderToTelegram(order), deliverOrderToEmail(order)]);

  const channels = results.map((result, index) => {
    const name = index === 0 ? "telegram" : "email";
    if (result.status === "fulfilled") return result.value;
    /* Подстраховка: функция канала сама ловит ошибки, но если что-то
       выбросило исключение раньше — считаем канал неудачным. */
    return { channel: name, ok: false, error: result.reason?.message || "Неизвестная ошибка" };
  });

  const ok = channels.some((channel) => channel.ok);
  const errors = channels.filter((channel) => !channel.ok).map((channel) => `${channel.channel}: ${channel.error}`);

  return { ok, channels, errors };
}

/* ============================================================================
   ЧАТ ПОДДЕРЖКИ
   ----------------------------------------------------------------------------
   Вопрос клиента уходит в те же два канала, что и заказы:
   Telegram через Cloudflare Worker и почта через Web3Forms.
   Достаточно, чтобы сработал хотя бы один — вопрос не потеряется.
   ========================================================================== */

/* Ограничения полей — защита от гигантских сообщений. */
const CHAT_LIMITS = {
  contact: 120,
  message: 1000,
};

/** Экранирование для parse_mode: "HTML" в Telegram. */
function chatEscape(value) {
  return escapeHtml(value);
}

/** Текст вопроса в HTML-разметке Telegram. */
function buildChatMessageHtml(contact, question) {
  const parts = [];
  parts.push("💬 <b>Новый вопрос в поддержку ARNISHOP</b>");
  parts.push("");
  parts.push(`👤 <b>Контакт:</b> ${chatEscape(contact)}`);
  parts.push("");
  parts.push("📝 <b>Вопрос:</b>");
  parts.push(chatEscape(question));
  parts.push("");
  parts.push(`🕒 ${chatEscape(formatDateTime(new Date()))}`);
  return parts.join("\n");
}

/** Текст вопроса для письма (Web3Forms). */
function buildChatMessageText(contact, question) {
  return [
    "💬 НОВЫЙ ВОПРОС В ПОДДЕРЖКУ ARNISHOP",
    "",
    `Контакт: ${contact}`,
    "",
    "Вопрос:",
    question,
    "",
    `Отправлено: ${formatDateTime(new Date())}`,
  ].join("\n");
}

/** Дата и время в читаемом виде (Владивосток). */
function formatDateTime(date) {
  try {
    return new Intl.DateTimeFormat("ru-RU", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: "Asia/Vladivostok",
    }).format(date);
  } catch (error) {
    return date.toISOString();
  }
}

/** Канал Telegram для вопроса поддержки. */
async function sendChatToTelegram(contact, question) {
  if (!isTelegramDeliveryConfigured()) {
    return { channel: "telegram", ok: false, error: "Telegram не настроен" };
  }

  const url = buildTelegramApiUrl("sendMessage");

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: TG_CHAT_ID,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        text: buildChatMessageHtml(contact, question),
      }),
    });

    const data = await readJsonSafe(response);

    if (!response.ok || !data || data.ok !== true) {
      return { channel: "telegram", ok: false, error: (data && data.description) || `HTTP ${response.status}` };
    }

    return { channel: "telegram", ok: true, error: null };
  } catch (networkError) {
    return { channel: "telegram", ok: false, error: networkError?.message || "Ошибка сети" };
  }
}

/** Канал почты для вопроса поддержки. */
async function sendChatToEmail(contact, question) {
  const url = "https://api.web3forms.com/submit";

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        access_key: WEB3FORMS_KEY,
        subject: "Вопрос в поддержку ARNISHOP",
        from_name: "ARNISHOP — чат поддержки",
        message: buildChatMessageText(contact, question),
      }),
    });

    const data = await readJsonSafe(response);

    if (!response.ok || !data || data.success !== true) {
      return { channel: "email", ok: false, error: (data && data.message) || `HTTP ${response.status}` };
    }

    return { channel: "email", ok: true, error: null };
  } catch (networkError) {
    return { channel: "email", ok: false, error: networkError?.message || "Ошибка сети" };
  }
}

/** Отправляет вопрос параллельно в оба канала. */
async function deliverChatQuestion(contact, question) {
  const results = await Promise.allSettled([sendChatToTelegram(contact, question), sendChatToEmail(contact, question)]);

  const channels = results.map((result, index) => {
    const name = index === 0 ? "telegram" : "email";
    if (result.status === "fulfilled") return result.value;
    return { channel: name, ok: false, error: result.reason?.message || "Неизвестная ошибка" };
  });

  return {
    ok: channels.some((channel) => channel.ok),
    channels,
    errors: channels.filter((channel) => !channel.ok).map((channel) => `${channel.channel}: ${channel.error}`),
  };
}

/* ------------------------------ UI чата ---------------------------------- */

/** Добавляет сообщение в ленту чата. */
function appendChatMessage({ role = "manager", text, actions = null, variant = "" }) {
  const body = $("#chatBody");
  if (!body) return null;

  const isClient = role === "client";
  const classes = ["chat-msg", `chat-msg--${isClient ? "client" : "manager"}`];
  if (variant) classes.push(`chat-msg--${variant}`);

  const bubble = el("p", { class: "chat-msg__bubble", text });
  const wrap = el("div", { class: classes.join(" ") });

  if (!isClient) {
    wrap.append(el("span", { class: "chat-msg__avatar", "aria-hidden": "true", text: "A" }));
  }

  /* Кнопка-действие внутри сообщения (например, «Перейти в Telegram») */
  if (actions && actions.length) {
    const bubbleWrap = el("div", { class: "chat-msg__actions" });
    actions.forEach((action) => {
      bubbleWrap.append(
        el(
          "a",
          {
            class: "btn btn--tg",
            href: action.href,
            target: "_blank",
            rel: "noopener noreferrer",
          },
          [icon("telegram", "icon icon--sm"), action.label]
        )
      );
    });
    bubble.append(bubbleWrap);
  }

  wrap.append(bubble);
  body.append(wrap);

  /* Прокручиваем ленту к последнему сообщению */
  body.scrollTop = body.scrollHeight;
  return wrap;
}

/** Показывает/скрывает окно чата. */
function setChatOpen(open) {
  const panel = $("#chatPanel");
  const launcher = $("#chatOpen");
  if (!panel) return;

  if (open) {
    panel.hidden = false;
    launcher?.setAttribute("aria-expanded", "true");
    launcher?.setAttribute("aria-label", "Закрыть чат поддержки");
    /* Фокус на первое поле — удобно писать сразу */
    window.requestAnimationFrame(() => $("#chatContact")?.focus({ preventScroll: true }));
    const body = $("#chatBody");
    if (body) body.scrollTop = body.scrollHeight;
  } else {
    panel.hidden = true;
    launcher?.setAttribute("aria-expanded", "false");
    launcher?.setAttribute("aria-label", "Чат поддержки");
    launcher?.focus?.({ preventScroll: true });
  }
}

/** Ошибка поля чата. */
function setChatFieldError(inputId, errorId, message) {
  const input = $(`#${inputId}`);
  const error = $(`#${errorId}`);
  const field = input?.closest(".field");

  if (message) {
    field?.classList.add("is-invalid");
    input?.setAttribute("aria-invalid", "true");
    if (error) {
      error.textContent = message;
      error.hidden = false;
    }
  } else {
    field?.classList.remove("is-invalid");
    input?.removeAttribute("aria-invalid");
    if (error) {
      error.textContent = "";
      error.hidden = true;
    }
  }
}

/**
 * Обработчик «Отправить вопрос»:
 * валидирует поля, показывает сообщение и автоответ.
 */
async function submitChatQuestion(button) {
  if (chatInFlight) return;

  const contactInput = $("#chatContact");
  const messageInput = $("#chatMessage");
  const contact = (contactInput?.value || "").trim();
  const question = (messageInput?.value || "").trim();

  let valid = true;

  if (!contact) {
    setChatFieldError("chatContact", "chatContactError", "Укажите, как с вами связаться");
    valid = false;
  } else if (!isValidContact(contact) && !isValidPhone(contact)) {
    setChatFieldError("chatContact", "chatContactError", "Укажите @ник в Telegram или телефон");
    valid = false;
  } else {
    setChatFieldError("chatContact", "chatContactError", "");
  }

  if (!question) {
    setChatFieldError("chatMessage", "chatMessageError", "Напишите ваш вопрос");
    valid = false;
  } else {
    setChatFieldError("chatMessage", "chatMessageError", "");
  }

  if (!valid) {
    (contact ? messageInput : contactInput)?.focus();
    return;
  }

  /* --- Блокируем кнопку на время отправки --- */
  chatInFlight = true;
  const original = button ? button.innerHTML : "";
  if (button) {
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.textContent = "Отправляем...";
  }

  const safeContact = contact.slice(0, CHAT_LIMITS.contact);
  const safeQuestion = question.slice(0, CHAT_LIMITS.message);

  const result = await deliverChatQuestion(safeContact, safeQuestion);

  if (button) {
    button.innerHTML = original;
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
  chatInFlight = false;

  if (!result.ok) {
    appendChatMessage({
      role: "manager",
      variant: "error",
      text: "Не удалось отправить вопрос — проверьте соединение и попробуйте ещё раз.",
    });
    return;
  }

  /* 1. Сообщение клиента в ленте */
  appendChatMessage({ role: "client", text: safeQuestion });

  /* 2. Автоответ менеджера с кнопкой перехода в Telegram */
  appendChatMessage({
    role: "manager",
    variant: "reply",
    text: "Сообщение передано менеджеру! Ответим вам в Telegram или по телефону в ближайшее время.",
    actions: [{ href: TELEGRAM_URL, label: `Перейти в Telegram @${TELEGRAM_USERNAME}` }],
  });

  /* 3. Поля очищаем — вопрос уже отправлен */
  if (contactInput) contactInput.value = "";
  if (messageInput) messageInput.value = "";

  syncChatChipsState();
}

/** Кнопки-подсказки не должны быть активны, когда вопрос не пустой. */
function syncChatChipsState() {
  const messageInput = $("#chatMessage");
  const hasText = Boolean((messageInput?.value || "").trim());
  $$("#chatChips .chat-chip").forEach((chip) => {
    chip.classList.toggle("is-used", hasText);
  });
}

/* ============================================================================
   ОТЗЫВЫ ПОКУПАТЕЛЕЙ
   ----------------------------------------------------------------------------
   Секция на главной выводит стартовые отзывы из products.js (REVIEWS).
   Новый отзыв из модального окна уходит в те же два канала (Telegram и почта)
   и попадает на сайт после модерации.
   ========================================================================== */

/* Выбранная в форме оценка (0 — не выбрана). */
let reviewRating = 0;

/* Идёт отправка отзыва. */
let reviewInFlight = false;

const REVIEW_MESSAGE_MAX = 1000;

/* Пары «поле -> элемент ошибки» и подписи для проверки обязательных полей. */
const REVIEW_FIELDS = [
  { input: "reviewAuthor", error: "authorError", message: "Укажите ваше имя" },
  { input: "reviewCity", error: "reviewCityError", message: "Укажите город" },
  { input: "reviewProduct", error: "productError", message: "Укажите товар или номер заказа" },
  { input: "reviewText", error: "textError", message: "Напишите текст отзыва" },
  { input: "reviewContact", error: "reviewContactError", message: "" },
];

/** Строка из N звёзд: «★★★★★». */
function buildStars(rating) {
  const value = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return "★".repeat(value) + "☆".repeat(5 - value);
}

/** Форматирует дату отзыва «2026-12-14» -> «14 декабря 2026». */
function formatReviewDate(iso) {
  const date = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric" }).format(date);
  } catch (error) {
    return iso;
  }
}

/** Средняя оценка и количество отзывов. */
function getReviewsSummary(reviews) {
  const list = Array.isArray(reviews) ? reviews : [];
  if (!list.length) return { average: 0, count: 0 };

  const total = list.reduce((sum, review) => sum + (Number(review.rating) || 0), 0);
  return {
    average: Math.round((total / list.length) * 10) / 10,
    count: list.length,
  };
}

/** Одна карточка отзыва. */
function createReviewCard(review) {
  const card = el("article", { class: "review-card", dataset: { id: review.id } });

  const top = el("div", { class: "review-card__top" });
  const who = el("div");
  who.append(
    el("p", { class: "review-card__author", text: review.author }),
    el("p", { class: "review-card__city", text: review.city })
  );

  top.append(
    who,
    el("span", {
      class: "review-card__stars",
      text: buildStars(review.rating),
      title: `${review.rating} из 5`,
      "aria-label": `Оценка ${review.rating} из 5`,
    })
  );

  card.append(top);

  if (review.verified) {
    card.append(el("span", { class: "review-card__verified", text: "✓ Покупка подтверждена" }));
  }

  if (review.product) card.append(el("p", { class: "review-card__product", text: review.product }));
  card.append(el("p", { class: "review-card__text", text: review.text }));

  if (review.date) {
    card.append(el("time", { class: "review-card__date", text: formatReviewDate(review.date) }));
  }

  return card;
}

/** Рисует секцию: сводку и сетку отзывов. */
function renderReviews() {
  const grid = $("#reviewsGrid");
  const ratingNode = $("#reviewsRating");
  const starsNode = $("#reviewsStars");
  const countNode = $("#reviewsCount");

  /* Берём отзывы из products.js; если там пусто — секция просто пустая */
  const reviews = Array.isArray(REVIEWS) ? REVIEWS : [];
  const summary = getReviewsSummary(reviews);

  if (ratingNode) {
    ratingNode.textContent = summary.count ? `${summary.average.toFixed(1)} / 5.0` : "—";
  }
  if (starsNode) starsNode.textContent = buildStars(summary.average);
  if (countNode) {
    const word = summary.count === 1 ? "отзыв" : summary.count < 5 ? "отзыва" : "отзывов";
    countNode.textContent = `На основе ${summary.count} ${word}`;
  }

  if (grid) {
    grid.replaceChildren(...reviews.map(createReviewCard));
    revealGridItems(grid);
  }

  /* Подсказки в поле «какой товар» — названия из каталога */
  const datalist = $("#reviewProductList");
  if (datalist) {
    datalist.replaceChildren(
      ...CATALOG.map((product) => el("option", { value: product.name }))
    );
  }
}

/* ------------------------- Модальное окно отзыва ------------------------- */

/** Подсвечивает звёзды до выбранной включительно. */
function syncReviewStars(value) {
  $$("#reviewStars .rating-star").forEach((star) => {
    const starValue = Number(star.dataset.rating);
    star.classList.toggle("is-active", starValue <= value);
    star.setAttribute("aria-checked", starValue === value ? "true" : "false");
  });
}

/** Ошибка поля формы отзыва. */
function setReviewFieldError(inputId, errorId, message) {
  const input = $(`#${inputId}`);
  const error = $(`#${errorId}`);
  const field = input?.closest(".field");

  if (message) {
    field?.classList.add("is-invalid");
    input?.setAttribute("aria-invalid", "true");
    if (error) {
      error.textContent = message;
      error.hidden = false;
    }
  } else {
    field?.classList.remove("is-invalid");
    input?.removeAttribute("aria-invalid");
    if (error) {
      error.textContent = "";
      error.hidden = true;
    }
  }
}

/** Открывает модальное окно отзыва. */
function openReviewModal() {
  const modal = $("#reviewModal");
  if (!modal || !modal.hidden) return;

  /* Сбрасываем на чистую форму при каждом открытии */
  reviewRating = 0;
  syncReviewStars(0);
  $("#reviewForm")?.reset?.();
  $("#reviewForm")?.removeAttribute?.("hidden");
  const done = $("#reviewDone");
  if (done) done.hidden = true;
  const form = $("#reviewForm");
  if (form) form.hidden = false;

  /* Явные пары «поле -> сообщение об ошибке»: id уникальны для модалки,
     чтобы не пересекаться с полями форм заказа и чата. */
  REVIEW_FIELDS.forEach(({ input, error }) => setReviewFieldError(input, error, ""));
  const ratingError = $("#ratingError");
  if (ratingError) ratingError.hidden = true;

  state.lastFocused = document.activeElement;
  modal.hidden = false;
  document.body.classList.add("is-locked");

  requestAnimationFrame(() => {
    modal.classList.add("is-open");
    modal.querySelector("[data-close-review].icon-btn")?.focus({ preventScroll: true });
  });
}

/** Закрывает модальное окно отзыва. */
function closeReviewModal() {
  const modal = $("#reviewModal");
  if (!modal || modal.hidden) return;

  modal.classList.remove("is-open");

  window.setTimeout(() => {
    modal.hidden = true;
    if (
      !$("#productModal")?.classList.contains("is-open") &&
      !$("#cartDrawer")?.classList.contains("is-open") &&
      !$("#mobileMenu")?.classList.contains("is-open") &&
      !$("#legalModal")?.classList.contains("is-open") &&
      !$("#trackModal")?.classList.contains("is-open")
    ) {
      document.body.classList.remove("is-locked");
    }
    if (state.lastFocused instanceof HTMLElement) {
      state.lastFocused.focus({ preventScroll: true });
    }
  }, 200);
}

/** Текст отзыва для Telegram. */
function buildReviewMessageHtml(review) {
  const parts = [
    "⭐ <b>Новый отзыв на сайте ARNISHOP</b>",
    "",
    `👤 <b>Имя:</b> ${escapeHtml(review.author)}`,
    `🏙 <b>Город:</b> ${escapeHtml(review.city)}`,
    `📦 <b>Товар/заказ:</b> ${escapeHtml(review.product)}`,
    `⭐ <b>Оценка:</b> ${review.rating} / 5 (${buildStars(review.rating)})`,
    "",
    "📝 <b>Отзыв:</b>",
    escapeHtml(review.text),
  ];

  if (review.contact) parts.push("", `☎️ <b>Контакт:</b> ${escapeHtml(review.contact)}`);
  parts.push("", `🕒 ${escapeHtml(formatDateTime(new Date()))}`);
  return parts.join("\n");
}

/** Текст отзыва для письма. */
function buildReviewMessageText(review) {
  const lines = [
    "⭐ НОВЫЙ ОТЗЫВ НА САЙТЕ ARNISHOP",
    "",
    `Имя: ${review.author}`,
    `Город: ${review.city}`,
    `Товар/заказ: ${review.product}`,
    `Оценка: ${review.rating} из 5`,
    "",
    "Отзыв:",
    review.text,
  ];
  if (review.contact) lines.push("", `Контакт: ${review.contact}`);
  lines.push("", `Отправлено: ${formatDateTime(new Date())}`);
  return lines.join("\n");
}

/** Канал Telegram. */
async function sendReviewToTelegram(review) {
  if (!isTelegramDeliveryConfigured()) {
    return { channel: "telegram", ok: false, error: "Telegram не настроен" };
  }

  try {
    const response = await fetch(buildTelegramApiUrl("sendMessage"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: TG_CHAT_ID,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        text: buildReviewMessageHtml(review),
      }),
    });
    const data = await readJsonSafe(response);
    if (!response.ok || !data || data.ok !== true) {
      return { channel: "telegram", ok: false, error: (data && data.description) || `HTTP ${response.status}` };
    }
    return { channel: "telegram", ok: true, error: null };
  } catch (networkError) {
    return { channel: "telegram", ok: false, error: networkError?.message || "Ошибка сети" };
  }
}

/** Канал почты. */
async function sendReviewToEmail(review) {
  try {
    const response = await fetch("https://api.web3forms.com/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        access_key: WEB3FORMS_KEY,
        subject: `Новый отзыв ARNISHOP (${review.rating}/5) — ${review.author}`,
        from_name: "ARNISHOP — отзывы",
        message: buildReviewMessageText(review),
      }),
    });
    const data = await readJsonSafe(response);
    if (!response.ok || !data || data.success !== true) {
      return { channel: "email", ok: false, error: (data && data.message) || `HTTP ${response.status}` };
    }
    return { channel: "email", ok: true, error: null };
  } catch (networkError) {
    return { channel: "email", ok: false, error: networkError?.message || "Ошибка сети" };
  }
}

/** Отправляет отзыв параллельно в оба канала. */
async function deliverReview(review) {
  const results = await Promise.allSettled([sendReviewToTelegram(review), sendReviewToEmail(review)]);
  const channels = results.map((result, index) => {
    const name = index === 0 ? "telegram" : "email";
    if (result.status === "fulfilled") return result.value;
    return { channel: name, ok: false, error: result.reason?.message || "Неизвестная ошибка" };
  });
  return { ok: channels.some((channel) => channel.ok), channels };
}

/** Обработчик «Отправить отзыв». */
async function submitReview(button) {
  if (reviewInFlight) return;

  const data = {
    rating: reviewRating,
    author: ($("#reviewAuthor")?.value || "").trim(),
    city: ($("#reviewCity")?.value || "").trim(),
    product: ($("#reviewProduct")?.value || "").trim(),
    text: ($("#reviewText")?.value || "").trim(),
    contact: ($("#reviewContact")?.value || "").trim(),
  };

  let valid = true;

  const ratingError = $("#ratingError");
  if (!data.rating) {
    if (ratingError) {
      ratingError.textContent = "Поставьте оценку";
      ratingError.hidden = false;
    }
    valid = false;
  } else if (ratingError) {
    ratingError.hidden = true;
  }

  /* Обязательные поля: имя, город, товар, текст */
  REVIEW_FIELDS.filter((field) => field.message).forEach(({ input, error, message }) => {
    const value = ($(`#${input}`)?.value || "").trim();
    if (!value) {
      setReviewFieldError(input, error, message);
      valid = false;
    } else {
      setReviewFieldError(input, error, "");
    }
  });

  /* Контакт необязателен, но если указан — проверяем формат */
  if (data.contact && !isValidContact(data.contact) && !isValidPhone(data.contact)) {
    setReviewFieldError("reviewContact", "reviewContactError", "Укажите @ник в Telegram или телефон");
    valid = false;
  } else {
    setReviewFieldError("reviewContact", "reviewContactError", "");
  }

  if (!valid) {
    const firstInvalid = $("#reviewForm .field.is-invalid .field__input");
    firstInvalid?.focus();
    return;
  }

  reviewInFlight = true;
  const original = button ? button.innerHTML : "";
  if (button) {
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.textContent = "Отправляем...";
  }

  const result = await deliverReview({
    ...data,
    text: data.text.slice(0, REVIEW_MESSAGE_MAX),
  });

  if (button) {
    button.innerHTML = original;
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
  reviewInFlight = false;

  if (!result.ok) {
    showToast("Не удалось отправить отзыв — попробуйте ещё раз");
    return;
  }

  /* Показываем экран благодарности вместо формы */
  const form = $("#reviewForm");
  const done = $("#reviewDone");
  if (form) form.hidden = true;
  if (done) done.hidden = false;
}

/** Показывает экран успешного заказа. */
function showOrderSuccess(order, delivery) {
  const totals = order.totals;
  const customer = order.customer;

  storageSet(STORAGE_KEYS.order, {
    number: order.number,
    total: totals.total,
    delivery: order.option ? order.option.label : "—",
    address: order.address,
    customer: customer.name,
    createdAt: order.createdAt,
    delivered: Boolean(delivery && delivery.ok),
    deliveredChannels: delivery && delivery.ok ? delivery.channels.filter((c) => c.ok).map((c) => c.channel) : [],
  });

  const numberNode = $("#orderNumber");
  const totalNode = $("#orderTotal");
  const deliveryNode = $("#orderDelivery");

  if (numberNode) numberNode.textContent = order.number;
  if (totalNode) totalNode.textContent = formatPrice(totals.total);
  if (deliveryNode) deliveryNode.textContent = order.option ? order.option.label : "—";

  const addressNode = $("#orderAddress");
  const addressRow = $("#orderAddressRow");
  if (addressNode) addressNode.textContent = order.address || "—";
  if (addressRow) addressRow.hidden = !order.address;

  /* Кнопка «Написать менеджеру» ведёт в чат продавца с номером заказа */
  const tgBtn = $("#orderTelegramBtn");
  if (tgBtn) {
    const managerText =
      `Здравствуйте! Оформил заказ ${order.number} в ARNISHOP на сумму ${formatPrice(totals.total)}. ` +
      `Хочу уточнить детали.`;
    tgBtn.setAttribute("href", buildTelegramLink(managerText));
  }

  /* Статус доставки заказа. Красное предупреждение — только если
     не сработал ни один канал. */
  const statusNode = $("#orderBotStatus");
  if (statusNode) {
    if (delivery && delivery.ok) {
      statusNode.textContent = "Заказ отправлен. Мы свяжемся с вами в течение рабочего дня.";
      statusNode.className = "order-success__status is-ok";
    } else {
      statusNode.textContent =
        "Заказ сохранён, но уведомление не ушло — напишите менеджеру в Telegram, " +
        "чтобы ускорить обработку. Пожалуйста, не оформляйте заказ повторно.";
      statusNode.className = "order-success__status is-warn";
    }
  }

  /* Переключение экранов */
  const cartMain = $("#cartMain");
  const cartFoot = $("#cartFoot");
  const success = $("#orderSuccess");
  const cartEmpty = $("#cartEmpty");

  if (cartMain) cartMain.hidden = true;
  if (cartFoot) cartFoot.hidden = true;
  if (cartEmpty) cartEmpty.hidden = true;
  if (success) success.hidden = false;

  const subtitle = $("#cartSubtitle");
  if (subtitle) subtitle.textContent = `Заказ ${order.number}`;

  /* Очищаем корзину и промокод после успешного оформления */
  cart = [];
  persistCart();
  activePromo = null;
  storageRemove(STORAGE_KEYS.promo);

  const promoInput = $("#promoInput");
  if (promoInput) promoInput.value = "";
  setPromoMessage("");

  const counter = $("#cartCount");
  if (counter) {
    counter.textContent = "0";
    counter.hidden = true;
    counter.dataset.count = "0";
  }

  const body = $("#cartBody");
  if (body) body.scrollTop = 0;

  showToast(`Заказ ${order.number} оформлен`);
}

/**
 * Полный цикл оформления: блокировка кнопки → отправка в бот → экран успеха.
 */
async function submitOrder(button) {
  if (submitInFlight) return;
  if (getCartLines().length === 0) {
    showToast("Корзина пуста");
    return;
  }

  if (!ensureFormValid()) return;

  /* --- Блокируем кнопку и меняем её текст на время отправки --- */
  submitInFlight = true;
  const originalContent = button ? button.innerHTML : "";

  if (button) {
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.textContent = "Отправка заказа...";
  }

  const telegramBtn = $("#telegramOrderBtn");
  if (telegramBtn) telegramBtn.disabled = true;

  let result;
  try {
    /* Снимок фиксируем ДО очистки корзины */
    const order = createOrderSnapshot(generateOrderNumber());
    /* Оба канала (Telegram и почта) запускаются параллельно */
    result = await deliverOrder(order);
    showOrderSuccess(order, result);
  } finally {
    /* Возвращаем кнопку в исходное состояние и снимаем блокировку */
    if (button) {
      button.innerHTML = originalContent;
      button.disabled = true; /* корзина уже очищена — повтор не нужен */
      button.removeAttribute("aria-busy");
    }
    submitInFlight = false;
  }

  if (result && !result.ok) {
    showToast("Не удалось уведомить менеджера — напишите ему в Telegram");
  }
}

/** Сбрасывает корзину в состояние «пусто» для продолжения покупок. */
function resetToEmptyCartView() {
  const success = $("#orderSuccess");
  if (success) success.hidden = true;

  renderCart();
}

/* ============================================================================
   МОДАЛЬНОЕ ОКНО «ПОДРОБНЕЕ»
   ========================================================================== */
let modalProductId = null;
let modalVariantId = null;
let modalQty = 1;

/* ---------------------------- Галерея фотографий -------------------------- */

/* Текущий индекс слайда и список фото открытого товара. */
let galleryIndex = 0;
let galleryImages = [];

/* Начало касания для свайпа. */
let galleryTouchStartX = null;
let galleryTouchStartY = null;

/* Минимальное смещение пальца по X, чтобы считать это свайпом. */
const SWIPE_THRESHOLD = 35;

/* Флаг «только что был свайп»: не даём touchend превратиться в клик
   и открыть модалку товара сразу после листания фото. */
let wasSwiped = false;
let swipeResetTimer = null;

/**
 * Взводит флаг свайпа на 300 мс. Обработчик клика по карточке
 * проверяет его и игнорирует нажатие.
 */
function markSwiped() {
  wasSwiped = true;
  if (swipeResetTimer) window.clearTimeout(swipeResetTimer);
  swipeResetTimer = window.setTimeout(() => {
    wasSwiped = false;
    swipeResetTimer = null;
  }, 300);
}

/**
 * Общий разбор жеста: возвращает направление свайпа
 * (1 — влево/следующее, -1 — вправо/предыдущее) или 0.
 */
function getSwipeDirection(dx, dy) {
  /* Горизонтальный сдвиг должен быть заметнее вертикального —
     иначе это прокрутка страницы, а не свайп */
  if (Math.abs(dx) <= SWIPE_THRESHOLD) return 0;
  if (Math.abs(dx) <= Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}

/**
 * Фото товара для галереи — БЕЗ дубликатов.
 *
 * product.image обычно уже есть в product.images[0], поэтому просто
 * конкатенировать нельзя: одно и то же фото стояло бы на индексах 0 и 1,
 * и первый клик по стрелке «не срабатывал» (картинка визуально та же).
 * Порядок сохраняем: сначала product.image, затем остальные фото.
 */
function getGalleryImages(product) {
  const raw = Array.isArray(product.images) ? product.images : [];
  const list = [...raw];

  /* Главное фото добавляем только если его ещё нет в списке */
  if (product.image && !list.includes(product.image)) list.unshift(product.image);

  /* Убираем любые повторы, сохраняя порядок первого появления */
  return list.filter((src, index) => src && list.indexOf(src) === index);
}

/**
 * Показывает слайд по индексу с циклическим переходом.
 * @param {number} index — номер слайда (может быть отрицательным)
 */
function showGallerySlide(index) {
  if (!galleryImages.length) return;

  const total = galleryImages.length;
  /* Циклическое переключение: -1 -> последнее, total -> первое */
  galleryIndex = ((index % total) + total) % total;

  const image = $("#modalImage");
  if (image) {
    const src = galleryImages[galleryIndex];
    if (image.getAttribute("src") !== src) {
      image.setAttribute("src", src);
      /* Перезапускаем анимацию появления слайда */
      image.style.animation = "none";
      void image.offsetWidth;
      image.style.animation = "";
    }
    const product = getProductById(modalProductId);
    if (product) image.alt = `${product.name} — фото ${galleryIndex + 1} из ${total}`;
  }

  const counter = $("#galleryCounter");
  if (counter) counter.textContent = `${galleryIndex + 1} / ${total}`;

  /* Активная миниатюра */
  $$("#galleryThumbs .gallery-thumb").forEach((thumb, i) => {
    const isActive = i === galleryIndex;
    thumb.classList.toggle("is-active", isActive);
    thumb.setAttribute("aria-current", isActive ? "true" : "false");
  });
}

/** Переключение на следующий (+) или предыдущий (−) слайд. */
function stepGallery(delta) {
  showGallerySlide(galleryIndex + delta);
}

/**
 * Готовит галерею под товар: стрелки, счётчик и миниатюры
 * показываем только при двух и более фото.
 */
function renderGallery(product) {
  galleryImages = getGalleryImages(product);
  galleryIndex = 0;

  const hasMany = galleryImages.length > 1;
  const thumbs = $("#galleryThumbs");
  const prev = $("#galleryPrev");
  const next = $("#galleryNext");
  const counter = $("#galleryCounter");

  /* Стрелки и счётчик — только если фото больше одного */
  [prev, next, counter].forEach((node) => {
    if (node) node.hidden = !hasMany;
  });

  if (thumbs) {
    if (hasMany) {
      thumbs.hidden = false;
      thumbs.replaceChildren(
        ...galleryImages.map((src, index) =>
          el(
            "button",
            {
              class: `gallery-thumb${index === 0 ? " is-active" : ""}`,
              type: "button",
              dataset: { index: String(index) },
              "aria-label": `Фото ${index + 1} из ${galleryImages.length}`,
              "aria-current": index === 0 ? "true" : "false",
            },
            [
              el("img", {
                src,
                alt: "",
                width: "62",
                height: "47",
                loading: "lazy",
                decoding: "async",
              }),
            ]
          )
        )
      );
    } else {
      thumbs.hidden = true;
      thumbs.replaceChildren();
    }
  }

  /* Встаём на нужный слайд (в том числе с учётом варианта) */
  const target = hasMany ? getVariantImageIndex(product) : 0;
  showGallerySlide(target);
}

/**
 * Ищет индекс фото для варианта товара.
 *
 * Порядок поиска:
 *  1) явная привязка product.variantImages: { "Чёрный — 4XL": 0 | "путь.jpg" };
 *  2) словарь цветов: «чёрн»/«черн» → black, «коричн» → brown и т.д.;
 *  3) любое слово варианта, встречающееся в имени файла.
 *
 * @returns {number} индекс фото или -1, если совпадения нет
 */
function resolveVariantImageIndex(product, variant, images) {
  if (!variant || !images || !images.length) return -1;

  /* --- 1. Явная привязка из products.js --- */
  const map = product.variantImages;
  if (map && typeof map === "object") {
    const mapped = map[variant.label];
    if (mapped !== undefined && mapped !== null) {
      /* Значение может быть индексом (0, 1) или путём к файлу */
      if (typeof mapped === "number") {
        if (mapped >= 0 && mapped < images.length) return mapped;
      } else if (typeof mapped === "string") {
        const byPath = images.indexOf(mapped);
        if (byPath >= 0) return byPath;
        /* Путь может быть относительным — сравниваем по имени файла */
        const byName = images.findIndex((src) => src.endsWith(mapped) || mapped.endsWith(src));
        if (byName >= 0) return byName;
      }
    }
  }

  const label = variant.label.toLowerCase();

  /* --- 2. Словарь цветов --- */
  const COLORS = {
    чёрн: "black",
    черн: "black",
    коричн: "brown",
    бел: "white",
    красн: "red",
    зелён: "green",
    зелен: "green",
    син: "blue",
    сер: "grey",
  };

  for (const [ru, en] of Object.entries(COLORS)) {
    if (!label.includes(ru)) continue;
    const idx = images.findIndex((src) => src.toLowerCase().includes(en));
    if (idx >= 0) return idx;
  }

  /* --- 3. Слова из названия варианта --- */
  const words = label.split(/[^a-zа-яё0-9]+/i).filter((w) => w.length >= 4);
  for (const word of words) {
    const idx = images.findIndex((src) => src.toLowerCase().includes(word));
    if (idx >= 0) return idx;
  }

  return -1;
}

/** Индекс фото для варианта, выбранного в модальном окне. */
function getVariantImageIndex(product) {
  const variant = product.variants.find((item) => item.id === modalVariantId);
  return resolveVariantImageIndex(product, variant, galleryImages);
}

/** Обработчик touchstart на области фото. */
function onGalleryTouchStart(event) {
  const touch = event.changedTouches && event.changedTouches[0];
  if (!touch) return;
  galleryTouchStartX = touch.clientX;
  galleryTouchStartY = touch.clientY;
}

/** Обработчик touchend: определяет свайп влево/вправо. */
function onGalleryTouchEnd(event) {
  if (galleryTouchStartX === null) return;
  const touch = event.changedTouches && event.changedTouches[0];
  if (!touch) return;

  const dx = touch.clientX - galleryTouchStartX;
  const dy = touch.clientY - galleryTouchStartY;
  galleryTouchStartX = null;
  galleryTouchStartY = null;

  const direction = getSwipeDirection(dx, dy);
  if (!direction) return;
  if (galleryImages.length < 2) return;

  /* Свайп влево — следующее фото, вправо — предыдущее */
  markSwiped();
  stepGallery(direction);
}

/* Начало касания на карточке каталога. */
let cardTouchStartX = null;
let cardTouchStartY = null;
let cardTouchTarget = null;

/**
 * Подключает свайп фото к карточкам каталога.
 * Слушатели вешаем на сетки (делегирование), потому что карточки
 * пересоздаются при смене фильтра и поиске.
 */
function initCardSwipe() {
  ["#productGrid", "#newGrid"].forEach((selector) => {
    const grid = $(selector);
    if (!grid) return;

    grid.addEventListener(
      "touchstart",
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target) return;

        /* Стрелкам и точкам свайп не нужен — они обрабатывают тап сами */
        if (target.closest(".card__arrow, .card__dot")) return;

        const wrap = target.closest(".card__media-wrap");
        if (!wrap) return;
        /* У карточки с одним фото листать нечего */
        if (wrap.querySelectorAll(".card__dot").length < 2) return;

        const touch = event.changedTouches && event.changedTouches[0];
        if (!touch) return;

        cardTouchStartX = touch.clientX;
        cardTouchStartY = touch.clientY;
        cardTouchTarget = wrap;
      },
      { passive: true }
    );

    grid.addEventListener(
      "touchend",
      (event) => {
        if (cardTouchStartX === null || !cardTouchTarget) return;

        const touch = event.changedTouches && event.changedTouches[0];
        if (!touch) {
          cardTouchStartX = null;
          cardTouchStartY = null;
          cardTouchTarget = null;
          return;
        }

        const dx = touch.clientX - cardTouchStartX;
        const dy = touch.clientY - cardTouchStartY;
        const wrap = cardTouchTarget;

        cardTouchStartX = null;
        cardTouchStartY = null;
        cardTouchTarget = null;

        const direction = getSwipeDirection(dx, dy);
        if (!direction) return;

        const card = wrap.closest(".card");
        const product = card ? getProductById(card.dataset.id) : null;
        if (!card || !product) return;

        const images = getGalleryImages(product);
        if (images.length < 2) return;

        /* Взводим флаг, чтобы touchend не превратился в клик по карточке */
        markSwiped();

        const rawIndex = Number(wrap.dataset.slideIndex ?? wrap.dataset.index);
        const current = Number.isFinite(rawIndex) ? ((Math.trunc(rawIndex) % images.length) + images.length) % images.length : 0;
        showCardPhoto(card, product, current + direction);
      },
      { passive: true }
    );
  });
}

/** Открывает модальное окно товара. */
function openProductModal(productId, variantId) {
  const product = getProductById(productId);
  if (!product) return;

  modalProductId = product.id;
  modalVariantId = variantId || selectedVariants[product.id] || product.variants[0].id;
  modalQty = 1;

  renderModal();

  const modal = $("#productModal");
  if (!modal) return;

  state.lastFocused = document.activeElement;
  modal.hidden = false;
  document.body.classList.add("is-locked");

  requestAnimationFrame(() => {
    modal.classList.add("is-open");
    $(".modal__close", modal)?.focus({ preventScroll: true });
  });
}

/** Перерисовывает содержимое модального окна под выбранный вариант. */
function renderModal() {
  const product = getProductById(modalProductId);
  if (!product) return;

  const variant = product.variants.find((item) => item.id === modalVariantId) || product.variants[0];

  const set = (selector, value) => {
    const node = $(selector);
    if (node) node.textContent = value;
  };

  /* Галерея: стрелки, счётчик, миниатюры и фото под выбранный вариант */
  renderGallery(product);

  set("#modalCategory", CATEGORY_LABELS[product.category] || "");
  set("#modalTitle", product.name);
  set("#modalPrice", formatPrice(variant.price));
  set("#modalShort", product.short);
  set("#modalDesc", product.description);

  /* Бейдж */
  const badge = $("#modalBadge");
  if (badge) {
    if (product.badge) {
      badge.hidden = false;
      badge.textContent = product.badge === "new" ? "Новинка" : "Хит";
      badge.className = product.badge === "new" ? "badge badge--new" : "badge";
    } else {
      badge.hidden = true;
    }
  }

  /* Варианты */
  const pills = $("#modalPills");
  if (pills) {
    pills.replaceChildren(
      ...product.variants.map((item) => {
        const isActive = item.id === variant.id;
        const label = item.oldPrice
          ? `${item.label} · ${formatPrice(item.price)}`
          : item.label;

        return el("button", {
          class: `pill${isActive ? " is-active" : ""}`,
          type: "button",
          "aria-pressed": isActive ? "true" : "false",
          dataset: { variant: item.id },
          text: label,
        });
      })
    );
  }

  /* Характеристики */
  const specs = $("#modalSpecs");
  if (specs) {
    specs.replaceChildren(
      ...product.specs.map(([key, value]) =>
        el("div", {}, [el("dt", { text: key }), el("dd", { text: value })])
      )
    );
  }

  /* Уход */
  const care = $("#modalCare");
  if (care) {
    care.replaceChildren(...product.care.map((text) => el("li", { text })));
  }

  /* Ссылка «Купить в 1 клик» в модальном окне */
  const tg = $("#modalTg");
  if (tg) tg.setAttribute("href", buildTelegramLink(buildQuickBuyText(product, variant)));
}

/** Закрывает модальное окно. */
function closeProductModal() {
  const modal = $("#productModal");
  if (!modal || modal.hidden) return;

  modal.classList.remove("is-open");

  window.setTimeout(() => {
    modal.hidden = true;
    if (!$("#cartDrawer")?.classList.contains("is-open") && !$("#mobileMenu")?.classList.contains("is-open")) {
      document.body.classList.remove("is-locked");
    }
    if (state.lastFocused instanceof HTMLElement) {
      state.lastFocused.focus({ preventScroll: true });
    }
  }, 200);
}

/* ============================================================================
   ЮРИДИЧЕСКИЕ ДОКУМЕНТЫ (МОДАЛЬНОЕ ОКНО)
   ========================================================================== */

/** Реквизиты выводятся в подвал из LEGAL_INFO. */
function renderFooterRequisites() {
  const node = $("#footerRequisites");
  if (!node) return;

  const rows = [
    ["Продавец", LEGAL_INFO.sellerName],
    ["ИНН", LEGAL_INFO.inn],
    ["ОГРНИП", LEGAL_INFO.ogrnip],
    ["Адрес", LEGAL_INFO.address],
    ["Email", LEGAL_INFO.email],
    ["Telegram", LEGAL_INFO.telegram],
  ];

  node.replaceChildren();
  rows.forEach(([label, value], index) => {
    if (index > 0) node.append(document.createTextNode(" · "));
    node.append(el("b", { text: `${label}:` }), document.createTextNode(` ${value}`));
  });
}

/** Строит DOM-содержимое документа с подставленными реквизитами. */
function buildLegalContent(doc) {
  return doc.sections.map((section) => {
    const wrap = el("section", { class: "doc__section" });
    wrap.append(el("h3", { text: fillLegalTemplate(section.heading) }));

    (section.paragraphs || []).forEach((text) => {
      wrap.append(el("p", { text: fillLegalTemplate(text) }));
    });

    if (Array.isArray(section.list) && section.list.length) {
      const list = el("ul");
      section.list.forEach((text) => list.append(el("li", { text: fillLegalTemplate(text) })));
      wrap.append(list);
    }

    return wrap;
  });
}

/** Открывает модальное окно с юридическим документом. */
function openLegalModal(docId) {
  const doc = getLegalDocument(docId);
  const modal = $("#legalModal");
  if (!doc || !modal) return;

  const titleNode = $("#legalTitle");
  const updatedNode = $("#legalUpdated");
  const introNode = $("#legalIntro");
  const contentNode = $("#legalContent");
  const footNode = $("#legalFootNote");

  if (titleNode) titleNode.textContent = doc.title;
  if (updatedNode) updatedNode.textContent = `Редакция от ${doc.updated}`;
  if (introNode) introNode.textContent = fillLegalTemplate(doc.intro);
  if (contentNode) contentNode.replaceChildren(...buildLegalContent(doc));
  if (footNode) {
    footNode.textContent = `${LEGAL_INFO.sellerName} · ИНН ${LEGAL_INFO.inn} · ОГРНИП ${LEGAL_INFO.ogrnip}`;
  }

  state.lastFocused = document.activeElement;
  modal.hidden = false;
  document.body.classList.add("is-locked");

  /* Документ всегда открывается с начала текста */
  const body = $("#legalBody");
  if (body) body.scrollTop = 0;

  requestAnimationFrame(() => {
    modal.classList.add("is-open");
    modal.querySelector("[data-close-legal].icon-btn")?.focus({ preventScroll: true });
  });
}

/** Закрывает модальное окно документа. */
function closeLegalModal() {
  const modal = $("#legalModal");
  if (!modal || modal.hidden) return;

  modal.classList.remove("is-open");

  window.setTimeout(() => {
    modal.hidden = true;
    if (
      !$("#productModal")?.classList.contains("is-open") &&
      !$("#cartDrawer")?.classList.contains("is-open") &&
      !$("#mobileMenu")?.classList.contains("is-open")
    ) {
      document.body.classList.remove("is-locked");
    }
    if (state.lastFocused instanceof HTMLElement) {
      state.lastFocused.focus({ preventScroll: true });
    }
  }, 200);
}

/* ============================================================================
   ОТСЛЕЖИВАНИЕ ЗАКАЗА ПО ТРЕК-НОМЕРУ
   ----------------------------------------------------------------------------
   Официальных открытых API у СДЭК и Почты нет, поэтому мы открываем их
   страницы отслеживания с уже подставленным номером в новой вкладке.
   Для нестандартных номеров используем агрегатор gdeposylka.ru.
   ========================================================================== */

/**
 * Приводит трек-номер к виду «только буквы и цифры»:
 * убирает пробелы, дефисы и прочие разделители.
 */
function normalizeTrackNumber(value) {
  return String(value || "").replace(/[^0-9a-zа-яё]/gi, "").toUpperCase();
}

/**
 * Определяет службу доставки по номеру.
 *  • 13 или 14 цифр — Почта России (стандарт ВПС: RB123456789RU — 13 знаков,
 *    но у Почты встречаются и 14-значные внутренние треки);
 *  • 10 цифр — СДЭК;
 *  • всё остальное — null (универсальный трекер).
 *
 * @returns {"post"|"cdek"|null}
 */
function detectTrackService(track) {
  if (!/^\d+$/.test(track)) return null;
  if (track.length === 13 || track.length === 14) return "post";
  if (track.length === 10) return "cdek";
  return null;
}

/**
 * Строит ссылку на официальную страницу отслеживания.
 * Если служба не определена или выбрана «Автоопределение» без совпадения —
 * ведём на gdeposylka.ru (универсальный трекер).
 *
 * @param {string} service — 'cdek' | 'post' | 'auto'
 * @param {string} track — уже нормализованный номер
 */
function buildTrackUrl(service, track) {
  const detected = service === "auto" ? detectTrackService(track) : service;

  /* Номер подставляем как параметр — так работают официальные страницы
     и агрегатор. */
  if (detected === "cdek") {
    return `https://www.cdek.ru/tracking?order_id=${encodeURIComponent(track)}`;
  }
  if (detected === "post") {
    return `https://www.pochta.ru/tracking#${encodeURIComponent(track)}`;
  }
  return `https://gdeposylka.ru/tracking/${encodeURIComponent(track)}`;
}

/** Человеческое название службы для подсказки. */
function getServiceLabel(service) {
  if (service === "cdek") return "СДЭК";
  if (service === "post") return "Почта России";
  return "универсальный трекер (gdeposylka.ru)";
}

/** Выбранная служба доставки в окне отслеживания. */
function getSelectedTrackService() {
  const checked = $('#trackOptions input[name="track-service"]:checked');
  return checked ? checked.value : "auto";
}

/** Показывает или скрывает ошибку поля трек-номера. */
function setTrackError(message) {
  const field = $("#trackField");
  const input = $("#trackInput");
  const error = $("#trackError");

  if (message) {
    field?.classList.add("is-invalid");
    input?.setAttribute("aria-invalid", "true");
    if (error) {
      error.textContent = message;
      error.hidden = false;
    }
  } else {
    field?.classList.remove("is-invalid");
    input?.removeAttribute("aria-invalid");
    if (error) {
      error.textContent = "";
      error.hidden = true;
    }
  }
}

/**
 * Подсказка под переключателем: какая служба будет использована.
 * Обновляется при вводе и при смене службы.
 */
function syncTrackHint() {
  const hint = $("#trackResolved");
  if (!hint) return;

  const track = normalizeTrackNumber($("#trackInput")?.value || "");
  const service = getSelectedTrackService();

  if (!track) {
    hint.hidden = true;
    hint.textContent = "";
    return;
  }

  hint.hidden = false;

  if (service !== "auto") {
    hint.textContent = `Будет открыто отслеживание: ${getServiceLabel(service)}`;
    return;
  }

  const detected = detectTrackService(track);
  hint.textContent = detected
    ? `Определено: ${getServiceLabel(detected)} (${track.length} знаков)`
    : `Служба не распознана (${track.length} знаков) — откроем универсальный трекер`;
}

/** Открывает окно отслеживания заказа. */
function openTrackModal() {
  const modal = $("#trackModal");
  if (!modal || !modal.hidden) return;

  state.lastFocused = document.activeElement;
  modal.hidden = false;
  document.body.classList.add("is-locked");

  /* Номер не стираем: покупатель может вернуться к проверке */
  syncTrackHint();

  requestAnimationFrame(() => {
    modal.classList.add("is-open");
    $("#trackInput")?.focus({ preventScroll: true });
  });
}

/** Закрывает окно отслеживания. */
function closeTrackModal() {
  const modal = $("#trackModal");
  if (!modal || modal.hidden) return;

  modal.classList.remove("is-open");

  window.setTimeout(() => {
    modal.hidden = true;
    if (
      !$("#productModal")?.classList.contains("is-open") &&
      !$("#cartDrawer")?.classList.contains("is-open") &&
      !$("#mobileMenu")?.classList.contains("is-open") &&
      !$("#legalModal")?.classList.contains("is-open")
    ) {
      document.body.classList.remove("is-locked");
    }
    if (state.lastFocused instanceof HTMLElement) {
      state.lastFocused.focus({ preventScroll: true });
    }
  }, 200);
}

/**
 * Обработчик «Проверить статус»:
 * нормализуем номер, проверяем на пустоту и открываем трекер в новой вкладке.
 */
function submitTrack() {
  const input = $("#trackInput");
  const raw = input ? input.value : "";
  const track = normalizeTrackNumber(raw);

  /* Очищаем поле от пробелов, чтобы номер можно было сразу скопировать */
  if (input && raw !== track) input.value = track;

  if (!track) {
    setTrackError("Введите трек-номер");
    input?.focus();
    return;
  }

  if (track.length < 6) {
    setTrackError("Трек-номер слишком короткий — проверьте ввод");
    input?.focus();
    return;
  }

  setTrackError("");

  const url = buildTrackUrl(getSelectedTrackService(), track);
  const opened = window.open(url, "_blank", "noopener,noreferrer");

  /* Некоторые блокировщики возвращают null — предупреждаем, что вкладка
     не открылась, и оставляем ссылку доступной. */
  if (opened) {
    showToast("Открываем страницу отслеживания");
  } else {
    showToast("Разрешите всплывающие окна, чтобы открыть трекер");
  }
}

/* ============================================================================
   КОРЗИНА — ОТКРЫТИЕ / ЗАКРЫТИЕ ПАНЕЛИ
   ========================================================================== */
function openCart() {
  const drawer = $("#cartDrawer");
  if (!drawer || !drawer.hidden) return;

  state.lastFocused = document.activeElement;
  drawer.hidden = false;
  document.body.classList.add("is-locked");

  /* При первом открытии корзины подстраховываемся: если город ещё
     не определён (сайт открыли офлайн или запрос не успел), пробуем снова. */
  if (!state.cityWasDetected && !($("#customerCity")?.value || "").trim()) {
    initBuyerCity(false);
  } else {
    renderCart();
  }

  requestAnimationFrame(() => {
    drawer.classList.add("is-open");
    drawer.querySelector("[data-close-cart].icon-btn")?.focus({ preventScroll: true });
  });
}

function closeCart() {
  const drawer = $("#cartDrawer");
  if (!drawer || drawer.hidden) return;

  drawer.classList.remove("is-open");

  window.setTimeout(() => {
    drawer.hidden = true;
    if (!$("#productModal")?.classList.contains("is-open") && !$("#mobileMenu")?.classList.contains("is-open")) {
      document.body.classList.remove("is-locked");
    }
    if (state.lastFocused instanceof HTMLElement) {
      state.lastFocused.focus({ preventScroll: true });
    }
  }, 240);
}

/* ============================================================================
   МОБИЛЬНОЕ МЕНЮ
   ========================================================================== */
function openMobileMenu() {
  const menu = $("#mobileMenu");
  const burger = $("#burger");
  if (!menu || !menu.hidden) return;

  menu.hidden = false;
  document.body.classList.add("is-locked");
  burger?.setAttribute("aria-expanded", "true");

  requestAnimationFrame(() => {
    menu.classList.add("is-open");
    menu.querySelector("[data-close-menu].icon-btn")?.focus({ preventScroll: true });
  });
}

function closeMobileMenu() {
  const menu = $("#mobileMenu");
  const burger = $("#burger");
  if (!menu || menu.hidden) return;

  menu.classList.remove("is-open");
  burger?.setAttribute("aria-expanded", "false");

  window.setTimeout(() => {
    menu.hidden = true;
    if (!$("#productModal")?.classList.contains("is-open") && !$("#cartDrawer")?.classList.contains("is-open")) {
      document.body.classList.remove("is-locked");
    }
    burger?.focus({ preventScroll: true });
  }, 240);
}

/* ============================================================================
   ПОИСК
   ========================================================================== */
function openSearch(focus = true) {
  const form = $("#searchForm");
  const toggle = $("#searchToggle");
  if (!form) return;

  form.classList.add("is-open");
  toggle?.setAttribute("aria-expanded", "true");
  toggle?.setAttribute("aria-label", "Свернуть поиск");

  if (focus) $("#searchInput")?.focus();
}

function closeSearch() {
  const form = $("#searchForm");
  const toggle = $("#searchToggle");
  const input = $("#searchInput");
  const clear = $("#searchClear");
  if (!form) return;

  form.classList.remove("is-open");
  toggle?.setAttribute("aria-expanded", "false");
  toggle?.setAttribute("aria-label", "Открыть поиск");

  if (input) input.value = "";
  if (clear) clear.hidden = true;

  if (state.query !== "") {
    state.query = "";
    renderCatalog();
  }
}

/* ============================================================================
   УВЕДОМЛЕНИЯ (TOASTS)
   ========================================================================== */
function showToast(message) {
  const container = $("#toasts");
  if (!container) return;

  const toast = el("div", { class: "toast", role: "status" }, [
    icon("check", "icon icon--sm"),
    el("span", { text: message }),
  ]);

  container.append(toast);

  window.setTimeout(() => {
    toast.classList.add("is-leaving");
    window.setTimeout(() => toast.remove(), 220);
  }, 2600);

  /* Не копим больше четырёх уведомлений одновременно */
  while (container.children.length > 4) {
    container.firstElementChild?.remove();
  }
}

/* ============================================================================
   БЛОКИРОВКА ПРОКРУТКИ И ФОКУСА
   ========================================================================== */

/** Элементы, доступные для Tab в открытом слое. */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea, select, [tabindex]:not([tabindex="-1"])';

/** Удерживает фокус внутри открытого слоя при нажатии Tab. */
function trapFocus(container, event) {
  if (event.key !== "Tab" || !container) return;

  const items = $$(FOCUSABLE, container).filter((node) => node.offsetParent !== null || node === document.activeElement);
  if (items.length === 0) return;

  const first = items[0];
  const last = items[items.length - 1];

  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

/** Закрывает верхний открытый слой по Esc. */
function closeTopLayer() {
  const review = $("#reviewModal");
  if (review && !review.hidden) {
    closeReviewModal();
    return true;
  }

  const track = $("#trackModal");
  if (track && !track.hidden) {
    closeTrackModal();
    return true;
  }

  const legal = $("#legalModal");
  if (legal && !legal.hidden) {
    closeLegalModal();
    return true;
  }

  const modal = $("#productModal");
  if (modal && !modal.hidden) {
    closeProductModal();
    return true;
  }

  const drawer = $("#cartDrawer");
  if (drawer && !drawer.hidden) {
    closeCart();
    return true;
  }

  const menu = $("#mobileMenu");
  if (menu && !menu.hidden) {
    closeMobileMenu();
    return true;
  }

  return false;
}

/* ============================================================================
   ЗАГРУЗКА СОСТОЯНИЯ
   ========================================================================== */

/** Восстанавливает корзину из localStorage с проверкой целостности. */
function loadCart() {
  const saved = storageGet(STORAGE_KEYS.cart, []);
  if (!Array.isArray(saved)) return;

  cart = saved
    .map((line) => {
      const productId = String(line?.productId || "");
      const variantId = String(line?.variantId || "");
      const qty = Number(line?.qty);

      const product = getProductById(productId);
      if (!product) return null;

      const variant = product.variants.find((item) => item.id === variantId) || product.variants[0];
      if (!variant) return null;

      if (!Number.isFinite(qty) || qty <= 0) return null;

      return {
        productId: product.id,
        variantId: variant.id,
        qty: Math.min(MAX_QTY, Math.floor(qty)),
      };
    })
    .filter(Boolean);
}

/** Восстанавливает промокод и доставку. */
function loadPreferences() {
  const savedPromo = storageGet(STORAGE_KEYS.promo, null);
  if (savedPromo && savedPromo.code) {
    const promo = findPromoCode(savedPromo.code);
    if (promo) {
      activePromo = { code: promo.code, discount: promo.discount };
      const input = $("#promoInput");
      if (input) input.value = promo.code;
      const percent = Math.round(promo.discount * 100);
      setPromoMessage(`Промокод ${promo.code} активирован: скидка ${percent}%`, "ok");
    }
  }

  const savedDelivery = storageGet(STORAGE_KEYS.delivery, null);
  if (savedDelivery && DELIVERY_OPTIONS.some((option) => option.id === savedDelivery)) {
    state.deliveryId = savedDelivery;
  }

  const savedCustomer = storageGet(STORAGE_KEYS.customer, null);
  if (savedCustomer && typeof savedCustomer === "object") {
    const fields = {
      "#customerName": "name",
      "#customerPhone": "phone",
      "#customerContact": "contact",
      "#customerCity": "city",
      "#customerAddress": "address",
      "#customerIndex": "index",
      "#customerComment": "comment",
    };

    Object.entries(fields).forEach(([selector, key]) => {
      const input = $(selector);
      if (input && savedCustomer[key]) input.value = savedCustomer[key];
    });
  }
}

/* ============================================================================
   ОБРАБОТЧИКИ КАТАЛОГА
   Вариант хранится в selectedVariants; при клике по пилюле
   обновляем цену и ссылку «Купить в 1 клик» без перерисовки всей сетки.
   ========================================================================== */
function handleGridClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  /* После свайпа браузер может прислать click — игнорируем его,
     чтобы модалка не открывалась случайно (флаг живёт 300 мс). */
  if (wasSwiped && !target.closest("a")) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }

  const control = target.closest("[data-action]");
  if (!control) return;

  const card = control.closest(".card");
  const productId = card?.dataset.id;
  if (!productId) return;

  const product = getProductById(productId);
  if (!product) return;

  const action = control.dataset.action;

  /* --- Листание фото прямо в карточке (без открытия модалки) --- */
  if (action === "card-prev" || action === "card-next" || action === "card-dot") {
    /* Клик по стрелке не должен открывать карточку и всплывать дальше */
    event.preventDefault();
    event.stopPropagation();

    const wrap = control.closest(".card__media-wrap");
    if (!wrap) return;

    const images = getGalleryImages(product);
    if (images.length < 2) return;

    /* Текущий слайд хранится в data-slide-index обёртки.
       Значение всегда нормализуем: старые данные или перерисовка
       не должны давать несуществующий индекс. */
    const total = images.length;
    const rawIndex = Number(wrap.dataset.slideIndex ?? wrap.dataset.index);
    const current = Number.isFinite(rawIndex) ? ((Math.trunc(rawIndex) % total) + total) % total : 0;

    let next = current;

    if (action === "card-next") next = current + 1;
    else if (action === "card-prev") next = current - 1;
    else next = Number(control.dataset.index) || 0;

    showCardPhoto(card, product, next);
    return;
  }

  if (action === "variant") {
    const variantId = control.dataset.variant;
    const variant = product.variants.find((item) => item.id === variantId);
    if (!variant) return;

    selectedVariants[productId] = variantId;

    /* Пилюли */
    $$(".pill", card).forEach((pill) => {
      const isActive = pill.dataset.variant === variantId;
      pill.classList.toggle("is-active", isActive);
      pill.setAttribute("aria-pressed", isActive ? "true" : "false");
    });

    /* Цена */
    const priceRow = card.querySelector('[data-role="price"]');
    if (priceRow) {
      priceRow.replaceChildren(el("span", { class: "card__now", text: formatPrice(variant.price) }));
      if (variant.oldPrice) {
        priceRow.append(el("s", { class: "card__old", text: formatPrice(variant.oldPrice) }));
      }
    }

    /* Ссылка «Купить в 1 клик» */
    const tg = card.querySelector('[data-action="quick-buy"]');
    if (tg) {
      tg.setAttribute("href", buildTelegramLink(buildQuickBuyText(product, variant)));
      tg.setAttribute("aria-label", `Купить в 1 клик: ${product.name}, ${variant.label}`);
    }

    /* Фото в карточке — под выбранный цвет/вариант */
    const variantImageIndex = resolveVariantImageIndex(product, variant, getGalleryImages(product));
    if (variantImageIndex >= 0) showCardPhoto(card, product, variantImageIndex);

    return;
  }

  if (action === "add") {
    const variantId = selectedVariants[productId] || product.variants[0].id;
    addToCart(productId, variantId, 1);
    return;
  }

  if (action === "quick-buy") {
    /* Ссылка открывается браузером; дополнительно фиксируем выбор варианта */
    const variantId = selectedVariants[productId] || product.variants[0].id;
    const variant = product.variants.find((item) => item.id === variantId);
    if (variant) control.setAttribute("href", buildTelegramLink(buildQuickBuyText(product, variant)));
    return;
  }

  if (action === "details") {
    const variantId = selectedVariants[productId] || product.variants[0].id;
    openProductModal(productId, variantId);
  }
}

/* ============================================================================
   АНИМАЦИИ И МИКРОИНТЕРАКТИВ
   ========================================================================== */

/* Единый наблюдатель для появления элементов при прокрутке. */
let revealObserver = null;

/* Пользователь попросил уменьшить анимацию — уважаем настройку системы. */
const prefersReducedMotion =
  typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Инициализирует наблюдатель появления.
 * Если браузер не поддерживает IntersectionObserver или включено
 * prefers-reduced-motion — элементы просто остаются видимыми.
 *
 * Срабатывание ОДНОРАЗОВОЕ: как только элемент показался, добавляем
 * is-visible и сразу снимаем наблюдение. Класс больше никогда не снимается —
 * именно повторный сброс при прокрутке вверх давал визуальные рывки
 * (элемент успевал «погаснуть», пока браузер дорисовывал кадр).
 *
 * Одна наблюдательская операция вместо постоянного отслеживания ещё и
 * заметно разгружает главный поток при быстрой прокрутке.
 */
function initReveal() {
  if (prefersReducedMotion || !("IntersectionObserver" in window)) return;

  revealObserver = new IntersectionObserver(
    (entries, observer) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;

        const node = entry.target;
        node.classList.add("is-visible");
        /* Совместимость со старым классом */
        node.classList.add("is-revealed");

        /* Одноразово: снимаем наблюдение, назад элемент не прячем */
        observer.unobserve(node);
      });
    },
    {
      /* Срабатываем, когда элемент показался хотя бы на 12% — край уже
         заметно в кадре, но ещё не на самой линии сгиба. */
      rootMargin: "0px 0px -8% 0px",
      threshold: 0.12,
    }
  );
}

/**
 * Готовит элемент к появлению.
 * Каскад задаётся CSS-переменной --stagger (0, 1 или 2) — без вычислений
 * в JS: браузер сам умножает её на шаг в transition-delay.
 *
 * @param {Element} node
 * @param {number} index — позиция в ряду; берём остаток от деления на 3
 */
function prepareReveal(node, index = 0) {
  if (!node || !revealObserver) return;

  /* Элемент уже под наблюдением — повторно не готовим, иначе
     при перерисовке сетки он мигнёт и проиграет анимацию заново. */
  if (node.classList.contains("reveal-init")) return;

  /* Только номер в ряду: 0, 1 или 2. Никаких расчётов миллисекунд. */
  node.style.setProperty("--stagger", String(index % 3));
  node.classList.add("reveal-init");
  revealObserver.observe(node);
}

/**
 * Анимирует появление карточек в сетке с коротким каскадом.
 * Задержка ограничена тремя ступенями (0 / 50 / 100 мс) по индексу в ряду:
 * длинные очереди заставляли карточки «зависать» в ожидании своей
 * turn и выглядели как дёргание при быстрой прокрутке.
 *
 * Вызывается после каждой перерисовки сетки (фильтры, поиск).
 */
function revealGridItems(grid) {
  if (!grid || !revealObserver) return;

  Array.from(grid.children).forEach((node, index) => {
    prepareReveal(node, index);
  });
}

/**
 * Готовит к появлению статические секции страницы:
 * преимущества/доставка/поддержка, ленту преимуществ и подвал.
 */
function initSectionReveal() {
  if (!revealObserver) return;

  /* Ряды однотипных карточек — с каскадом внутри ряда */
  [".info__grid", ".support", ".strip__inner"].forEach((selector) => {
    $$(selector).forEach((group) => {
      Array.from(group.children).forEach((node, index) => prepareReveal(node, index));
    });
  });

  /* Заголовки секций — по одному, без каскада */
  $$(".section__head").forEach((node) => prepareReveal(node, 0));

  /* Подвал целиком */
  const footerInner = $(".footer__inner");
  if (footerInner) prepareReveal(footerInner, 0);
}

/* ============================================================================
   АВТООПРЕДЕЛЕНИЕ ГОРОДА ПО IP
   ========================================================================== */

/* Сколько ждём ответа геолокации, прежде чем считать по Владивостоку. */
const GEO_TIMEOUT_MS = 4000;

/**
 * Запрашивает город пользователя у бесплатного сервиса ipwho.is.
 * Никогда не бросает исключений и не задерживает интерфейс:
 * при любой ошибке (офлайн, блокировка, таймаут) возвращает null,
 * и расчёт идёт по DEFAULT_CITY (Владивосток).
 *
 * @returns {Promise<{city: string, region: string}|null>}
 */
async function detectCityByIp() {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), GEO_TIMEOUT_MS);

  try {
    const response = await fetch("https://ipwho.is/?lang=ru", {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });

    if (!response.ok) return null;

    const data = await readJsonSafe(response);
    if (!data || data.success === false) return null;

    const city = String(data.city || "").trim();
    const region = String(data.region || "").trim();
    if (!city) return null;

    return { city, region };
  } catch (error) {
    /* Таймаут или сетевая ошибка — тихо откатываемся на город по умолчанию */
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Определяет город и подставляет его в поле «Город».
 * Поле заполняется только если покупатель ещё ничего не ввёл сам —
 * ручной ввод всегда в приоритете.
 *
 * @param {boolean} force — перезаписать поле (при открытии корзины, если пусто)
 */
async function initBuyerCity(force = false) {
  const cityInput = $("#customerCity");

  const detected = await detectCityByIp();
  const city = detected ? detected.city : DEFAULT_CITY;

  state.detectedCity = city;
  state.cityWasDetected = Boolean(detected && detected.city);

  if (cityInput && (force || !cityInput.value.trim())) {
    cityInput.value = city;
  }

  /* Город мог повлиять на тарифы — пересчитываем корзину */
  renderCart();

  const hint = $("#geoHint");
  if (hint) {
    hint.textContent = detected
      ? `Определён по IP: ${city}. Можно изменить.`
      : `Не удалось определить город — по умолчанию ${DEFAULT_CITY}. Можно изменить.`;
  }
}

/** Добавляет класс изменения шапки при прокрутке. */
function initHeaderScroll() {
  const header = $("#header");
  if (!header) return;

  let ticking = false;

  const update = () => {
    const scrolled = window.scrollY > 8;
    header.classList.toggle("is-scrolled", scrolled);
    ticking = false;
  };

  /* rAF-троттлинг: не больше одной проверки на кадр */
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(update);
  };

  window.addEventListener("scroll", onScroll, { passive: true });
  update();
}

/**
 * Короткая «пульсация» счётчика товаров в шапке.
 * Снимаем и заново ставим класс, чтобы анимация проигрывалась
 * даже при быстрых повторных добавлениях.
 */
function pulseCartCount() {
  const counter = $("#cartCount");
  if (!counter || prefersReducedMotion) return;

  counter.classList.remove("is-pulsing");
  /* Чтение offsetWidth заставляет браузер перезапустить анимацию */
  void counter.offsetWidth;
  counter.classList.add("is-pulsing");
}

/* ============================================================================
   HOVER-ЭФФЕКТ КАРТОЧЕК ТОВАРОВ
   ----------------------------------------------------------------------------
   Сам подъём и тень заданы в CSS (@media (hover: hover)). JS добавляет только
   то, что CSS сделать не может:
   • класс .is-hovered — резервный сигнал, если :hover не сработал
     (например, при навигации стрелками по фокусу);
   • сброс «залипания» после перерисовки каталога или ухода курсора
     за пределы окна;
   • учитываем, что после смены фильтра элементы пересоздаются.
   ========================================================================== */

const canHover =
  typeof window.matchMedia === "function" &&
  window.matchMedia("(hover: hover) and (pointer: fine)").matches;

/** Снимает подсветку со всех карточек (например, при уходе со страницы). */
function clearCardHover() {
  $$(".card.is-hovered").forEach((card) => card.classList.remove("is-hovered"));
}

/** Включает hover-эффект карточек каталога. */
function initCardHover() {
  if (!canHover) return;

  /* Делегирование: карточки пересоздаются при смене фильтра и поиске,
     поэтому слушатели вешаем на контейнеры, а не на сами карточки. */
  ["#productGrid", "#newGrid"].forEach((selector) => {
    const grid = $(selector);
    if (!grid) return;

    grid.addEventListener("pointerover", (event) => {
      /* Только курсор мыши: касания не должны давать hover-состояние */
      if (event.pointerType !== "mouse") return;

      const card = event.target instanceof Element ? event.target.closest(".card") : null;
      if (!card || !grid.contains(card)) return;

      /* Курсор уже «внутри» этой карточки — повторно не обрабатываем */
      if (card.classList.contains("is-hovered")) return;

      clearCardHover();
      card.classList.add("is-hovered");
    });

    grid.addEventListener("pointerleave", (event) => {
      if (event.pointerType !== "mouse") return;
      clearCardHover();
    });
  });

  /* Ушёл из окна браузера — гасим подсветку, чтобы карточка
     не осталась «выплывшей» при возврате. */
  document.addEventListener("mouseleave", clearCardHover);
  window.addEventListener("blur", clearCardHover);
}

/* ============================================================================
   ИНИЦИАЛИЗАЦИЯ
   ========================================================================== */
function init() {
  /* --- Подвал: год --- */
  const year = $("#footerYear");
  if (year) year.textContent = String(new Date().getFullYear());

  /* --- Подвал: реквизиты продавца из LEGAL_INFO --- */
  renderFooterRequisites();

  /* --- Telegram-ссылки --- */
  initTelegramLinks();

  /* --- Анимации: наблюдатель появления и состояние шапки --- */
  initReveal();
  initHeaderScroll();
  /* --- Hover-эффект карточек (только для мыши) --- */
  initCardHover();

  /* --- Первичная отрисовка --- */
  loadCart();
  renderTabs();
  renderCatalog();
  renderNewArrivals();
  renderReviews();
  /* Статические секции готовим к появлению после первой отрисовки */
  initSectionReveal();
  renderDeliveryOptions();
  loadPreferences();
  /* После восстановления способа доставки приводим блок адреса в нужное состояние */
  syncAddressBlock();
  renderCart();

  /* --- Автоопределение города по IP ---
     Запускаем сразу после первой отрисовки: интерфейс уже рабочий,
     а город подставится в поле и тарифы пересчитаются, как только
     придёт ответ (или сразу — на Владивосток, если запрос не прошёл). */
  initBuyerCity(true);

  /* --- Делегирование кликов по товарам (каталог и новинки) --- */
  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    if (target.closest("#productGrid") || target.closest("#newGrid")) {
      handleGridClick(event);
    }
  });

  /* --- Табы категорий --- */
  $("#categoryTabs")?.addEventListener("click", (event) => {
    const tab = event.target instanceof Element ? event.target.closest(".tab") : null;
    if (!tab) return;

    const category = tab.dataset.category;
    if (!category || category === state.category) return;

    state.category = category;
    syncTabs();
    renderCatalog();
  });

  /* --- Кнопка «Перейти в каталог» в hero --- */
  $("#heroCatalogBtn")?.addEventListener("click", () => {
    /* Сбрасываем фильтры, чтобы пользователь увидел весь ассортимент */
    if (state.category !== "all" || state.query) {
      state.category = "all";
      state.query = "";
      const input = $("#searchInput");
      if (input) input.value = "";
      const clear = $("#searchClear");
      if (clear) clear.hidden = true;
      syncTabs();
      renderCatalog();
    }
  });

  /* --- Поиск --- */
  const searchToggle = $("#searchToggle");
  const searchForm = $("#searchForm");
  const searchInput = $("#searchInput");
  const searchClear = $("#searchClear");

  searchToggle?.addEventListener("click", () => {
    if (searchForm?.classList.contains("is-open")) {
      closeSearch();
    } else {
      openSearch(true);
    }
  });

  searchInput?.addEventListener("input", () => {
    state.query = searchInput.value;
    if (searchClear) searchClear.hidden = searchInput.value === "";
    renderCatalog();
  });

  searchClear?.addEventListener("click", () => {
    if (!searchInput) return;
    searchInput.value = "";
    state.query = "";
    searchClear.hidden = true;
    searchInput.focus();
    renderCatalog();
  });

  searchForm?.addEventListener("submit", (event) => {
    event.preventDefault();

    const value = (searchInput?.value || "").trim();
    state.query = value;

    /* Показываем результаты по всем категориям, чтобы ничего не терялось */
    if (value && state.category !== "all") {
      state.category = "all";
      syncTabs();
    }

    renderCatalog();

    document.getElementById("catalog")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  /* Закрываем поиск по Esc, если он пуст */
  searchInput?.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !searchInput.value) {
      closeSearch();
    }
  });

  /* --- Корзина --- */
  $("#cartOpen")?.addEventListener("click", openCart);

  $$("[data-close-cart]").forEach((node) => {
    node.addEventListener("click", closeCart);
  });

  $("#cartList")?.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const button = target ? target.closest("[data-action]") : null;
    const item = button ? button.closest(".cart-item") : null;
    if (!button || !item) return;

    const productId = item.dataset.product;
    const variantId = item.dataset.variant;

    if (button.dataset.action === "qty-plus") changeQty(productId, variantId, 1);
    if (button.dataset.action === "qty-minus") changeQty(productId, variantId, -1);
    if (button.dataset.action === "remove") removeFromCart(productId, variantId);
  });

  /* Кнопка «Перейти в каталог» из корзины */
  $$("[data-go-catalog]").forEach((node) => {
    node.addEventListener("click", () => {
      resetToEmptyCartView();
      closeCart();
      document.getElementById("catalog")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  /* --- Доставка --- */
  $("#deliveryOptions")?.addEventListener("change", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.name !== "delivery") return;

    state.deliveryId = input.value;
    storageSet(STORAGE_KEYS.delivery, state.deliveryId);

    /* Показываем или скрываем адрес в зависимости от способа доставки */
    syncAddressBlock();
    renderCart();
  });

  /* Снимаем подсветку ошибки, как только пользователь начал исправлять поле */
  const errorMap = {
    customerName: "nameError",
    customerPhone: "phoneError",
    customerContact: "contactError",
    customerCity: "cityError",
    customerAddress: "addressError",
    customerIndex: "indexError",
  };

  Object.entries(errorMap).forEach(([inputId, errorId]) => {
    $(`#${inputId}`)?.addEventListener("input", () => {
      const field = $(`#${inputId}`)?.closest(".field");
      if (field?.classList.contains("is-invalid")) setFieldError(inputId, errorId, "");
    });
  });

  /* Индекс — только цифры, максимум 6 символов */
  $("#customerIndex")?.addEventListener("input", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const digits = input.value.replace(/\D/g, "").slice(0, 6);
    if (input.value !== digits) input.value = digits;
    /* Индекс влияет на зону доставки — пересчитываем сразу */
    renderCart();
  });

  /* Город и индекс: мгновенный пересчёт стоимости и сроков доставки
     на каждое изменение, без перезагрузки страницы. */
  $("#customerCity")?.addEventListener("input", () => {
    renderCart();
  });

  $("#customerCity")?.addEventListener("change", () => {
    renderCart();
  });

  /* --- Промокод --- */
  $("#promoApply")?.addEventListener("click", () => {
    applyPromo($("#promoInput")?.value || "");
  });

  $("#promoInput")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      applyPromo($("#promoInput")?.value || "");
    }
  });

  /* --- Оформление заказа --- */
  $("#checkoutForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    submitOrder($("#submitOrderBtn"));
  });

  /* Кнопка «Подтвердить заказ» лежит вне <form>, поэтому отправка
     по form="checkoutForm" обрабатывается тем же submit-событием. */

  $("#telegramOrderBtn")?.addEventListener("click", sendOrderToTelegram);

  /* --- Галерея: свайп на телефоне --- */
  const gallery = $("#modalGallery");
  if (gallery) {
    gallery.addEventListener("touchstart", onGalleryTouchStart, { passive: true });
    gallery.addEventListener("touchend", onGalleryTouchEnd, { passive: true });
  }

  /* --- Стрелки и точки на карточках каталога ---
     Гасим pointerdown/touchstart, чтобы касание не «уходило» в карточку
     или в обработчик свайпа и первый тап срабатывал сразу. */
  ["#productGrid", "#newGrid"].forEach((selector) => {
    const grid = $(selector);
    if (!grid) return;

    grid.addEventListener(
      "pointerdown",
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target) return;
        const control = target.closest(".card__arrow, .card__dot");
        if (!control) return;
        event.stopPropagation();
      },
      true
    );

    grid.addEventListener(
      "touchstart",
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target) return;
        const control = target.closest(".card__arrow, .card__dot");
        if (!control) return;
        event.stopPropagation();
      },
      { passive: true, capture: true }
    );
  });

  /* --- Свайп фото прямо в карточках каталога --- */
  initCardSwipe();

  /* --- Модальное окно --- */
  $("#productModal")?.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    if (target.closest("[data-close-modal]")) {
      closeProductModal();
      return;
    }

    /* Стрелки галереи */
    if (target.closest("#galleryPrev")) {
      stepGallery(-1);
      return;
    }

    if (target.closest("#galleryNext")) {
      stepGallery(1);
      return;
    }

    /* Клик по миниатюре */
    const thumb = target.closest("#galleryThumbs .gallery-thumb");
    if (thumb) {
      showGallerySlide(Number(thumb.dataset.index) || 0);
      return;
    }

    const pill = target.closest("#modalPills .pill");
    if (pill) {
      modalVariantId = pill.dataset.variant;
      selectedVariants[modalProductId] = modalVariantId;
      renderModal();
      renderCatalog();
      renderNewArrivals();
      return;
    }

    if (target.closest("#modalAdd")) {
      if (!modalProductId) return;
      addToCart(modalProductId, modalVariantId, modalQty);
      closeProductModal();
    }
  });

  /* --- Мобильное меню --- */
  $("#burger")?.addEventListener("click", () => {
    const menu = $("#mobileMenu");
    if (menu && menu.hidden) {
      openMobileMenu();
    } else {
      closeMobileMenu();
    }
  });

  $$("[data-close-menu]").forEach((node) => {
    node.addEventListener("click", closeMobileMenu);
  });

  /* Закрываем меню при переходе по ссылке */
  $$("#mobileMenu .mobile-menu__link").forEach((link) => {
    link.addEventListener("click", () => closeMobileMenu());
  });

  /* --- Клик по фону под модальным окном/панелью --- */
  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    if (target.classList.contains("drawer__backdrop")) closeCart();
    if (target.classList.contains("mobile-menu__backdrop")) closeMobileMenu();
  });

  /* --- Клавиатура: Esc и Tab --- */
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeTopLayer();
      return;
    }

    /* Стрелки листают фото, если открыто окно товара.
       Поля ввода не перехватываем — там стрелки двигают курсор. */
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      const productModal = $("#productModal");
      const isModalOpen = productModal && !productModal.hidden;
      const inField = event.target instanceof Element && event.target.closest("input, textarea, select");

      if (isModalOpen && !inField && galleryImages.length > 1) {
        event.preventDefault();
        stepGallery(event.key === "ArrowRight" ? 1 : -1);
      }
      return;
    }

    if (event.key === "Tab") {
      const review = $("#reviewModal");
      if (review && !review.hidden) {
        trapFocus(review.querySelector(".modal__dialog--review"), event);
        return;
      }

      const track = $("#trackModal");
      if (track && !track.hidden) {
        trapFocus(track.querySelector(".modal__dialog--track"), event);
        return;
      }

      const legal = $("#legalModal");
      if (legal && !legal.hidden) {
        trapFocus(legal.querySelector(".modal__dialog--doc"), event);
        return;
      }

      const modal = $("#productModal");
      if (modal && !modal.hidden) {
        trapFocus(modal.querySelector(".modal__dialog"), event);
        return;
      }

      const drawer = $("#cartDrawer");
      if (drawer && !drawer.hidden && drawer.classList.contains("is-open")) {
        trapFocus(drawer.querySelector(".drawer__panel"), event);
        return;
      }

      const menu = $("#mobileMenu");
      if (menu && !menu.hidden) {
        trapFocus(menu.querySelector(".mobile-menu__panel"), event);
      }
    }
  });

  /* --- Кнопка «Наверх» --- */
  const toTop = $("#toTop");
  if (toTop) {
    const syncToTop = () => {
      toTop.hidden = window.scrollY < 600;
    };

    window.addEventListener("scroll", syncToTop, { passive: true });
    syncToTop();

    toTop.addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  /* --- Юридические документы в подвале открываются в модальном окне --- */
  $$("[data-doc]").forEach((node) => {
    node.addEventListener("click", (event) => {
      event.preventDefault();
      openLegalModal(node.dataset.doc);
    });
  });

  $$("[data-close-legal]").forEach((node) => {
    node.addEventListener("click", closeLegalModal);
  });

  /* --- Отслеживание заказа --- */
  $$("[data-open-track]").forEach((node) => {
    node.addEventListener("click", (event) => {
      event.preventDefault();
      /* Из мобильного меню сначала закрываем шторку, иначе она перекроет окно */
      if (node.closest("#mobileMenu")) closeMobileMenu();
      openTrackModal();
    });
  });

  $$("[data-close-track]").forEach((node) => {
    node.addEventListener("click", closeTrackModal);
  });

  $("#trackForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    submitTrack();
  });

  /* Подсказка «какая служба будет использована» — на ввод и смену службы */
  $("#trackInput")?.addEventListener("input", () => {
    /* Номер вводим без пробелов и мусора */
    const input = $("#trackInput");
    const cleaned = normalizeTrackNumber(input.value);
    if (input.value !== cleaned) input.value = cleaned;

    /* Ошибку снимаем, как только покупатель начал печатать */
    if ($("#trackField")?.classList.contains("is-invalid")) setTrackError("");
    syncTrackHint();
  });

  $("#trackOptions")?.addEventListener("change", syncTrackHint);

  /* --- Отзывы и модальное окно «Оставить отзыв» --- */
  $("#reviewOpen")?.addEventListener("click", openReviewModal);

  $$("[data-close-review]").forEach((node) => {
    node.addEventListener("click", closeReviewModal);
  });

  /* Интерактивные звёзды: наведение подсвечивает, клик фиксирует оценку */
  const starButtons = $$("#reviewStars .rating-star");

  starButtons.forEach((star) => {
    const value = Number(star.dataset.rating);

    star.addEventListener("mouseenter", () => syncReviewStars(value));
    star.addEventListener("focus", () => syncReviewStars(value));

    star.addEventListener("click", () => {
      reviewRating = value;
      syncReviewStars(value);
      const ratingError = $("#ratingError");
      if (ratingError) ratingError.hidden = true;
    });

    /* Клавиатура: стрелки переключают оценку */
    star.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const next = Math.min(5, Math.max(1, value + (event.key === "ArrowRight" ? 1 : -1)));
      $(`#reviewStars .rating-star[data-rating="${next}"]`)?.focus();
    });
  });

  /* Возвращаем подсветку к выбранной оценке, когда курсор уходит */
  $("#reviewStars")?.addEventListener("mouseleave", () => syncReviewStars(reviewRating));

  $("#reviewForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    submitReview($("#reviewSubmit"));
  });

  /* Ошибки полей отзыва снимаем при вводе */
  REVIEW_FIELDS.forEach(({ input, error }) => {
    $(`#${input}`)?.addEventListener("input", () => {
      const field = $(`#${input}`)?.closest(".field");
      if (field?.classList.contains("is-invalid")) setReviewFieldError(input, error, "");
    });
  });

  /* --- Чат поддержки --- */
  $("#chatOpen")?.addEventListener("click", () => {
    const panel = $("#chatPanel");
    setChatOpen(Boolean(panel && panel.hidden));
  });

  $("#chatClose")?.addEventListener("click", () => setChatOpen(false));

  $("#chatForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    submitChatQuestion($("#chatSubmit"));
  });

  /* Чипсы: подставляют готовый вопрос в поле одним кликом */
  $$("#chatChips .chat-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const input = $("#chatMessage");
      if (!input) return;

      const phrase = chip.dataset.chatChip || "";
      /* Дописываем к уже введённому тексту, не затирая его */
      const current = input.value.trim();
      input.value = current ? `${current}. ${phrase}` : phrase;

      setChatFieldError("chatMessage", "chatMessageError", "");
      input.focus({ preventScroll: true });
      syncChatChipsState();
    });
  });

  /* Ошибки полей чата снимаем при вводе */
  $("#chatContact")?.addEventListener("input", () => {
    if ($("#chatContact")?.closest(".field")?.classList.contains("is-invalid")) {
      setChatFieldError("chatContact", "chatContactError", "");
    }
  });

  $("#chatMessage")?.addEventListener("input", () => {
    if ($("#chatMessage")?.closest(".field")?.classList.contains("is-invalid")) {
      setChatFieldError("chatMessage", "chatMessageError", "");
    }
    syncChatChipsState();
  });

  /* Закрытие чата по Esc — только когда он открыт */
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const panel = $("#chatPanel");
    if (panel && !panel.hidden) {
      /* Не мешаем другим слоям: если открыт модал/корзина, они закроются сами */
      const otherLayerOpen =
        !$("#productModal")?.hidden ||
        !$("#legalModal")?.hidden ||
        !$("#trackModal")?.hidden ||
        !$("#cartDrawer")?.hidden;
      if (!otherLayerOpen) {
        event.stopPropagation();
        setChatOpen(false);
      }
    }
  }, true);

  /* --- Синхронизация корзины между вкладками --- */
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEYS.cart) return;

    loadCart();
    renderCart();
  });

  /* --- Активная ссылка в навигации при скролле --- */
  const navLinks = $$(".nav__link");
  const sections = navLinks
    .map((link) => {
      const id = link.getAttribute("href")?.replace("#", "");
      return id ? document.getElementById(id) : null;
    })
    .filter(Boolean);

  if (sections.length && "IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          navLinks.forEach((link) => {
            link.classList.toggle("is-active", link.getAttribute("href") === `#${entry.target.id}`);
          });
        });
      },
      { rootMargin: "-45% 0px -50% 0px", threshold: 0 }
    );

    sections.forEach((section) => observer.observe(section));
  }

  /* --- Прямые ссылки на документы: site.ru/#offer открывает оферту --- */
  const openDocFromHash = () => {
    const docId = window.location.hash.replace("#", "");
    if (docId && getLegalDocument(docId)) openLegalModal(docId);
  };

  openDocFromHash();
  window.addEventListener("hashchange", openDocFromHash);
}

/* Запускаем после разбора DOM: модуль подключён в <head> с defer-семантикой,
   но на всякий случай проверяем готовность документа. */
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
