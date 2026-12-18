"use strict";

const FREE_SHIPPING_UAH = 1500;
const PAGE_SIZE = 24;

const SUPABASE_URL = "https://cdnydfqmxqhqskailrhr.supabase.co";
const SUPABASE_KEY = "sb_publishable_X0LkNUQKWQ4AvxP2HPHAkg_tEiATQlY";
const sb = window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null;

const CAT_LABELS_UK = {
  all: "Усі товари",
  cases: "Чохли",
  glass: "Захисне скло та плівки",
  camera_protection: "Захист камери",
  magsafe: "MagSafe гаманці та візитниці",
  charging: "Зарядні пристрої",
  power: "Повербанки та АКБ",
  cables: "Кабелі та перехідники",
  audio: "Навушники та аудіо",
  car: "Автоаксесуари",
  holders: "Тримачі та підставки",
  smartwatch: "Смарт-годинники та ремінці",
  lamps: "Лампи та освітлення",
  photo: "Штативи та моноподи",
  projectors: "Проектори",
  cameras: "Камери та відеоспостереження",
  furniture: "Крісла та меблі",
  transport: "Вело та транспорт",
  home: "Для дому та техніка",
  stylus: "Стилуси",
  trackers: "Трекери та пульти",
  gaming: "Геймінг",
  bags: "Сумки та рюкзаки",
  memory: "Пам'ять та накопичувачі",
  periphery: "Комп'ютерна периферія",
  other: "Інше",
};

const state = {
  allProducts: [],
  categories: [],
  filtered: [],
  visibleCount: PAGE_SIZE,
  category: "all",
  brand: null,
  model: null,
  brandModelFilter: "",
  search: "",
  sort: "featured",
  onlyAvailable: true,
  cart: loadCart(),
  user: null,
  profile: null,
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const nf = new Intl.NumberFormat("uk-UA", { maximumFractionDigits: 0 });
function formatPrice(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "Ціну уточнюйте";
  return `${nf.format(Math.round(Number(val)))} ₴`;
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

/* ---------- Оригінальні зображення товарів ---------- */
function imgTag(url, attrs = "") {
  return `<img src="${esc(url)}" referrerpolicy="no-referrer" ${attrs}>`;
}

function catTitle(slug, fallback) {
  return CAT_LABELS_UK[slug] || fallback || "Аксесуари";
}

function availMeta(text) {
  const t = (text || "").toLowerCase();
  if (t.includes("немає") || t.includes("нет") || t.includes("снят")) {
    return { label: "Немає", color: "var(--danger)" };
  }
  if (t.includes("закінч") || t.includes("заканч") || t.includes("ожид") || t.includes("очіку")) {
    return { label: "Закінчується", color: "var(--warn)" };
  }
  return { label: "В наявності", color: "var(--ok)" };
}

/* ---------- Theme ---------- */
function syncThemeColor(theme) {
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "dark" ? "#1a1a20" : "#ffffff");
}

function initTheme() {
  const saved = localStorage.getItem("monolith_theme_v2");
  const theme = saved === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", theme);
  syncThemeColor(theme);
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute("data-theme") || "light";
  const next = cur === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("monolith_theme_v2", next);
  syncThemeColor(next);
}

function syncBodyScrollLock() {
  const anyOpen =
    !$("#product-backdrop")?.hidden ||
    !$("#checkout-backdrop")?.hidden ||
    !$("#account-backdrop")?.hidden ||
    !$("#cart-backdrop")?.hidden;
  document.body.style.overflow = anyOpen ? "hidden" : "";
}

/* ---------- Toast ---------- */
let toastTimer = null;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
}

/* ---------- Cart Storage ---------- */
function loadCart() {
  try {
    return JSON.parse(localStorage.getItem("monolith_cart") || "[]");
  } catch {
    return [];
  }
}

function saveCart() {
  localStorage.setItem("monolith_cart", JSON.stringify(state.cart));
  renderCartBadge();
}

function canBuyProduct(p) {
  return Boolean(p && isInStock(p) && p.price !== null && p.price !== undefined && Number(p.price) > 0);
}

function askManagerAboutProduct(product) {
  if (!product) return;
  $("#product-backdrop").hidden = true;
  syncBodyScrollLock();
  const contacts = $("#contacts");
  if (contacts) contacts.scrollIntoView({ behavior: "smooth", block: "start" });
  const form = $("#contact-form");
  if (form?.elements?.message) {
    form.elements.message.value = `Доброго дня! Цікавить актуальна ціна та замовлення товару: ${product.name} (Артикул: ${product.sku})`;
    setTimeout(() => (form.elements.name?.value ? form.elements.phone : form.elements.name)?.focus(), 450);
  }
  toast("Залиште контакти — менеджер повідомить ціну");
}

function reconcileCart() {
  if (!state.cart.length || !state.allProducts.length) return;
  const byId = new Map(state.allProducts.map((p) => [p.id, p]));
  const cleaned = [];
  for (const item of state.cart) {
    const prod = byId.get(item.id);
    if (!prod || !canBuyProduct(prod)) continue;
    const qty = Math.max(1, Math.min(99, Math.floor(Number(item.qty) || 1)));
    cleaned.push({
      id: prod.id,
      supplier: prod.supplier || "",
      name: prod.name,
      price: Number(prod.price),
      cost_price: Number(prod.cost_price) || 0,
      image: prod.images?.[0] || item.image || "",
      sku: prod.sku,
      qty,
    });
  }
  if (JSON.stringify(cleaned) !== JSON.stringify(state.cart)) {
    state.cart = cleaned;
    saveCart();
  }
}

function addToCart(productId, qty = 1, customImage = null, variantNote = "") {
  const product = state.allProducts.find((p) => p.id === productId);
  if (!product) return;
  if (!isInStock(product)) {
    toast("Цього товару зараз немає в наявності");
    return;
  }
  if (product.price === null || product.price === undefined || Number(product.price) <= 0) {
    askManagerAboutProduct(product);
    return;
  }
  const cartKey = variantNote ? `${product.id}#${variantNote}` : product.id;
  const existing = state.cart.find((c) => (c.cartKey || c.id) === cartKey);
  if (existing) {
    existing.qty = Math.min(99, existing.qty + qty);
  } else {
    state.cart.push({
      id: product.id,
      cartKey,
      supplier: product.supplier || "",
      name: variantNote ? `${product.name} (${variantNote})` : product.name,
      price: Number(product.price),
      cost_price: Number(product.cost_price) || 0,
      image: customImage || product.images?.[0] || "",
      sku: product.sku,
      qty: Math.min(99, Math.max(1, qty)),
    });
  }
  saveCart();
  toast("Додано в кошик");
}

function updateCartQty(cartKey, delta) {
  const item = state.cart.find((c) => (c.cartKey || c.id) === cartKey);
  if (!item) return;
  item.qty += delta;
  if (item.qty <= 0) {
    state.cart = state.cart.filter((c) => (c.cartKey || c.id) !== cartKey);
  }
  saveCart();
  renderCartDrawer();
}

function cartTotal() {
  return state.cart.reduce((sum, item) => sum + (Number(item.price) || 0) * item.qty, 0);
}

function cartCount() {
  return state.cart.reduce((sum, item) => sum + item.qty, 0);
}

function renderCartBadge() {
  $("#cart-count").textContent = String(cartCount());
}

function isInStock(p) {
  return availMeta(p.availability).label !== "Немає";
}

/* ---------- Розумний пошук (кирилиця ↔ латиниця + синоніми) ---------- */
const SEARCH_SYNONYMS = {
  айфон: ["iphone"],
  іфон: ["iphone"],
  про: ["pro"],
  макс: ["max"],
  плюс: ["plus"],
  міні: ["mini"],
  мини: ["mini"],
  ультра: ["ultra"],
  ейр: ["air"],
  эйр: ["air"],
  аир: ["air"],
  самсунг: ["samsung"],
  гелакси: ["galaxy"],
  гелаксі: ["galaxy"],
  галакси: ["galaxy"],
  сяоми: ["xiaomi"],
  сяомі: ["xiaomi"],
  ксяоми: ["xiaomi"],
  ксяомі: ["xiaomi"],
  редми: ["redmi"],
  редмі: ["redmi"],
  поко: ["poco"],
  реалми: ["realme"],
  реалмі: ["realme"],
  пиксель: ["pixel"],
  піксель: ["pixel"],
  хуавей: ["huawei"],
  онор: ["honor"],
  хонор: ["honor"],
  моторола: ["motorola", "moto"],
  оппо: ["oppo"],
  виво: ["vivo"],
  віво: ["vivo"],
  ванплас: ["oneplus"],
  хоко: ["hoco"],
  басеус: ["baseus"],
  борофон: ["borofone"],
  бенкс: ["benks"],
  магсейф: ["magsafe"],
  магсейв: ["magsafe"],
  тайпси: ["type-c", "typec", "usb-c"],
  тайпсі: ["type-c", "typec", "usb-c"],
  лайтнинг: ["lightning"],
  лайтнінг: ["lightning"],
  аирподс: ["airpods"],
  ейрподс: ["airpods"],
  эйрподс: ["airpods"],
  аиртаг: ["airtag"],
  ейртаг: ["airtag"],
  эпл: ["apple"],
  епл: ["apple"],
  вотч: ["watch"],
  воч: ["watch"],
  повербанк: ["powerbank", "power bank"],
  павербанк: ["powerbank", "power bank"],
  блютуз: ["bluetooth"],
  блютус: ["bluetooth"],
  лед: ["led"],
  ргб: ["rgb"],
  чохол: ["чохол", "чехол", "case"],
  чехол: ["чохол", "чехол", "case"],
  чохли: ["чохол", "чехол", "case"],
  чехлы: ["чохол", "чехол", "case"],
  скло: ["скло", "стекло", "glass"],
  стекло: ["скло", "стекло", "glass"],
  плівка: ["плівк", "пленк", "film"],
  пленка: ["плівк", "пленк", "film"],
  зарядка: ["заряд", "charger", "adapter"],
  кабель: ["кабел", "cable"],
  навушники: ["навушник", "наушник", "earpods", "airpods", "tws"],
  наушники: ["навушник", "наушник", "earpods", "airpods", "tws"],
  ремінець: ["ремінец", "ремешок", "strap"],
  ремешок: ["ремінец", "ремешок", "strap"],
  тримач: ["тримач", "держател", "holder"],
  держатель: ["тримач", "держател", "holder"],
  с: ["s", "c"],
  а: ["a"],
};

const CYR_TO_LAT = {
  а: "a", б: "b", в: "v", г: "g", ґ: "g", д: "d", е: "e", є: "e", ё: "e",
  ж: "zh", з: "z", и: "i", і: "i", ї: "i", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h",
  ц: "c", ч: "ch", ш: "sh", щ: "shch", ь: "", ъ: "", ы: "y", э: "e",
  ю: "yu", я: "ya",
};

function translitToLat(str) {
  let out = "";
  for (const ch of str) out += CYR_TO_LAT[ch] ?? ch;
  return out;
}

function escRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeSearchText(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/(iphone|ipad|airpods|redmi|note|poco|pixel|galaxy|xiaomi|honor|huawei|realme)(\d)/g, "$1 $2")
    .replace(/(\d)(pro|max|plus|mini|ultra|air)\b/g, "$1 $2")
    .replace(/\bpro(max)\b/g, "pro $1");
}

function tokenVariants(token) {
  const set = new Set([token]);
  if (SEARCH_SYNONYMS[token]) {
    for (const s of SEARCH_SYNONYMS[token]) set.add(s);
  }
  // Для комбінацій типу "с24", "а55", "м3" (кирилична літера + цифри)
  const letterNum = token.match(/^([а-яіїєґ])(\d+.*)$/);
  if (letterNum) {
    const lat = CYR_TO_LAT[letterNum[1]];
    if (lat) set.add(lat + letterNum[2]);
  }
  const tr = translitToLat(token);
  if (tr && tr !== token) set.add(tr);
  return Array.from(set);
}

function buildVariantRegex(v) {
  const e = escRe(v);
  // Чисті числа ("15", "13", "18") — суворі межі без десяткових крапок (0.15) та кодів (A1502)
  if (/^\d+$/.test(v)) {
    return new RegExp(`(?:^|[^a-zа-яіїєґ0-9.,])${e}(?=$|[^a-zа-яіїєґ0-9.,])`);
  }
  // Короткі слова/модифікатори ("pro", "max", "air", "mini", "plus", "s24") — точні межі слова
  if (v.length <= 4 || /^[a-z]\d+$/i.test(v)) {
    return new RegExp(`(?:^|[^a-zа-яіїєґ0-9])${e}(?=$|[^a-zа-яіїєґ0-9])`);
  }
  // Довші слова — межа початку слова
  return new RegExp(`(?:^|[^a-zа-яіїєґ0-9])${e}`);
}

/* ---------- Filtering & Sorting ---------- */
function applyFilters(resetPage = true) {
  if (resetPage) state.visibleCount = PAGE_SIZE;
  const rawTokens = normalizeSearchText(state.search)
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const tokenRegexGroups = rawTokens.map((t) => tokenVariants(t).map(buildVariantRegex));

  // Визначаємо модифікатори моделі у запиті ("15 про" не має показувати "15 Pro Max" або "12 Pro Max")
  const flatVariants = new Set(rawTokens.flatMap(tokenVariants));
  const hasPro = flatVariants.has("pro");
  const hasMax = flatVariants.has("max");
  const hasPlus = flatVariants.has("plus");
  const hasMini = flatVariants.has("mini");
  const hasUltra = flatVariants.has("ultra");
  const modelNums = rawTokens.filter((t) => /^\d{1,2}$/.test(t));

  const modelChecks = [];
  for (const n of modelNums) {
    const ne = escRe(n);
    if (hasPro && hasMax) {
      modelChecks.push(new RegExp(`(?:^|[^a-zа-яіїєґ0-9.,])${ne}\\s+pro\\s+max(?=$|[^a-zа-яіїєґ0-9])`));
    } else if (hasPro && !hasMax) {
      modelChecks.push(new RegExp(`(?:^|[^a-zа-яіїєґ0-9.,])${ne}\\s+pro(?=$|[^a-zа-яіїєґ0-9])(?!\\s+max(?:$|[^a-zа-яіїєґ0-9]))`));
    } else if (hasPlus) {
      modelChecks.push(new RegExp(`(?:^|[^a-zа-яіїєґ0-9.,])${ne}\\s+plus(?=$|[^a-zа-яіїєґ0-9])`));
    } else if (hasMini) {
      modelChecks.push(new RegExp(`(?:^|[^a-zа-яіїєґ0-9.,])${ne}\\s+mini(?=$|[^a-zа-яіїєґ0-9])`));
    } else if (hasUltra) {
      modelChecks.push(new RegExp(`(?:^|[^a-zа-яіїєґ0-9.,])${ne}\\s+ultra(?=$|[^a-zа-яіїєґ0-9])`));
    } else if (!hasMax) {
      // Якщо шукають просто "15" або "айфон 15" без Pro/Max/Plus/Mini — не підмішуємо Pro/Max/Plus/Mini для iPhone
      modelChecks.push({
        onlyIfIphone: true,
        re: new RegExp(`(?:^|[^a-zа-яіїєґ0-9.,])${ne}(?=$|[^a-zа-яіїєґ0-9.,])(?!\\s+(?:pro|max|plus|mini)(?:$|[^a-zа-яіїєґ0-9]))`),
      });
    }
  }

  const activeBrandIds = getActiveBrandProductIds();
  let list = state.allProducts.filter((p) => {
    if (state.onlyAvailable && !isInStock(p)) return false;
    if (activeBrandIds && !activeBrandIds.has(p.id)) return false;
    if (state.category !== "all" && p.category_slug !== state.category) return false;
    if (tokenRegexGroups.length) {
      const hay = p._searchHay || (p._searchHay = normalizeSearchText(`${p.name} ${p.brand} ${catTitle(p.category_slug, p.category)}`));
      for (const regexes of tokenRegexGroups) {
        if (!regexes.some((re) => re.test(hay))) return false;
      }
      for (const chk of modelChecks) {
        if (chk instanceof RegExp) {
          if (!chk.test(hay)) return false;
        } else if (chk.onlyIfIphone && hay.includes("iphone")) {
          if (!chk.re.test(hay)) return false;
        }
      }
    }
    return true;
  });

  if (state.sort === "price_asc") {
    list = [...list].sort((a, b) => (a.price ?? 1e9) - (b.price ?? 1e9));
  } else if (state.sort === "price_desc") {
    list = [...list].sort((a, b) => (b.price ?? -1) - (a.price ?? -1));
  } else if (state.sort === "name") {
    list = [...list].sort((a, b) => a.name.localeCompare(b.name, "uk"));
  }

  state.filtered = list;
  renderCategories();
  renderGrid();
}

/* ---------- Renderers ---------- */
let heroTimer = null;
let heroSlides = [];
let heroIdx = 0;

function pickRandomSlides(pool, count = 5) {
  const arr = [...pool];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, count);
}

function renderHeroSlide(animate = false) {
  const box = $("#hero-showcase");
  const featured = heroSlides[heroIdx];
  if (!featured) return;

  const renderContent = () => {
    box.innerHTML = `
      <div class="showcase-slide">
        <div class="showcase-img-wrap">
          ${imgTag(featured.images[0], `alt="${esc(featured.name)}"`)}
        </div>
        <div class="showcase-tag">${esc(featured.brand || catTitle(featured.category_slug, featured.category))}</div>
        <h3 class="showcase-title">${esc(featured.name)}</h3>
        <div class="showcase-foot">
          <span class="showcase-price">${formatPrice(featured.price)}</span>
          <span class="showcase-link">Детальніше →</span>
        </div>
      </div>
      ${
        heroSlides.length > 1
          ? `<div class="showcase-dots" aria-label="Слайд">${heroSlides
              .map(
                (_, i) =>
                  `<button class="showcase-dot ${i === heroIdx ? "active" : ""}" data-slide="${i}" aria-label="Товар ${i + 1}"></button>`
              )
              .join("")}</div>`
          : ""
      }
    `;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        box.classList.remove("is-fading");
      });
    });
  };

  if (animate) {
    box.classList.add("is-fading");
    setTimeout(renderContent, 380);
  } else {
    renderContent();
  }
}

function renderHero() {
  const total = state.allProducts.length;
  $("#hero-total-text").textContent = `${nf.format(total)} товарів у каталозі`;

  const candidates = state.allProducts.filter(
    (p) => p.price != null && p.images?.length && isInStock(p)
  );
  const pool = candidates.length >= 5
    ? candidates
    : state.allProducts.filter((p) => p.images?.length);

  const box = $("#hero-showcase");
  if (!pool.length) {
    box.hidden = true;
    return;
  }

  heroSlides = pickRandomSlides(pool, 5);
  heroSlides.forEach((p) => {
    if (p.images?.[0]) {
      const preload = new Image();
      preload.referrerPolicy = "no-referrer";
      preload.src = p.images[0];
    }
  });
  heroIdx = 0;
  renderHeroSlide(false);

  const startAuto = () => {
    clearInterval(heroTimer);
    if (heroSlides.length <= 1) return;
    heroTimer = setInterval(() => {
      heroIdx = (heroIdx + 1) % heroSlides.length;
      renderHeroSlide(true);
    }, 5000);
  };

  box.onclick = (e) => {
    const dot = e.target.closest(".showcase-dot[data-slide]");
    if (dot) {
      e.stopPropagation();
      heroIdx = Number(dot.dataset.slide);
      renderHeroSlide(true);
      startAuto();
      return;
    }
    const cur = heroSlides[heroIdx];
    if (cur) openProductModal(cur.id);
  };

  box.onmouseenter = () => clearInterval(heroTimer);
  box.onmouseleave = startAuto;
  startAuto();
}

const CAT_ORDER = [
  "cases",
  "glass",
  "camera_protection",
  "magsafe",
  "charging",
  "power",
  "cables",
  "audio",
  "holders",
  "car",
  "smartwatch",
  "lamps",
  "photo",
  "gaming",
  "memory",
  "periphery",
  "bags",
  "stylus",
  "trackers",
  "home",
  "cameras",
  "projectors",
  "transport",
  "furniture",
  "other",
];

function renderCategories() {
  const bar = $("#category-bar");
  const activeBrandIds = getActiveBrandProductIds();
  const pool = state.allProducts.filter((p) => {
    if (state.onlyAvailable && !isInStock(p)) return false;
    if (activeBrandIds && !activeBrandIds.has(p.id)) return false;
    return true;
  });

  const counts = { all: pool.length };
  for (const p of pool) {
    counts[p.category_slug] = (counts[p.category_slug] || 0) + 1;
  }

  const orderedSlugs = [
    ...CAT_ORDER.filter((slug) => counts[slug]),
    ...state.categories.map((c) => c.slug).filter((slug) => counts[slug] && !CAT_ORDER.includes(slug)),
  ];

  const pills = [{ slug: "all", title: CAT_LABELS_UK.all, count: counts.all }];
  for (const slug of orderedSlugs) {
    pills.push({ slug, title: catTitle(slug, slug), count: counts[slug] });
  }

  bar.innerHTML = pills
    .map(
      (c) => `
      <button class="cat-pill ${state.category === c.slug ? "active" : ""}" data-cat="${esc(c.slug)}" role="tab">
        <span>${esc(c.title)}</span>
        <span class="cnt">${c.count}</span>
      </button>`
    )
    .join("");
}

function renderGrid() {
  const grid = $("#product-grid");
  const empty = $("#empty-state");
  const moreWrap = $("#load-more-wrap");
  const sub = $("#catalog-subtitle");

  const total = state.filtered.length;
  const q = state.search.trim();
  sub.textContent = q
    ? `Результати за запитом «${q}» · знайдено ${nf.format(total)} товарів`
    : `Знайдено ${nf.format(total)} товарів`;

  if (!total) {
    grid.innerHTML = "";
    empty.hidden = false;
    moreWrap.hidden = true;
    return;
  }

  empty.hidden = true;
  const slice = state.filtered.slice(0, state.visibleCount);
  grid.innerHTML = slice.map(cardHTML).join("");

  if (state.visibleCount < total) {
    moreWrap.hidden = false;
    $("#load-more-meta").textContent = `Показано ${slice.length} з ${nf.format(total)}`;
  } else {
    moreWrap.hidden = true;
  }
}

function cardHTML(p) {
  const img = p.images?.[0];
  const avail = availMeta(p.availability);
  const inStock = isInStock(p);
  const hasPrice = p.price !== null && p.price !== undefined && Number(p.price) > 0;
  let actionBtn = `<button class="add-mini" data-add="${esc(p.id)}" title="Додати в кошик" aria-label="Додати в кошик">+</button>`;
  if (!inStock) {
    actionBtn = `<button class="add-mini" disabled title="Немає в наявності" aria-label="Немає в наявності">✕</button>`;
  } else if (!hasPrice) {
    actionBtn = `<button class="add-mini" data-ask="${esc(p.id)}" title="Уточнити ціну у менеджера" aria-label="Уточнити ціну">?</button>`;
  }
  return `
    <article class="product-card" data-id="${esc(p.id)}">
      <div class="card-media">
        ${
          img
            ? imgTag(img, `alt="${esc(p.name)}" loading="lazy" onerror="this.closest('.product-card')?.remove()"`)
            : `<span class="card-fallback">◻</span>`
        }
      </div>
      <div class="card-body">
        <div class="card-meta">
          <span class="card-brand">${esc(p.brand || catTitle(p.category_slug, p.category))}</span>
          <span class="card-avail"><i style="background:${avail.color}"></i>${avail.label}${p.variant_count >= 2 ? ` · ${p.variant_count} кол.` : ""}</span>
        </div>
        <h3 class="card-title">${esc(p.name)}</h3>
        <div class="card-footer">
          <span class="card-price ${!hasPrice ? "muted" : ""}">${formatPrice(p.price)}</span>
          ${actionBtn}
        </div>
      </div>
    </article>`;
}

/* ---------- Палітра кольорів (групування варіантів) ---------- */
const COLOR_HEX_MAP = [
  [/black|чорн|черн|midnight|graphite|графіт|графит|obsidian|space\s*gray/i, "#1c1c20"],
  [/white|біл|бел|starlight|cream|крем|ivory|молочн/i, "#f4f4f2"],
  [/dark\s*blue|navy|темно[\s-]*син/i, "#1e3a5f"],
  [/sierra\s*blue|light\s*blue|sky|блакит|голуб|ice/i, "#7aa7d2"],
  [/blue|син/i, "#2563eb"],
  [/deep\s*purple|темно[\s-]*фіолет|plum|слив/i, "#4c1d95"],
  [/purple|violet|lavender|lilac|фіолет|фиолет|лаванд|бузк/i, "#8b5cf6"],
  [/dark\s*green|pine|forest|alpine|khaki|хакі|хаки|оливк|olive/i, "#2f4f38"],
  [/mint|м'ят|мят|бірюз|бирюз|teal|turquoise/i, "#34d399"],
  [/green|зелен/i, "#16a34a"],
  [/red|червон|красн|burgundy|бордо|wine|вишн|coral/i, "#dc2626"],
  [/pink|rose|рожев|розов|peach|персик/i, "#f472b6"],
  [/orange|помаранч|оранж|terracotta|апельсин/i, "#ea580c"],
  [/yellow|жовт|желт|lemon|лимон/i, "#eab308"],
  [/brown|коричн|coffee|кав|chocolate|шоколад|tan|sand|пісоч|беж|beige/i, "#8b5a2b"],
  [/gold|золот|champagne|шампан/i, "#d4af37"],
  [/silver|сріб|серебр/i, "#cbd5e1"],
  [/titanium|титан|grey|gray|сір|сер/i, "#6b7280"],
  [/clear|transparent|прозор|прозрач/i, "linear-gradient(135deg, #ffffff 45%, #e2e8f0 55%)"],
  [/colorfull|rainbow|різнокольор|разноцвет/i, "conic-gradient(#ef4444, #eab308, #22c55e, #3b82f6, #a855f7, #ef4444)"],
];

function guessColorCss(label) {
  for (const [re, css] of COLOR_HEX_MAP) {
    if (re.test(label)) return css;
  }
  return "linear-gradient(135deg, #9ca3af, #4b5563)";
}

let colorFamilyIndex = null;

function parseColorSplit(name) {
  const m = String(name || "").match(/^(.+?)\s*[—–-]\s*([A-Za-zА-Яа-яІіЇїЄєҐґ0-9\s/]+)$/);
  if (!m) return null;
  const base = m[1].trim();
  const label = m[2].trim();
  if (!label || label.length > 28) return null;
  return { base: base.toLowerCase(), label };
}

function getColorSiblings(product) {
  if (!colorFamilyIndex) {
    colorFamilyIndex = new Map();
    for (const p of state.allProducts) {
      let key = p.family_key || null;
      let label = p.color_label || null;
      if (!key) {
        const sp = parseColorSplit(p.name);
        if (sp) {
          key = `${p.category_slug}|${sp.base}`;
          label = sp.label;
        }
      }
      if (!key || !label) continue;
      if (!colorFamilyIndex.has(key)) colorFamilyIndex.set(key, []);
      colorFamilyIndex.get(key).push({ product: p, label });
    }
  }
  let key = product.family_key || null;
  if (!key) {
    const sp = parseColorSplit(product.name);
    if (sp) key = `${product.category_slug}|${sp.base}`;
  }
  if (!key) return [];
  const group = colorFamilyIndex.get(key) || [];
  if (group.length < 2) return [];
  // Унікальні кольори (якщо є дублі — беремо перший в наявності)
  const seen = new Map();
  for (const entry of group) {
    const lk = entry.label.toLowerCase();
    if (!seen.has(lk) || (isInStock(entry.product) && !isInStock(seen.get(lk).product))) {
      seen.set(lk, entry);
    }
  }
  // Спочатку ті, що в наявності, потім відсутні
  return Array.from(seen.values()).sort((a, b) => {
    const sa = isInStock(a.product) ? 1 : 0;
    const sb = isInStock(b.product) ? 1 : 0;
    return sb - sa;
  });
}

/* ---------- Product Modal ---------- */
function openProductModal(id) {
  const p = state.allProducts.find((item) => item.id === id);
  if (!p) return;
  const images = p.images || [];
  const avail = availMeta(p.availability);
  const inStock = isInStock(p);
  const hasPrice = p.price !== null && p.price !== undefined && Number(p.price) > 0;
  const colorSiblings = getColorSiblings(p);
  const currentSplit = parseColorSplit(p.name);
  let selectedImgIdx = 0;

  const rawVars = Array.isArray(p.variants) && p.variants.length ? p.variants : null;
  const realVariants = rawVars
    ? [...rawVars].sort((a, b) => (b.in_stock ? 1 : 0) - (a.in_stock ? 1 : 0))
    : null;
  let selectedVarIdx = realVariants ? Math.max(0, realVariants.findIndex((v) => v.in_stock)) : -1;

  let colorPickerHtml = "";
  let inStockVariantsHtml = "";

  if (realVariants && realVariants.length >= 1) {
    const inStockVars = realVariants.filter((v) => v.in_stock);
    const activeVar = realVariants[selectedVarIdx] || realVariants[0];
    colorPickerHtml = `
      <div class="color-picker-wrap">
        <div class="color-picker-label">Варіант / колір: <strong id="detail-var-label">${esc(activeVar.name)}</strong> · в наявності ${inStockVars.length} з ${realVariants.length}</div>
        <div class="color-swatches">
          ${realVariants
            .map((v, idx) => {
              const ok = Boolean(v.in_stock);
              return `
            <button type="button" class="color-swatch ${idx === selectedVarIdx ? "active" : ""} ${!ok ? "out-of-stock" : ""}" data-real-var="${idx}" ${!ok ? 'disabled title="Немає в наявності"' : ""}>
              <span class="color-swatch-dot" style="background:${guessColorCss(v.name)}"></span>
              <span>${esc(v.name)}</span>
              ${!ok ? `<span class="swatch-oos">Немає</span>` : ""}
            </button>`;
            })
            .join("")}
        </div>
      </div>`;

    if (inStockVars.length >= 1) {
      inStockVariantsHtml = `
        <div class="variant-strip-wrap">
          <div class="variant-strip-head">
            <h4>Актуальні варіанти в наявності (${inStockVars.length})</h4>
            <span>Натисніть, щоб обрати</span>
          </div>
          <div class="variant-strip">
            ${realVariants
              .map((v, idx) => {
                if (!v.in_stock) return "";
                const vImg = v.image || images[0] || "";
                const vAvail = availMeta(v.availability);
                return `
              <button type="button" class="variant-mini-card ${idx === selectedVarIdx ? "active" : ""}" data-real-var="${idx}">
                <div class="variant-mini-thumb">
                  ${vImg ? imgTag(vImg, `alt="${esc(v.name)}" loading="lazy"`) : "◻"}
                </div>
                <div class="variant-mini-info">
                  <div class="variant-mini-color">
                    <span class="color-swatch-dot" style="background:${guessColorCss(v.name)}"></span>
                    <span>${esc(v.name)}</span>
                  </div>
                  <div class="variant-mini-meta">
                    <strong>${formatPrice(p.price)}</strong>
                    <span class="variant-mini-avail"><i style="background:${vAvail.color}"></i>${esc(v.availability || vAvail.label)}</span>
                  </div>
                </div>
              </button>`;
              })
              .join("")}
          </div>
        </div>`;
    }
  } else if (colorSiblings.length >= 2) {
    const activeLabel = p.color_label || (currentSplit ? currentSplit.label : "");
    const inStockList = colorSiblings.filter((c) => isInStock(c.product));
    colorPickerHtml = `
      <div class="color-picker-wrap">
        <div class="color-picker-label">Колір: <strong>${esc(activeLabel)}</strong> · в наявності ${inStockList.length} з ${colorSiblings.length}</div>
        <div class="color-swatches">
          ${colorSiblings
            .map((c) => {
              const ok = isInStock(c.product);
              return `
            <button type="button" class="color-swatch ${c.product.id === p.id ? "active" : ""} ${!ok ? "out-of-stock" : ""}" data-variant-id="${esc(c.product.id)}" ${!ok ? 'disabled title="Немає в наявності"' : ""}>
              <span class="color-swatch-dot" style="background:${guessColorCss(c.label)}"></span>
              <span>${esc(c.label)}</span>
              ${!ok ? `<span class="swatch-oos">Немає</span>` : ""}
            </button>`;
            })
            .join("")}
        </div>
      </div>`;

    if (inStockList.length >= 2) {
      inStockVariantsHtml = `
        <div class="variant-strip-wrap">
          <div class="variant-strip-head">
            <h4>Актуальні варіанти в наявності (${inStockList.length})</h4>
            <span>Натисніть, щоб перемкнути</span>
          </div>
          <div class="variant-strip">
            ${inStockList
              .map((c) => {
                const vImg = c.product.images?.[0] || "";
                const vAvail = availMeta(c.product.availability);
                return `
              <button type="button" class="variant-mini-card ${c.product.id === p.id ? "active" : ""}" data-variant-id="${esc(c.product.id)}">
                <div class="variant-mini-thumb">
                  ${vImg ? imgTag(vImg, `alt="${esc(c.label)}" loading="lazy"`) : "◻"}
                </div>
                <div class="variant-mini-info">
                  <div class="variant-mini-color">
                    <span class="color-swatch-dot" style="background:${guessColorCss(c.label)}"></span>
                    <span>${esc(c.label)}</span>
                  </div>
                  <div class="variant-mini-meta">
                    <strong>${formatPrice(c.product.price)}</strong>
                    <span class="variant-mini-avail"><i style="background:${vAvail.color}"></i>${vAvail.label}</span>
                  </div>
                </div>
              </button>`;
              })
              .join("")}
          </div>
        </div>`;
    }
  }

  let modalBtnHtml = `<button class="btn btn-primary btn-full" id="modal-add-btn">Додати в кошик</button>`;
  if (!inStock) {
    modalBtnHtml = `<button class="btn btn-primary btn-full" disabled>Немає в наявності</button>`;
  } else if (!hasPrice) {
    modalBtnHtml = `<button class="btn btn-primary btn-full" id="modal-ask-btn">Уточнити ціну у менеджера</button>`;
  }

  $("#product-modal").innerHTML = `
    <div class="modal-head">
      <h2>Картка товару</h2>
      <button class="icon-btn" data-close-product aria-label="Закрити">✕</button>
    </div>
    <div class="modal-body">
      <div class="detail-layout">
        <div>
          <div class="detail-stage">
            ${
              images[0]
                ? imgTag(images[0], `id="detail-main-img" alt="${esc(p.name)}"`)
                : `<span class="card-fallback">◻</span>`
            }
          </div>
          ${
            images.length > 1
              ? `<div class="detail-thumbs">${images
                  .map(
                    (src, idx) => `
                  <button class="detail-thumb ${idx === 0 ? "active" : ""}" data-src="${esc(src)}" data-idx="${idx}">
                    ${imgTag(src, `alt="" onerror="this.closest('.detail-thumb')?.remove()"`)}
                  </button>`
                  )
                  .join("")}</div>`
              : ""
          }
        </div>
        <div>
          <div class="card-meta" style="margin-bottom:6px">
            <span class="card-brand">${esc(p.brand || "MONOLITH")}</span>
            <span class="card-avail"><i style="background:${avail.color}"></i>${avail.label}</span>
          </div>
          <h3 class="detail-title">${esc(p.name)}</h3>
          <div class="detail-price">${formatPrice(p.price)}</div>
          ${colorPickerHtml}
          <dl class="detail-specs">
            <dt>Артикул</dt><dd>${esc(p.sku)}</dd>
            <dt>Категорія</dt><dd>${esc(catTitle(p.category_slug, p.category))}</dd>
            <dt>Доставка</dt><dd>Нова Пошта (1–2 дні по Україні)</dd>
          </dl>
          ${p.description ? `<div class="detail-desc">${esc(p.description)}</div>` : ""}
          ${modalBtnHtml}
        </div>
      </div>
      ${inStockVariantsHtml}
    </div>
  `;

  $("#product-backdrop").hidden = false;
  syncBodyScrollLock();

  $$("#product-modal [data-variant-id]").forEach((btn) => {
    btn.onclick = () => {
      if (btn.disabled) return;
      if (btn.dataset.variantId && btn.dataset.variantId !== p.id) {
        openProductModal(btn.dataset.variantId);
      }
    };
  });

  $$("#product-modal [data-real-var]").forEach((btn) => {
    btn.onclick = () => {
      if (btn.disabled || !realVariants) return;
      selectedVarIdx = Number(btn.dataset.realVar);
      const v = realVariants[selectedVarIdx];
      if (!v) return;
      $$("#product-modal [data-real-var]").forEach((b) => {
        b.classList.toggle("active", Number(b.dataset.realVar) === selectedVarIdx);
      });
      const lbl = $("#detail-var-label");
      if (lbl) lbl.textContent = v.name;
      const main = $("#detail-main-img");
      if (main && v.image) main.src = v.image;
    };
  });

  const mainStage = $("#product-modal .detail-stage");
  if (mainStage) {
    mainStage.onclick = () => {
      const mainImg = $("#detail-main-img");
      if (!mainImg || !mainImg.src) return;
      const lb = document.createElement("div");
      lb.className = "img-lightbox";
      lb.innerHTML = `<div class="img-lightbox-box"><img src="${esc(mainImg.src)}" alt="${esc(p.name)}" referrerpolicy="no-referrer"></div>`;
      const closeLb = () => lb.remove();
      lb.onclick = closeLb;
      document.body.appendChild(lb);
    };
  }

  $$("#product-modal .detail-thumb").forEach((btn) => {
    btn.onclick = () => {
      $$("#product-modal .detail-thumb").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      selectedImgIdx = Number(btn.dataset.idx || 0);
      const main = $("#detail-main-img");
      if (main) main.src = btn.dataset.src;
    };
  });

  const addBtn = $("#modal-add-btn");
  if (addBtn) {
    addBtn.onclick = () => {
      if (realVariants && selectedVarIdx >= 0 && realVariants[selectedVarIdx]) {
        const v = realVariants[selectedVarIdx];
        addToCart(p.id, 1, v.image || images[0] || "", v.name);
      } else {
        const chosenImg = images[selectedImgIdx] || images[0] || "";
        addToCart(p.id, 1, chosenImg, "");
      }
      $("#product-backdrop").hidden = true;
      syncBodyScrollLock();
    };
  }
  const askBtn = $("#modal-ask-btn");
  if (askBtn) {
    askBtn.onclick = () => askManagerAboutProduct(p);
  }
}

/* ---------- Cart Drawer ---------- */
function openCartDrawer() {
  renderCartDrawer();
  $("#cart-backdrop").hidden = false;
  syncBodyScrollLock();
}

function closeCartDrawer() {
  $("#cart-backdrop").hidden = true;
  syncBodyScrollLock();
}

function renderCartDrawer() {
  const total = cartTotal();
  const count = cartCount();
  $("#drawer-count").textContent = String(count);
  $("#cart-total").textContent = formatPrice(total);

  const box = $("#cart-items");
  const foot = $("#cart-foot");
  if (!state.cart.length) {
    box.innerHTML = `<div style="text-align:center;padding:48px 16px;color:var(--ink-muted)">
      <div style="font-size:32px;margin-bottom:8px">○</div>
      <p style="margin:0">Кошик порожній</p>
    </div>`;
    foot.style.display = "none";
    return;
  }

  foot.style.display = "block";
  box.innerHTML = state.cart
    .map(
      (item) => `
      <div class="cart-item">
        <div class="cart-thumb">
          ${item.image ? imgTag(item.image, 'alt=""') : "◻"}
        </div>
        <div>
          <div class="cart-item-title">${esc(item.name)}</div>
          <div class="cart-item-row">
            <strong>${formatPrice(item.price * item.qty)}</strong>
            <div class="qty-control">
              <button data-qty="-1" data-id="${esc(item.cartKey || item.id)}">−</button>
              <span>${item.qty}</span>
              <button data-qty="1" data-id="${esc(item.cartKey || item.id)}">+</button>
            </div>
          </div>
        </div>
      </div>`
    )
    .join("");
}

const TG_BOT_TOKEN = "9095722902:AAHVU63U4xSF4p_znTkrjvIV5fFdRTFtYhE";
const TG_CHAT_ID = "7805722836";

const DELIVERY_LABELS = {
  np_branch: "Нова Пошта — відділення",
  np_postomat: "Нова Пошта — поштомат",
  np_courier: "Нова Пошта — кур'єр",
};

const PAYMENT_LABELS = {
  full_prepay: "Повна передоплата на картку",
  cod_prepay: "Післяплата (за мінімальною передоплатою)",
  // Готові до повернення після відкриття ФОП:
  cod: "Післяплата при отриманні",
  mono: "Карткою онлайн (Monobank / Приват24)",
  iban: "За реквізитами ФОП (IBAN)",
};

const CONTACT_CHANNEL_LABELS = {
  telegram: "Telegram",
  viber: "Viber",
  whatsapp: "WhatsApp",
  phone_call: "Телефонний дзвінок",
};

const SUPPLIER_LABELS = {
  itsellopt: "Itsellopt (itsellopt.ua)",
  mma: "MMA (mma.ua)",
  uax: "UAX (uax.in.ua)",
  kmt5: "КМТ5 (kmt5.com.ua)",
};

const IS_LOCAL = location.hostname === "127.0.0.1" || location.hostname === "localhost";

async function npDirect(model, method, props) {
  const res = await fetch("https://api.novaposhta.ua/v2.0/json/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apiKey: "", modelName: model, calledMethod: method, methodProperties: props }),
  });
  const data = await res.json();
  return data.success ? (data.data || []) : [];
}

async function npFetchCities(q) {
  if (IS_LOCAL) {
    try {
      const res = await fetch(`/api/np/cities?q=${encodeURIComponent(q)}`);
      if (res.ok) return (await res.json()).items || [];
    } catch {}
  }
  const rows = await npDirect("Address", "getCities", { FindByString: q, Limit: "15" });
  return rows.filter((r) => r.Ref).map((r) => ({ ref: r.Ref, name: r.Description, area: r.AreaDescription || "" }));
}

async function npFetchWarehouses(cityRef, type, q) {
  if (IS_LOCAL) {
    try {
      const url = `/api/np/warehouses?city_ref=${encodeURIComponent(cityRef)}&type=${encodeURIComponent(type)}&q=${encodeURIComponent(q)}`;
      const res = await fetch(url);
      if (res.ok) return (await res.json()).items || [];
    } catch {}
  }
  const props = { CityRef: cityRef, Limit: "50" };
  if (q) props.FindByString = q;
  if (type === "np_postomat") props.TypeOfWarehouseRef = "f9316480-5f2d-425d-bc2c-ac7cd29decf0";
  const rows = await npDirect("Address", "getWarehouses", props);
  return rows
    .filter((r) => !(type === "np_branch" && (r.Description || "").toLowerCase().includes("поштомат")))
    .slice(0, 40)
    .map((r) => ({ ref: r.Ref, name: r.Description }));
}

async function sendTelegramDirect(text) {
  const res = await fetch(`https://api.telegram.org/bot${TG_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: TG_CHAT_ID,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
  });
  if (!res.ok) throw new Error("Telegram API error");
}

function escTg(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function submitOrder(payload) {
  if (IS_LOCAL) {
    try {
      const res = await fetch("/api/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) return;
    } catch {}
  }
  const now = new Date().toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const totalQty = (payload.items || []).reduce((s, it) => s + (Number(it.qty) || 1), 0);
  const phoneDigits = String(payload.phone || "").replace(/\D/g, "");
  const channelLabel = CONTACT_CHANNEL_LABELS[payload.contact_channel] || payload.contact_channel || "Telegram / Телефон";
  const quickLinks = phoneDigits.length === 12
    ? `   ↪ <a href="https://t.me/+${phoneDigits}">Telegram</a> · <a href="https://wa.me/${phoneDigits}">WhatsApp</a>`
    : "";
  const lines = [
    `🛍 <b>НОВА ЗАЯВКА НА ЗАМОВЛЕННЯ #${escTg(payload.order_num)}</b>`,
    `🕒 <i>${now}</i>`,
    "━━━━━━━━━━━━━━━━━━━━",
    "👤 <b>Покупець</b>",
    `• Ім'я: <b>${escTg(payload.name)}</b>`,
    `• Телефон: <code>${escTg(payload.phone)}</code>`,
    `• Де зв'язатись: <b>${escTg(channelLabel)}</b>`,
  ];
  if (quickLinks) lines.push(quickLinks);
  lines.push(
    "",
    "🚚 <b>Доставка та оплата</b>",
    `• Служба: ${escTg(DELIVERY_LABELS[payload.delivery] || payload.delivery)}`,
    `• Місто: <b>${escTg(payload.city)}</b>`,
    `• Адреса / Відділення: ${escTg(payload.branch)}`,
    `• Оплата: <b>${escTg(PAYMENT_LABELS[payload.payment] || payload.payment)}</b>`,
    "━━━━━━━━━━━━━━━━━━━━",
    `📦 <b>Товари (${totalQty} шт.)</b>`
  );
  let totalCost = 0;
  (payload.items || []).forEach((it, idx) => {
    const qty = Number(it.qty) || 1;
    const price = Math.round(Number(it.price) || 0);
    const cost = Math.round(Number(it.cost_price) || 0);
    const sub = price * qty;
    totalCost += cost * qty;
    const supCode = it.supplier || (String(it.id || "").includes(":") ? String(it.id).split(":")[0] : "");
    const supLabel = SUPPLIER_LABELS[supCode] || supCode;
    lines.push(`${idx + 1}. <b>${escTg(it.name)}</b>`);
    let meta = `   ${qty} шт × ${nf.format(price)} ₴ = <b>${nf.format(sub)} ₴</b>`;
    if (cost > 0) meta += `  <i>(закуп: ${nf.format(cost * qty)} ₴)</i>`;
    lines.push(meta);
    const srcParts = [];
    if (supLabel) srcParts.push(`🏪 Постачальник: <b>${escTg(supLabel)}</b>`);
    if (it.sku) srcParts.push(`SKU: <code>${escTg(it.sku)}</code>`);
    if (srcParts.length) lines.push(`   ${srcParts.join("  |  ")}`);
  });
  const totalRetail = Math.round(Number(payload.total) || 0);
  lines.push("━━━━━━━━━━━━━━━━━━━━");
  lines.push(`💰 <b>Клієнт платить: ${nf.format(totalRetail)} ₴</b>`);
  if (totalCost > 0) {
    const profit = totalRetail - totalCost;
    lines.push(`📦 <b>Закупка (постачальник):</b> ${nf.format(totalCost)} ₴`);
    lines.push(`📈 <b>Чистий прибуток: +${nf.format(profit)} ₴</b>`);
  }
  await sendTelegramDirect(lines.join("\n"));
}

async function submitContact(payload) {
  if (IS_LOCAL) {
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) return;
    } catch {}
  }
  const now = new Date().toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const lines = [
    "✉️ <b>ЗВЕРНЕННЯ З САЙТУ MONOLITH</b>",
    `🕒 <i>${now}</i>`,
    "━━━━━━━━━━━━━━━━━━━━",
    `👤 <b>Ім'я:</b> ${escTg(payload.name)}`,
    `📞 <b>Телефон:</b> <code>${escTg(payload.phone)}</code>`,
  ];
  if (payload.email) lines.push(`📧 <b>Email:</b> ${escTg(payload.email)}`);
  if (payload.message) {
    lines.push("━━━━━━━━━━━━━━━━━━━━");
    lines.push(`💬 <b>Повідомлення:</b>\n${escTg(payload.message)}`);
  }
  await sendTelegramDirect(lines.join("\n"));
}

/* ---------- Українська маска телефону (+380 (XX) XXX-XX-XX) ---------- */
function formatUaPhone(raw) {
  let digits = String(raw || "").replace(/\D/g, "");
  if (digits.startsWith("380")) digits = digits.slice(3);
  else if (digits.startsWith("80")) digits = digits.slice(2);
  // Якщо у вже підставлене "+380 (" вставили повний номер "+38068..."
  if (digits.length >= 12 && digits.startsWith("380")) digits = digits.slice(3);
  // Прибираємо ведучий нуль оператора (коли після "+380 (" вводять "068...")
  digits = digits.replace(/^0+/, "").slice(0, 9);
  if (!digits.length) return "";
  let out = "+380";
  if (digits.length > 0) out += " (" + digits.slice(0, 2);
  if (digits.length >= 2) out += ")";
  if (digits.length > 2) out += " " + digits.slice(2, 5);
  if (digits.length > 5) out += "-" + digits.slice(5, 7);
  if (digits.length > 7) out += "-" + digits.slice(7, 9);
  return out;
}

function isValidUaPhone(val) {
  const digits = String(val || "").replace(/\D/g, "");
  return digits.length === 12 && digits.startsWith("380") && digits[3] !== "0";
}

function bindPhoneMask(input) {
  if (!input) return;
  input.addEventListener("input", () => {
    input.value = formatUaPhone(input.value);
  });
  input.addEventListener("focus", () => {
    if (!input.value) input.value = "+380 (";
  });
  input.addEventListener("blur", () => {
    if (input.value === "+380 (" || input.value === "+380") input.value = "";
  });
}

/* ---------- Ukraine Checkout Modal ---------- */
function openCheckoutModal() {
  if (!state.cart.length) {
    toast("Кошик порожній");
    return;
  }
  closeCartDrawer();
  const total = cartTotal();
  $("#checkout-modal").innerHTML = `
    <div class="modal-head">
      <h2>Оформлення замовлення · Україна</h2>
      <button class="icon-btn" data-close-checkout aria-label="Закрити">✕</button>
    </div>
    <div class="modal-body">
      <form id="checkout-form" class="form-grid" autocomplete="off">
        <div class="order-summary">
          <span>Товарів: <strong>${cartCount()}</strong></span>
          <strong>${formatPrice(total)}</strong>
        </div>
        <label class="field-label">
          Ім'я та прізвище отримувача *
          <input class="field-input" name="name" required minlength="5" maxlength="60" placeholder="Олександр Коваленко">
        </label>
        <label class="field-label">
          Телефон (Україна) *
          <input class="field-input ua-phone" name="phone" type="tel" required maxlength="28" placeholder="+380 (67) 123-45-67">
        </label>
        <label class="field-label">
          Де з вами зручніше зв'язатись?
          <select class="field-input" name="contact_channel">
            <option value="telegram">Telegram</option>
            <option value="viber">Viber</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="phone_call">Телефонний дзвінок</option>
          </select>
        </label>
        <label class="field-label">
          Спосіб доставки
          <select class="field-input" name="delivery" id="np-delivery">
            <option value="np_branch">Нова Пошта — у відділення</option>
            <option value="np_postomat">Нова Пошта — у поштомат</option>
            <option value="np_courier">Нова Пошта — кур'єром</option>
          </select>
        </label>
        <div class="field-label">
          Місто *
          <div class="np-wrap">
            <input class="field-input" id="np-city-input" name="city" required minlength="2" maxlength="60" placeholder="Введіть місто">
            <div class="np-dropdown" id="np-city-list" hidden></div>
          </div>
        </div>
        <div class="field-label">
          <span id="np-branch-label">Оберіть відділення «Нова Пошта» *</span>
          <div class="np-wrap">
            <input class="field-input" id="np-branch-input" name="branch" required minlength="2" maxlength="140" placeholder="Спочатку оберіть місто…">
            <div class="np-dropdown" id="np-branch-list" hidden></div>
          </div>
        </div>
        <label class="field-label">
          Спосіб оплати
          <select class="field-input" name="payment">
            <option value="full_prepay">Повна передоплата на картку (без комісії пошти)</option>
            <option value="cod_prepay">Післяплата при отриманні (за мінімальною передоплатою)</option>
          </select>
        </label>
        <div class="checkout-note">
          Після оформлення заявки менеджер зв'яжеться з вами у вибраному месенджері або за телефоном для підтвердження замовлення та реквізитів оплати.
        </div>
        <button type="submit" class="btn btn-primary btn-full">Залишити замовлення</button>
      </form>
    </div>
  `;
  $("#checkout-backdrop").hidden = false;
  syncBodyScrollLock();

  const form = $("#checkout-form");
  bindPhoneMask(form.querySelector(".ua-phone"));
  bindFullNameMask(form.elements.name);
  if (state.profile) {
    if (state.profile.full_name) form.elements.name.value = state.profile.full_name;
    if (state.profile.phone) form.elements.phone.value = formatUaPhone(state.profile.phone);
    if (state.profile.city) form.elements.city.value = state.profile.city;
    if (state.profile.branch) form.elements.branch.value = state.profile.branch;
  }

  let selectedCityRef = "";
  const deliverySel = $("#np-delivery");
  const cityInput = $("#np-city-input");
  const cityList = $("#np-city-list");
  const branchInput = $("#np-branch-input");
  const branchList = $("#np-branch-list");
  const branchLabel = $("#np-branch-label");

  const isNpPickup = () => deliverySel.value === "np_branch" || deliverySel.value === "np_postomat";

  const updateDeliveryUI = () => {
    if (deliverySel.value === "np_branch") {
      branchLabel.textContent = "Оберіть відділення «Нова Пошта» *";
      branchInput.placeholder = selectedCityRef ? "Введіть номер або вулицю відділення…" : "Спочатку оберіть місто…";
    } else if (deliverySel.value === "np_postomat") {
      branchLabel.textContent = "Оберіть поштомат «Нова Пошта» *";
      branchInput.placeholder = selectedCityRef ? "Введіть номер або адресу поштомату…" : "Спочатку оберіть місто…";
    } else {
      branchLabel.textContent = "Адреса доставки кур'єром *";
      branchInput.placeholder = "Вулиця, будинок, квартира";
      branchList.hidden = true;
    }
    branchInput.value = "";
  };
  deliverySel.addEventListener("change", updateDeliveryUI);

  let cityTimer = null;
  cityInput.addEventListener("input", () => {
    selectedCityRef = "";
    const q = cityInput.value.trim();
    clearTimeout(cityTimer);
    if (q.length < 2) {
      cityList.hidden = true;
      return;
    }
    cityTimer = setTimeout(async () => {
      try {
        const items = await npFetchCities(q);
        if (!items.length) {
          cityList.innerHTML = `<div class="np-empty">Місто не знайдено</div>`;
        } else {
          cityList.innerHTML = items
            .map(
              (c) => `<button type="button" class="np-item" data-ref="${esc(c.ref)}" data-name="${esc(c.name)}">
                ${esc(c.name)}${c.area ? `<small>${esc(c.area)} обл.</small>` : ""}
              </button>`
            )
            .join("");
        }
        cityList.hidden = false;
      } catch {
        cityList.hidden = true;
      }
    }, 220);
  });

  cityList.addEventListener("click", (e) => {
    const btn = e.target.closest(".np-item");
    if (!btn) return;
    selectedCityRef = btn.dataset.ref;
    cityInput.value = btn.dataset.name;
    cityList.hidden = true;
    branchInput.value = "";
    updateDeliveryUI();
    if (isNpPickup()) loadWarehouses("");
  });

  let whTimer = null;
  async function loadWarehouses(q) {
    if (!selectedCityRef || !isNpPickup()) {
      branchList.hidden = true;
      return;
    }
    branchList.innerHTML = `<div class="np-empty">Завантаження відділень…</div>`;
    branchList.hidden = false;
    try {
      const items = await npFetchWarehouses(selectedCityRef, deliverySel.value, q);
      if (!items.length) {
        branchList.innerHTML = `<div class="np-empty">Відділень не знайдено</div>`;
      } else {
        branchList.innerHTML = items
          .map((w) => `<button type="button" class="np-item" data-name="${esc(w.name)}">${esc(w.name)}</button>`)
          .join("");
      }
    } catch {
      branchList.hidden = true;
    }
  }

  branchInput.addEventListener("focus", () => {
    if (selectedCityRef && isNpPickup()) loadWarehouses(branchInput.value.trim());
  });
  branchInput.addEventListener("input", () => {
    if (!selectedCityRef || !isNpPickup()) return;
    clearTimeout(whTimer);
    whTimer = setTimeout(() => loadWarehouses(branchInput.value.trim()), 220);
  });
  branchList.addEventListener("click", (e) => {
    const btn = e.target.closest(".np-item");
    if (!btn) return;
    branchInput.value = btn.dataset.name;
    branchList.hidden = true;
  });

  form.addEventListener("click", (e) => {
    if (!e.target.closest(".np-wrap")) {
      cityList.hidden = true;
      branchList.hidden = true;
    }
  });

  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!state.cart.length) {
      toast("Кошик порожній");
      return;
    }
    const fd = new FormData(form);
    const fullName = String(fd.get("name") || "").trim();
    const phone = String(fd.get("phone") || "");
    const city = String(fd.get("city") || "").trim();
    const branch = String(fd.get("branch") || "").trim();
    const contactChannel = String(fd.get("contact_channel") || "telegram");

    if (!isValidFullName(fullName)) {
      toast("Введіть ім'я та прізвище отримувача (два слова)");
      form.elements.name?.focus();
      return;
    }
    if (!isValidUaPhone(phone)) {
      toast("Введіть коректний український номер (+380 XX XXX-XX-XX)");
      form.querySelector(".ua-phone")?.focus();
      return;
    }
    if (city.length < 2 || branch.length < 2) {
      toast("Вкажіть місто та відділення / адресу доставки");
      return;
    }

    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Надсилаємо заявку…";
    }

    const orderNum = Math.floor(100000 + Math.random() * 900000);
    const payload = {
      order_num: orderNum,
      name: fullName,
      phone,
      contact_channel: contactChannel,
      city,
      delivery: fd.get("delivery"),
      branch,
      payment: fd.get("payment"),
      items: state.cart,
      total: cartTotal(),
    };

    try {
      await submitOrder(payload);
    } catch (err) {
      console.error(err);
      toast("Не вдалося надіслати заявку, перевірте інтернет і спробуйте ще раз");
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Залишити замовлення";
      }
      return;
    }

    // Зберігаємо замовлення у Supabase (якщо підключено)
    if (sb) {
      try {
        await sb.from("orders").insert({
          user_id: state.user?.id || null,
          order_num: String(orderNum),
          customer_name: payload.name,
          phone: payload.phone,
          city: payload.city,
          delivery: payload.delivery,
          branch: payload.branch,
          payment: payload.payment,
          items: payload.items,
          total: payload.total,
          status: "Очікує підтвердження",
        });
        if (state.user) {
          await sb.from("profiles").upsert({
            id: state.user.id,
            full_name: payload.name,
            phone: payload.phone,
            updated_at: new Date().toISOString(),
          });
          await loadProfile();
        }
      } catch (e) {
        console.warn("Supabase order save skipped:", e);
      }
    }

    const channelName = CONTACT_CHANNEL_LABELS[contactChannel] || "месенджері";
    state.cart = [];
    saveCart();
    $("#checkout-modal").innerHTML = `
      <div class="modal-head">
        <h2>Заявку прийнято</h2>
        <button class="icon-btn" data-close-checkout aria-label="Закрити">✕</button>
      </div>
      <div class="modal-body" style="text-align:center;padding:36px 24px">
        <div style="font-size:38px;margin-bottom:10px">✓</div>
        <h3 style="margin:0 0 10px;font-size:20px">Дякуємо! Замовлення #${orderNum}</h3>
        <p style="color:var(--ink-secondary);font-size:14px;line-height:1.55;margin:0 0 22px">
          Вашу заявку отримано. Наш менеджер зв'яжеться з вами (${esc(channelName)}: <strong>${esc(phone)}</strong>) найближчим часом для підтвердження замовлення, оплати та відправки.
        </p>
        <button class="btn btn-primary" data-close-checkout>Повернутися до каталогу</button>
      </div>
    `;
  };
}

/* ---------- Акаунт та авторизація (Supabase) ---------- */
function isEmailConfirmed(user) {
  return Boolean(user && (user.email_confirmed_at || user.confirmed_at));
}

function translateAuthError(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  if (msg.includes("invalid login credentials")) return "Невірний Email або пароль";
  if (msg.includes("email not confirmed")) return "Пошту ще не підтверджено. Перевірте лист на пошті";
  if (msg.includes("user already registered") || msg.includes("already been registered")) {
    return "Цей Email вже зареєстрований — увійдіть в акаунт";
  }
  if (msg.includes("rate limit") || msg.includes("for security purposes")) {
    return "Перевищено ліміт відправки листів. Зачекайте трохи та спробуйте ще раз";
  }
  if (msg.includes("token has expired") || msg.includes("otp_expired") || msg.includes("invalid otp")) {
    return "Код або посилання недійсні чи застарілі";
  }
  if (msg.includes("different from the old password")) {
    return "Новий пароль має відрізнятися від старого";
  }
  return err?.message || "Помилка авторизації";
}

function getSiteRedirectUrl() {
  return window.location.origin + window.location.pathname;
}

function updateAccountUI() {
  const dot = $("#account-dot");
  const btn = $("#account-btn");
  if (!dot || !btn) return;
  const active = isEmailConfirmed(state.user);
  dot.hidden = !active;
  btn.title = active ? `Кабінет (${state.user.email})` : "Увійти / Реєстрація";
}

async function ensureConfirmedProfile(user) {
  if (!sb || !isEmailConfirmed(user)) return;
  const metaName = user.user_metadata?.full_name || "";
  const metaPhone = user.user_metadata?.phone || "";
  try {
    const { data } = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
    if (!data) {
      await sb.from("profiles").upsert({
        id: user.id,
        full_name: metaName,
        phone: metaPhone,
        updated_at: new Date().toISOString(),
      });
    }
  } catch {}
}

async function loadProfile() {
  if (!sb || !isEmailConfirmed(state.user)) {
    state.profile = null;
    return;
  }
  const fallback = {
    full_name: state.user.user_metadata?.full_name || "",
    phone: state.user.user_metadata?.phone || "",
    city: "",
    branch: "",
  };
  try {
    const { data, error } = await sb.from("profiles").select("*").eq("id", state.user.id).maybeSingle();
    if (error || !data) {
      state.profile = fallback;
      return;
    }
    state.profile = {
      ...fallback,
      ...data,
      full_name: data.full_name || fallback.full_name,
      phone: data.phone || fallback.phone,
    };
  } catch {
    state.profile = fallback;
  }
}

async function initAuth() {
  if (!sb) return;
  const hash = window.location.hash || "";
  const isRecoveryHash = hash.includes("type=recovery");
  const isSignupHash = hash.includes("type=signup") || hash.includes("access_token=");

  const { data } = await sb.auth.getSession();
  const sessUser = data?.session?.user || null;

  // Ніколи не пускаємо непідтверджений акаунт у сесію
  if (sessUser && !isEmailConfirmed(sessUser) && !isRecoveryHash) {
    await sb.auth.signOut();
    state.user = null;
    state.profile = null;
    updateAccountUI();
  } else {
    state.user = sessUser;
    updateAccountUI();
    if (isEmailConfirmed(state.user)) {
      await ensureConfirmedProfile(state.user);
      await loadProfile();
      if (isSignupHash && !isRecoveryHash) {
        history.replaceState(null, "", window.location.pathname + window.location.search);
        toast("Пошту успішно підтверджено!");
      }
    }
  }

  if (isRecoveryHash) {
    $("#account-backdrop").hidden = false;
    syncBodyScrollLock();
    renderNewPasswordModal();
  }

  sb.auth.onAuthStateChange(async (event, session) => {
    const u = session?.user || null;
    if (event === "PASSWORD_RECOVERY") {
      state.user = u;
      $("#account-backdrop").hidden = false;
      syncBodyScrollLock();
      renderNewPasswordModal();
      return;
    }
    if (u && !isEmailConfirmed(u)) {
      // Блокуємо вхід без підтвердження пошти
      state.user = null;
      state.profile = null;
      updateAccountUI();
      return;
    }
    state.user = u;
    updateAccountUI();
    if (state.user) {
      await ensureConfirmedProfile(state.user);
      await loadProfile();
    } else {
      state.profile = null;
    }
  });
}

function openAccountModal(defaultTab = "login") {
  const backdrop = $("#account-backdrop");
  const modal = $("#account-modal");
  backdrop.hidden = false;
  syncBodyScrollLock();

  if (!sb) {
    modal.innerHTML = `
      <div class="modal-head"><h2>Акаунт</h2><button class="icon-btn" data-close-account>✕</button></div>
      <div class="modal-body"><p>Сервіс авторизації тимчасово недоступний.</p></div>`;
    return;
  }

  if (!isEmailConfirmed(state.user)) {
    renderAuthModal(defaultTab);
  } else {
    renderCabinetModal(defaultTab === "orders" ? "orders" : "profile");
  }
}

function formatFullName(raw) {
  const cleaned = String(raw || "").replace(/[^A-Za-zА-Яа-яІіЇїЄєҐґ'\-\s]/g, "");
  const hasTrailingSpace = /\s$/.test(cleaned);
  const parts = cleaned.trim().split(/\s+/).filter(Boolean).slice(0, 2);
  const capped = parts.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
  if (parts.length === 1 && hasTrailingSpace) return capped[0] + " ";
  return capped.join(" ");
}

function bindFullNameMask(input) {
  if (!input) return;
  input.addEventListener("input", () => {
    const pos = input.selectionStart;
    const formatted = formatFullName(input.value);
    if (input.value !== formatted) {
      input.value = formatted;
      if (pos != null) input.setSelectionRange(Math.min(pos, formatted.length), Math.min(pos, formatted.length));
    }
  });
}

function isValidEmail(val) {
  return /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(String(val || "").trim());
}

function isValidFullName(val) {
  const parts = String(val || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length !== 2) return false;
  const wordRe = /^[A-Za-zА-Яа-яІіЇїЄєҐґ'-]{2,30}$/;
  return parts.every((w) => wordRe.test(w));
}

function validatePassword(pwd) {
  const s = String(pwd || "");
  if (s.length < 8) return "Пароль має містити мінімум 8 символів";
  if (!/[A-Za-zА-Яа-яІіЇїЄєҐґ]/.test(s) || !/\d/.test(s)) {
    return "Пароль має містити і букви, і цифри";
  }
  const low = s.toLowerCase();
  const weak = ["12345678", "123456789", "qwerty12", "qwerty123", "password1", "11111111", "00000000", "abc12345"];
  if (weak.includes(low) || /^(.)\1+$/.test(s)) {
    return "Занадто простий пароль, придумайте надійніший";
  }
  return null;
}

function getSignupCooldownLeft() {
  const until = Number(localStorage.getItem("monolith_signup_cd") || 0);
  return Math.max(0, Math.ceil((until - Date.now()) / 1000));
}

function setSignupCooldown(seconds = 60) {
  localStorage.setItem("monolith_signup_cd", String(Date.now() + seconds * 1000));
}

function renderAuthModal(mode = "login", prefillEmail = "") {
  const modal = $("#account-modal");
  const isReg = mode === "register";
  modal.innerHTML = `
    <div class="modal-head">
      <h2>${isReg ? "Реєстрація" : "Вхід в акаунт"}</h2>
      <button class="icon-btn" data-close-account aria-label="Закрити">✕</button>
    </div>
    <div class="modal-body">
      <div class="auth-tabs">
        <button type="button" class="auth-tab ${!isReg ? "active" : ""}" data-auth-tab="login">Вхід</button>
        <button type="button" class="auth-tab ${isReg ? "active" : ""}" data-auth-tab="register">Реєстрація</button>
      </div>
      <form id="auth-form" class="form-grid">
        ${
          isReg
            ? `<label class="field-label">Ім'я та прізвище *
                 <input class="field-input" name="name" required minlength="5" maxlength="60" placeholder="Олександр Коваленко">
               </label>`
            : ""
        }
        <label class="field-label">
          Email *
          <input class="field-input" name="email" type="email" required maxlength="80" value="${esc(prefillEmail)}" placeholder="you@example.com">
        </label>
        <label class="field-label">
          Пароль *
          <input class="field-input" name="password" type="password" required minlength="${isReg ? 8 : 6}" maxlength="64" placeholder="${isReg ? "Мін. 8 символів (букви + цифри)" : "Введіть пароль"}">
          ${isReg ? `<small style="font-weight:400;color:var(--ink-muted)">Мін. 8 символів, букви та цифри (спецсимволи не потрібні)</small>` : ""}
        </label>
        ${!isReg ? `<button type="button" id="forgot-pwd-btn" style="justify-self:end;border:0;background:transparent;padding:0;font-size:12.5px;font-weight:600;color:var(--ink-secondary);text-decoration:underline">Забули пароль?</button>` : ""}
        <button type="submit" class="btn btn-primary btn-full">${isReg ? "Продовжити" : "Увійти"}</button>
      </form>
    </div>
  `;

  $$("#account-modal [data-auth-tab]").forEach((b) => {
    b.onclick = () => {
      const curEmail = $("#auth-form")?.elements?.email?.value || "";
      renderAuthModal(b.dataset.authTab, curEmail);
    };
  });

  if (isReg) bindFullNameMask($("#auth-form")?.elements.name);
  const forgotBtn = $("#forgot-pwd-btn");
  if (forgotBtn) forgotBtn.onclick = () => renderResetModal($("#auth-form")?.elements?.email?.value || "");

  $("#auth-form").onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    const fd = new FormData(form);
    const email = String(fd.get("email") || "").trim().toLowerCase();
    const password = String(fd.get("password") || "");
    const fullName = String(fd.get("name") || "").trim();

    if (!isValidEmail(email)) {
      toast("Введіть коректний Email (напр. name@gmail.com)");
      form.elements.email?.focus();
      return;
    }

    if (isReg) {
      const cd = getSignupCooldownLeft();
      if (cd > 0) {
        toast(`Зачекайте ${cd} сек перед повторною спробою`);
        return;
      }
      if (!isValidFullName(fullName)) {
        toast("Введіть ім'я та прізвище (два слова, напр. Олександр Коваленко)");
        form.elements.name?.focus();
        return;
      }
      const pwdErr = validatePassword(password);
      if (pwdErr) {
        toast(pwdErr);
        form.elements.password?.focus();
        return;
      }
    }

    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;

    try {
      if (isReg) {
        setSignupCooldown(10);
        const { data, error } = await sb.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: getSiteRedirectUrl(),
            data: { full_name: fullName },
          },
        });
        if (error) throw error;

        // Якщо акаунт вже підтверджений у Supabase — identities буде порожнім масивом []
        if (data.user?.identities && data.user.identities.length === 0) {
          toast("Цей Email вже зареєстрований — увійдіть в акаунт");
          renderAuthModal("login", email);
          return;
        }

        // НІКОЛИ не записуємо у profiles і не логінимо до реального підтвердження пошти!
        if (data.session && !isEmailConfirmed(data.user)) {
          await sb.auth.signOut();
        }

        if (data.session && isEmailConfirmed(data.user)) {
          state.user = data.user;
          updateAccountUI();
          await ensureConfirmedProfile(data.user);
          await loadProfile();
          toast("Акаунт створено та підтверджено!");
          renderCabinetModal("profile");
        } else {
          toast("Лист підтвердження надіслано на пошту");
          renderVerifyEmailModal(email, fullName);
        }
      } else {
        const { data, error } = await sb.auth.signInWithPassword({ email, password });
        if (error) {
          if (String(error.message || "").toLowerCase().includes("email not confirmed")) {
            toast("Підтвердіть Email, щоб активувати акаунт");
            renderVerifyEmailModal(email);
            return;
          }
          throw error;
        }
        if (!isEmailConfirmed(data.user)) {
          await sb.auth.signOut();
          toast("Спочатку підтвердіть вашу пошту");
          renderVerifyEmailModal(email);
          return;
        }
        state.user = data.user;
        updateAccountUI();
        await ensureConfirmedProfile(data.user);
        await loadProfile();
        toast("Вітаємо!");
        renderCabinetModal("profile");
      }
    } catch (err) {
      toast(translateAuthError(err));
      btn.disabled = false;
    }
  };
}

function renderVerifyEmailModal(email, fullName = "") {
  const modal = $("#account-modal");
  modal.innerHTML = `
    <div class="modal-head">
      <h2>Підтвердження пошти</h2>
      <button class="icon-btn" data-close-account aria-label="Закрити">✕</button>
    </div>
    <div class="modal-body">
      <div class="checkout-note" style="margin-bottom:16px">
        Ми надіслали лист на <strong>${esc(email)}</strong>.<br>
        Перейдіть за посиланням у листі (або введіть код із листа нижче). До підтвердження пошти акаунт у базу не записується.
      </div>
      <form id="verify-otp-form" class="form-grid" autocomplete="off">
        <label class="field-label">
          Код із листа (якщо прийшов код)
          <input class="field-input" name="code" inputmode="numeric" maxlength="8" placeholder="6-значний код">
        </label>
        <button type="submit" class="btn btn-primary btn-full">Підтвердити код</button>
      </form>
      <div style="display:grid;gap:8px;margin-top:10px">
        <button type="button" class="btn btn-ghost btn-full" id="verify-go-login">Я перейшов за посиланням → Увійти</button>
        <button type="button" class="btn btn-ghost btn-full" id="verify-resend">Надіслати лист ще раз</button>
        <button type="button" id="verify-change-email" style="border:0;background:transparent;padding:6px;font-size:12.5px;color:var(--ink-secondary);text-decoration:underline">Вказати інший Email</button>
      </div>
    </div>
  `;

  $("#verify-go-login").onclick = () => renderAuthModal("login", email);
  $("#verify-change-email").onclick = () => renderAuthModal("register", "");

  $("#verify-resend").onclick = async () => {
    const cd = getSignupCooldownLeft();
    if (cd > 0) {
      toast(`Зачекайте ${cd} сек перед повторною відправкою`);
      return;
    }
    const btn = $("#verify-resend");
    btn.disabled = true;
    setSignupCooldown(10);
    try {
      const { error } = await sb.auth.resend({
        type: "signup",
        email,
        options: { emailRedirectTo: getSiteRedirectUrl() },
      });
      if (error) throw error;
      toast("Лист підтвердження надіслано повторно!");
    } catch (err) {
      toast(translateAuthError(err));
    } finally {
      btn.disabled = false;
    }
  };

  $("#verify-otp-form").onsubmit = async (e) => {
    e.preventDefault();
    const token = String(new FormData(e.target).get("code") || "").replace(/\s+/g, "");
    if (token.length < 6) {
      toast("Введіть код із листа або перейдіть за посиланням у листі");
      return;
    }
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const { data, error } = await sb.auth.verifyOtp({ email, token, type: "signup" });
      if (error) throw error;
      state.user = data.user;
      if (fullName && state.user && !state.user.user_metadata?.full_name) {
        try { await sb.auth.updateUser({ data: { full_name: fullName } }); } catch {}
      }
      updateAccountUI();
      await ensureConfirmedProfile(state.user);
      await loadProfile();
      toast("Пошту підтверджено! Акаунт активовано");
      renderCabinetModal("profile");
    } catch (err) {
      toast(translateAuthError(err));
      btn.disabled = false;
    }
  };
}

function renderResetModal(prefillEmail = "") {
  const modal = $("#account-modal");
  modal.innerHTML = `
    <div class="modal-head">
      <h2>Відновлення паролю</h2>
      <button class="icon-btn" data-close-account aria-label="Закрити">✕</button>
    </div>
    <div class="modal-body">
      <p style="margin:0 0 16px;font-size:13.5px;color:var(--ink-secondary);line-height:1.5">
        Введіть ваш Email — ми надішлемо посилання для встановлення нового паролю.
      </p>
      <form id="reset-form" class="form-grid">
        <label class="field-label">
          Email *
          <input class="field-input" name="email" type="email" required maxlength="80" value="${esc(prefillEmail)}" placeholder="you@example.com">
        </label>
        <button type="submit" class="btn btn-primary btn-full">Надіслати посилання</button>
        <button type="button" class="btn btn-ghost btn-full" id="back-to-login">Назад до входу</button>
      </form>
    </div>
  `;
  $("#back-to-login").onclick = () => renderAuthModal("login", $("#reset-form")?.elements?.email?.value || prefillEmail);
  $("#reset-form").onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    const email = String(new FormData(form).get("email") || "").trim().toLowerCase();
    if (!isValidEmail(email)) {
      toast("Введіть коректний Email (напр. name@gmail.com)");
      form.elements.email?.focus();
      return;
    }
    const cd = getSignupCooldownLeft();
    if (cd > 0) {
      toast(`Зачекайте ${cd} сек перед повторним запитом`);
      return;
    }
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    setSignupCooldown(10);
    try {
      const { error } = await sb.auth.resetPasswordForEmail(email, {
        redirectTo: getSiteRedirectUrl(),
      });
      if (error) throw error;
      toast("Лист для скидання паролю надіслано на пошту");
      renderAuthModal("login", email);
    } catch (err) {
      toast(translateAuthError(err));
      btn.disabled = false;
    }
  };
}

function renderNewPasswordModal() {
  const modal = $("#account-modal");
  modal.innerHTML = `
    <div class="modal-head">
      <h2>Новий пароль</h2>
      <button class="icon-btn" data-close-account aria-label="Закрити">✕</button>
    </div>
    <div class="modal-body">
      <form id="new-pwd-form" class="form-grid">
        <label class="field-label">
          Придумайте новий пароль *
          <input class="field-input" name="password" type="password" required minlength="8" maxlength="64" placeholder="Мін. 8 символів (букви + цифри)">
          <small style="font-weight:400;color:var(--ink-muted)">Мін. 8 символів, букви та цифри (спецсимволи не потрібні)</small>
        </label>
        <button type="submit" class="btn btn-primary btn-full">Зберегти новий пароль</button>
      </form>
    </div>
  `;
  $("#new-pwd-form").onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    const pwd = String(new FormData(form).get("password") || "");
    const err = validatePassword(pwd);
    if (err) {
      toast(err);
      form.elements.password?.focus();
      return;
    }
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const { error } = await sb.auth.updateUser({ password: pwd });
      if (error) throw error;
      history.replaceState(null, "", window.location.pathname + window.location.search);
      toast("Пароль успішно оновлено!");
      await loadProfile();
      renderCabinetModal("profile");
    } catch (ex) {
      toast(translateAuthError(ex));
      btn.disabled = false;
    }
  };
}

async function renderCabinetModal(tab = "profile") {
  const modal = $("#account-modal");
  const prof = state.profile || {};
  modal.innerHTML = `
    <div class="modal-head">
      <h2>Особистий кабінет</h2>
      <button class="icon-btn" data-close-account aria-label="Закрити">✕</button>
    </div>
    <div class="modal-body">
      <div class="auth-tabs">
        <button type="button" class="auth-tab ${tab === "profile" ? "active" : ""}" data-cab-tab="profile">Профіль</button>
        <button type="button" class="auth-tab ${tab === "orders" ? "active" : ""}" data-cab-tab="orders">Мої замовлення</button>
      </div>
      <div id="cabinet-content"></div>
    </div>
  `;

  $$("#account-modal [data-cab-tab]").forEach((b) => {
    b.onclick = () => renderCabinetModal(b.dataset.cabTab);
  });

  const box = $("#cabinet-content");
  if (tab === "profile") {
    box.innerHTML = `
      <p style="margin:0 0 14px;font-size:12.5px;color:var(--ink-muted)">Email: <strong>${esc(state.user.email)}</strong></p>
      <form id="profile-form" class="form-grid">
        <label class="field-label">
          Ім'я та прізвище
          <input class="field-input" name="full_name" maxlength="60" value="${esc(prof.full_name || "")}" placeholder="Олександр Коваленко">
        </label>
        <label class="field-label">
          Телефон
          <input class="field-input ua-phone" name="phone" type="tel" maxlength="28" value="${esc(formatUaPhone(prof.phone || ""))}" placeholder="+380 (__) ___-__-__">
        </label>
        <div id="phone-confirm-box" class="order-summary" style="display:none;flex-direction:column;align-items:stretch;gap:10px">
          <div id="phone-confirm-text" style="font-size:13px"></div>
          <div style="display:flex;gap:8px">
            <button type="button" class="btn btn-primary" id="phone-confirm-yes" style="flex:1;padding:9px 14px">Так, підтвердити</button>
            <button type="button" class="btn btn-ghost" id="phone-confirm-no" style="flex:1;padding:9px 14px">Змінити</button>
          </div>
        </div>
        <button type="submit" class="btn btn-primary btn-full" id="profile-save-btn">Зберегти профіль</button>
        <button type="button" class="btn btn-ghost btn-full" id="logout-btn">Вийти з акаунту</button>
      </form>
    `;
    bindPhoneMask(box.querySelector(".ua-phone"));
    bindFullNameMask(box.querySelector('input[name="full_name"]'));
    const confirmBox = $("#phone-confirm-box");
    const confirmText = $("#phone-confirm-text");
    const saveBtn = $("#profile-save-btn");

    async function doSaveProfile(updated) {
      // Зберігаємо також у user_metadata (працює завжди, навіть якщо SQL таблиця ще не створена)
      try {
        await sb.auth.updateUser({
          data: { full_name: updated.full_name, phone: updated.phone },
        });
      } catch {}
      try {
        await sb.from("profiles").upsert(updated);
      } catch {}
      state.profile = updated;
      confirmBox.style.display = "none";
      saveBtn.style.display = "";
      toast("Профіль збережено");
    }

    $("#profile-form").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const fullName = String(fd.get("full_name") || "").trim();
      const phone = String(fd.get("phone") || "").trim();

      if (fullName && !isValidFullName(fullName)) {
        toast("Введіть ім'я та прізвище (два слова)");
        box.querySelector('input[name="full_name"]')?.focus();
        return;
      }
      if (phone && !isValidUaPhone(phone)) {
        toast("Введіть коректний український номер (+380 XX XXX-XX-XX)");
        box.querySelector(".ua-phone")?.focus();
        return;
      }

      const updated = {
        id: state.user.id,
        full_name: fullName,
        phone,
        updated_at: new Date().toISOString(),
      };

      // Якщо номер вказано або змінено — просимо підтвердити
      if (phone && phone !== (prof.phone || "")) {
        confirmText.innerHTML = `Ви впевнені, що номер <strong>${esc(phone)}</strong> вказано вірно?`;
        confirmBox.style.display = "flex";
        saveBtn.style.display = "none";
        $("#phone-confirm-yes").onclick = () => doSaveProfile(updated);
        $("#phone-confirm-no").onclick = () => {
          confirmBox.style.display = "none";
          saveBtn.style.display = "";
          box.querySelector(".ua-phone")?.focus();
        };
        return;
      }

      await doSaveProfile(updated);
    };
    $("#logout-btn").onclick = async () => {
      await sb.auth.signOut();
      state.user = null;
      state.profile = null;
      updateAccountUI();
      $("#account-backdrop").hidden = true;
      toast("Ви вийшли з акаунту");
    };
  } else {
    box.innerHTML = `<p style="color:var(--ink-muted);font-size:13px">Завантаження замовлень…</p>`;
    try {
      const { data, error } = await sb
        .from("orders")
        .select("*")
        .eq("user_id", state.user.id)
        .order("created_at", { ascending: false })
        .limit(30);
      if (error) throw error;
      if (!data || !data.length) {
        box.innerHTML = `<p style="text-align:center;color:var(--ink-muted);padding:28px 0">У вас ще немає замовлень.</p>`;
      } else {
        box.innerHTML = data
          .map((o) => {
            const dt = new Date(o.created_at).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
            const itemsHtml = (o.items || [])
              .map((it) => `• ${esc(it.name)} × ${it.qty || 1} (${formatPrice(it.price)})`)
              .join("<br>");
            return `<div class="order-card">
              <div class="order-card-head">
                <strong>Замовлення #${esc(o.order_num)}</strong>
                <span class="order-badge">${esc(o.status || "Нове")}</span>
              </div>
              <div class="order-card-meta">${dt} · ${esc(o.city)}, ${esc(o.branch)}</div>
              <div class="order-card-items">${itemsHtml}</div>
              <div style="margin-top:8px;font-weight:800;font-size:14px">Разом: ${formatPrice(o.total)}</div>
            </div>`;
          })
          .join("");
      }
    } catch {
      box.innerHTML = `<p style="color:var(--ink-muted);font-size:13px">Не вдалося завантажити історію замовлень.</p>`;
    }
  }
}

/* ---------- Events ---------- */
function bindEvents() {
  $("#theme-toggle").onclick = toggleTheme;
  $("#account-btn").onclick = () => openAccountModal("login");
  $("#cart-open").onclick = openCartDrawer;
  $("#cart-close").onclick = closeCartDrawer;
  $("#cart-clear").onclick = () => {
    if (!state.cart.length) return;
    state.cart = [];
    saveCart();
    renderCartDrawer();
    toast("Кошик очищено");
  };
  $("#checkout-open").onclick = openCheckoutModal;

  $("#cart-backdrop").onclick = (e) => {
    if (e.target === $("#cart-backdrop")) closeCartDrawer();
  };
  $("#product-backdrop").onclick = (e) => {
    if (e.target === $("#product-backdrop")) {
      $("#product-backdrop").hidden = true;
      syncBodyScrollLock();
    }
  };

  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-close-product]")) {
      $("#product-backdrop").hidden = true;
      syncBodyScrollLock();
    }
    if (e.target.closest("[data-close-checkout]")) {
      $("#checkout-backdrop").hidden = true;
      syncBodyScrollLock();
    }
    if (e.target.closest("[data-close-account]")) {
      $("#account-backdrop").hidden = true;
      syncBodyScrollLock();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      $("#product-backdrop").hidden = true;
      $("#checkout-backdrop").hidden = true;
      $("#account-backdrop").hidden = true;
      closeCartDrawer();
      syncBodyScrollLock();
    }
  });

  // Mobile search toggle
  $("#mobile-search-btn").onclick = () => {
    const bar = $("#mobile-search-bar");
    bar.hidden = !bar.hidden;
    if (!bar.hidden) $("#mobile-search-input").focus();
  };
  $("#mobile-search-close").onclick = () => {
    $("#mobile-search-bar").hidden = true;
  };

  let searchTimer = null;
  const scrollToCatalog = () => {
    const cat = $("#catalog");
    if (!cat) return;
    const rect = cat.getBoundingClientRect();
    if (rect.top > 180 || rect.top < -200) {
      cat.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };
  const onSearch = (val) => {
    state.search = val;
    if ($("#search-input").value !== val) $("#search-input").value = val;
    if ($("#mobile-search-input").value !== val) $("#mobile-search-input").value = val;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => applyFilters(true), 180);
  };
  const onSearchKey = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      clearTimeout(searchTimer);
      applyFilters(true);
      scrollToCatalog();
      $("#mobile-search-bar").hidden = true;
    }
  };
  $("#search-input").addEventListener("input", (e) => onSearch(e.target.value));
  $("#mobile-search-input").addEventListener("input", (e) => onSearch(e.target.value));
  $("#search-input").addEventListener("search", (e) => onSearch(e.target.value));
  $("#mobile-search-input").addEventListener("search", (e) => onSearch(e.target.value));
  $("#search-input").addEventListener("keydown", onSearchKey);
  $("#mobile-search-input").addEventListener("keydown", onSearchKey);

  $("#sort-select").addEventListener("change", (e) => {
    state.sort = e.target.value;
    applyFilters(true);
  });

  $("#filter-available").addEventListener("change", (e) => {
    state.onlyAvailable = e.target.checked;
    applyFilters(true);
  });

  $("#category-bar").addEventListener("click", (e) => {
    const btn = e.target.closest(".cat-pill[data-cat]");
    if (!btn) return;
    state.category = btn.dataset.cat;
    applyFilters(true);
  });

  $("#cat-prev")?.addEventListener("click", () => {
    $("#category-bar").scrollBy({ left: -280, behavior: "smooth" });
  });
  $("#cat-next")?.addEventListener("click", () => {
    $("#category-bar").scrollBy({ left: 280, behavior: "smooth" });
  });

  $("#product-grid").addEventListener("click", (e) => {
    const askBtn = e.target.closest("[data-ask]");
    if (askBtn) {
      e.stopPropagation();
      const prod = state.allProducts.find((p) => p.id === askBtn.dataset.ask);
      if (prod) askManagerAboutProduct(prod);
      return;
    }
    const addBtn = e.target.closest("[data-add]");
    if (addBtn) {
      e.stopPropagation();
      addToCart(addBtn.dataset.add, 1);
      return;
    }
    const card = e.target.closest(".product-card[data-id]");
    if (card) openProductModal(card.dataset.id);
  });

  $("#cart-items").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-qty]");
    if (!btn) return;
    updateCartQty(btn.dataset.id, Number(btn.dataset.qty));
  });

  $("#load-more-btn").onclick = () => {
    state.visibleCount += PAGE_SIZE;
    renderGrid();
  };

  // Автопідвантаження наступних товарів при скролі донизу (Infinite Scroll)
  const loadMoreWrap = $("#load-more-wrap");
  if (loadMoreWrap && "IntersectionObserver" in window) {
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((en) => en.isIntersecting) && state.visibleCount < state.filtered.length) {
          state.visibleCount += PAGE_SIZE;
          renderGrid();
        }
      },
      { rootMargin: "400px 0px" }
    );
    io.observe(loadMoreWrap);
  }

  $("#reset-filters").onclick = () => {
    state.category = "all";
    state.brand = null;
    state.model = null;
    state.brandModelFilter = "";
    state.search = "";
    state.onlyAvailable = false;
    $("#filter-available").checked = false;
    $("#search-input").value = "";
    $("#mobile-search-input").value = "";
    const hub = $("#brand-hub");
    if (hub) hub.hidden = true;
    renderActiveModelBar();
    applyFilters(true);
  };

  const contactForm = $("#contact-form");
  if (contactForm) {
    bindPhoneMask(contactForm.querySelector(".ua-phone"));
    bindFullNameMask(contactForm.elements.name);
    contactForm.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(contactForm);
      const phone = String(fd.get("phone") || "");
      const email = String(fd.get("email") || "").trim();
      if (!isValidUaPhone(phone)) {
        toast("Введіть коректний український номер (+380 XX XXX-XX-XX)");
        contactForm.querySelector(".ua-phone")?.focus();
        return;
      }
      if (email && !isValidEmail(email)) {
        toast("Введіть коректний Email (напр. name@gmail.com)");
        contactForm.elements.email?.focus();
        return;
      }
      const submitBtn = contactForm.querySelector('button[type="submit"]');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Надсилаємо…";
      }
      try {
        await submitContact({
          name: String(fd.get("name") || "").trim(),
          phone,
          email,
          message: String(fd.get("message") || "").trim(),
        });
        contactForm.reset();
        toast("Повідомлення надіслано! Ми зв'яжемося з вами.");
      } catch (err) {
        console.error(err);
        toast("Помилка відправки, спробуйте ще раз");
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Надіслати";
        }
      }
    };
  }
}

/* ---------- Brand Dropdown & Brand Hub (Розбивка по моделях) ---------- */
const BRAND_LIST = [
  {
    slug: "apple",
    name: "Apple",
    brandRe: /\b(iphone|ipad|airpods|apple\s*watch|macbook)\b/i,
    modelRe: /\b(iPhone\s*(?:1[1-9]|X[RS]?|SE(?:\s*\d{4})?|[6-8])(?:\s*(?:Pro\s*Max|Pro|Plus|Mini|Air|e))?|iPad(?:\s*(?:Pro|Air|Mini))?(?:\s*\d+(?:\.\d+)?)?|AirPods(?:\s*(?:Pro|Max|\d))?|Apple\s*Watch(?:\s*(?:Ultra|SE|\d+))?)\b/gi,
  },
  {
    slug: "samsung",
    name: "Samsung",
    brandRe: /\b(samsung|galaxy)\b/i,
    modelRe: /\b(Galaxy\s*(?:S2[0-6]|S10|A\d{2}[s]?|M\d{2}|F\d{2}|Note\s*\d+|Z\s*(?:Fold|Flip)\s*\d+|Tab\s*[A-Z]\d+)(?:\s*(?:Ultra|Plus|\+|FE|5G|4G|Lite))?)\b/gi,
  },
  {
    slug: "xiaomi",
    name: "Xiaomi",
    brandRe: /\b(xiaomi|redmi|poco)\b/i,
    modelRe: /\b((?:Redmi\s*(?:Note\s*)?\d+[A-Z]?|Poco\s*[XMFСC]\d+|Xiaomi\s*\d+[T]?|Mi\s*\d+[T]?)(?:\s*(?:Pro\s*Plus|Pro\+|Pro|Plus|Ultra|Lite|5G|4G))?)\b/gi,
  },
  {
    slug: "motorola",
    name: "Motorola",
    brandRe: /\b(motorola|moto\s+[a-z0-9])\b/i,
    modelRe: /\b((?:Moto\s*[GE]\d+|Edge\s*\d+|Razr\s*\d+)(?:\s*(?:Pro|Plus|Ultra|Neo|Fusion|Power|Play|5G))?)\b/gi,
  },
  {
    slug: "google",
    name: "Google",
    brandRe: /\b(google\s+pixel|pixel\s+\d)\b/i,
    modelRe: /\b(Pixel\s*\d+[a]?(?:\s*(?:Pro\s*XL|Pro|Fold|XL))?)\b/gi,
  },
  {
    slug: "oppo",
    name: "Oppo",
    brandRe: /\b(oppo)\b/i,
    modelRe: /\b(Oppo\s*(?:A\d+[s]?|Reno\s*\d+[A-Z]?|Find\s*[XN]\d+)(?:\s*(?:Pro|Plus|5G|4G|Lite))?)\b/gi,
  },
  {
    slug: "infinix",
    name: "Infinix",
    brandRe: /\b(infinix)\b/i,
    modelRe: /\b(Infinix\s*(?:Hot|Note|Smart|Zero|GT)\s*\d+[iS]?(?:\s*(?:Pro\+|Pro|Plus|5G|4G|Play|Lite))?)\b/gi,
  },
  {
    slug: "tecno",
    name: "Tecno",
    brandRe: /\b(tecno)\b/i,
    modelRe: /\b(Tecno\s*(?:Spark|Camon|Pova|Pop|Phantom)\s*\d+[A-Z]?(?:\s*(?:Pro\+|Pro|Plus|Go|5G|4G|Neo|C))?)\b/gi,
  },
];

let brandIndex = {};

function formatModelLabel(raw, brandSlug) {
  const s = raw.replace(/\s+/g, " ").trim();
  if (brandSlug === "apple") {
    return s
      .replace(/^iphone/i, "iPhone")
      .replace(/^ipad/i, "iPad")
      .replace(/^airpods/i, "AirPods")
      .replace(/^apple\s*watch/i, "Apple Watch")
      .replace(/\bpro\s*max\b/i, "Pro Max")
      .replace(/\bpro\b/i, "Pro")
      .replace(/\bplus\b/i, "Plus")
      .replace(/\bmini\b/i, "Mini")
      .replace(/\bair\b/i, "Air")
      .replace(/\bultra\b/i, "Ultra")
      .replace(/\bse\b/i, "SE")
      .replace(/\bxs\b/i, "XS")
      .replace(/\bxr\b/i, "XR");
  }
  return s
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .replace(/\b5g\b/gi, "5G")
    .replace(/\b4g\b/gi, "4G")
    .replace(/\bfe\b/gi, "FE")
    .replace(/\bxl\b/gi, "XL")
    .replace(/\bgt\b/gi, "GT");
}

function modelSortScore(label) {
  const numMatch = label.match(/\b(\d{1,2})\b/);
  const gen = numMatch ? Number(numMatch[1]) : 0;
  let tier = 0;
  if (/pro\s*max|ultra/i.test(label)) tier = 5;
  else if (/pro\s*xl|pro\+|pro\s*plus/i.test(label)) tier = 4;
  else if (/\bpro\b/i.test(label)) tier = 3;
  else if (/plus|air|\+/i.test(label)) tier = 2;
  else if (/mini|lite|fe/i.test(label)) tier = 1;
  // iPhone / Galaxy S / Redmi Note / Pixel пріоритет вище
  const primary = /^(iPhone|Galaxy S|Redmi Note|Pixel|Moto G|Edge)/i.test(label) ? 1000 : 0;
  return primary + gen * 10 + tier;
}

function buildBrandIndex() {
  brandIndex = {};
  for (const b of BRAND_LIST) {
    const allIds = new Set();
    const modelsMap = new Map(); // lowerKey -> { label, ids: Set }
    for (const p of state.allProducts) {
      const text = `${p.name || ""} ${p.brand || ""}`;
      if (!b.brandRe.test(text)) continue;
      allIds.add(p.id);
      b.modelRe.lastIndex = 0;
      let m;
      while ((m = b.modelRe.exec(p.name || "")) !== null) {
        const label = formatModelLabel(m[1], b.slug);
        const lk = label.toLowerCase();
        if (!modelsMap.has(lk)) modelsMap.set(lk, { label, ids: new Set() });
        modelsMap.get(lk).ids.add(p.id);
      }
    }
    const models = Array.from(modelsMap.values()).sort((a, b2) => {
      const diff = modelSortScore(b2.label) - modelSortScore(a.label);
      return diff !== 0 ? diff : b2.ids.size - a.ids.size;
    });
    brandIndex[b.slug] = { meta: b, allIds, models };
  }
}

function getActiveBrandProductIds() {
  if (!state.brand || !brandIndex[state.brand]) return null;
  const entry = brandIndex[state.brand];
  if (state.model) {
    const found = entry.models.find((m) => m.label === state.model);
    if (found) return found.ids;
  }
  return entry.allIds;
}

function closeBrandDropdown() {
  const wrap = $("#hero-catalog-dropdown");
  const menu = $("#hero-catalog-menu");
  const btn = $("#hero-catalog-btn");
  if (wrap) wrap.classList.remove("open");
  if (menu) menu.hidden = true;
  if (btn) btn.setAttribute("aria-expanded", "false");
}

function renderBrandDropdown() {
  const list = $("#dropdown-brand-list");
  if (!list) return;
  list.innerHTML = BRAND_LIST.map((b) => {
    const cnt = brandIndex[b.slug]?.allIds.size || 0;
    return `
      <button type="button" class="dropdown-brand-item" data-brand="${esc(b.slug)}">
        <span>${esc(b.name)}</span>
        <span class="dropdown-brand-cnt">${nf.format(cnt)}</span>
      </button>`;
  }).join("");

  const wrap = $("#hero-catalog-dropdown");
  const btn = $("#hero-catalog-btn");
  const menu = $("#hero-catalog-menu");
  if (btn && menu && wrap) {
    btn.onclick = (e) => {
      e.stopPropagation();
      const willOpen = menu.hidden;
      menu.hidden = !willOpen;
      wrap.classList.toggle("open", willOpen);
      btn.setAttribute("aria-expanded", String(willOpen));
    };
    list.onclick = (e) => {
      const item = e.target.closest(".dropdown-brand-item");
      if (!item) return;
      closeBrandDropdown();
      openBrandPage(item.dataset.brand);
    };
    const allBtn = $("#dropdown-all-catalog");
    if (allBtn) {
      allBtn.onclick = () => {
        closeBrandDropdown();
        clearBrandFilter(true);
      };
    }
    document.addEventListener("click", (e) => {
      if (!wrap.contains(e.target)) closeBrandDropdown();
    });
  }
}

function openBrandPage(brandSlug) {
  if (!brandIndex[brandSlug]) return;
  state.brand = brandSlug;
  state.model = null;
  state.brandModelFilter = "";
  state.category = "all";
  renderBrandHub();
  renderActiveModelBar();
  applyFilters(true);
  const hub = $("#brand-hub");
  if (hub) {
    hub.hidden = false;
    hub.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function selectBrandModel(brandSlug, modelLabel) {
  state.brand = brandSlug;
  state.model = modelLabel || null;
  state.category = "all";
  renderBrandHub();
  renderActiveModelBar();
  applyFilters(true);
  const cat = $("#catalog");
  if (cat) cat.scrollIntoView({ behavior: "smooth", block: "start" });
}

function clearBrandFilter(scrollToCatalog = false) {
  state.brand = null;
  state.model = null;
  state.brandModelFilter = "";
  state.category = "all";
  const hub = $("#brand-hub");
  if (hub) hub.hidden = true;
  renderActiveModelBar();
  applyFilters(true);
  if (scrollToCatalog) {
    const cat = $("#catalog");
    if (cat) cat.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function renderBrandHub() {
  const hub = $("#brand-hub");
  if (!hub || !state.brand || !brandIndex[state.brand]) return;
  const entry = brandIndex[state.brand];
  const q = state.brandModelFilter.trim().toLowerCase();
  const visibleModels = q
    ? entry.models.filter((m) => m.label.toLowerCase().includes(q))
    : entry.models;

  hub.innerHTML = `
    <div class="brand-hub-card">
      <div class="brand-switcher">
        ${BRAND_LIST.map(
          (b) => `
          <button type="button" class="brand-switch-pill ${b.slug === state.brand ? "active" : ""}" data-switch-brand="${esc(b.slug)}">
            ${esc(b.name)}
          </button>`
        ).join("")}
      </div>

      <div class="brand-hub-head">
        <div>
          <h2 class="brand-hub-title">Аксесуари для ${esc(entry.meta.name)}</h2>
          <p class="brand-hub-sub">Оберіть вашу модель — покажемо всі сумісні чохли, скло та аксесуари</p>
        </div>
        <div class="brand-hub-actions">
          <button type="button" class="btn btn-primary" id="brand-show-all">
            Усі товари ${esc(entry.meta.name)} (${nf.format(entry.allIds.size)})
          </button>
          <button type="button" class="btn btn-ghost" id="brand-close-hub">← Увесь каталог</button>
        </div>
      </div>

      ${
        entry.models.length > 8
          ? `<div class="brand-model-search-wrap">
              <input type="search" class="brand-model-search" id="brand-model-search" placeholder="Швидкий пошук моделі ${esc(entry.meta.name)}…" value="${esc(state.brandModelFilter)}">
            </div>`
          : ""
      }

      <div class="model-grid" id="brand-model-grid">
        ${
          visibleModels.length
            ? visibleModels
                .map(
                  (m) => `
                <button type="button" class="model-chip ${state.model === m.label ? "active" : ""}" data-model="${esc(m.label)}">
                  <span>${esc(m.label)}</span>
                  <span class="model-chip-cnt">${m.ids.size}</span>
                </button>`
                )
                .join("")
            : `<p style="color:var(--ink-muted);margin:8px 0">Модель не знайдено. Спробуйте інший запит.</p>`
        }
      </div>
    </div>
  `;

  $$("[data-switch-brand]", hub).forEach((btn) => {
    btn.onclick = () => openBrandPage(btn.dataset.switchBrand);
  });
  const allBtn = $("#brand-show-all", hub);
  if (allBtn) allBtn.onclick = () => selectBrandModel(state.brand, null);
  const closeBtn = $("#brand-close-hub", hub);
  if (closeBtn) closeBtn.onclick = () => clearBrandFilter(true);

  const searchInp = $("#brand-model-search", hub);
  if (searchInp) {
    searchInp.oninput = (e) => {
      state.brandModelFilter = e.target.value;
      const pos = e.target.selectionStart;
      renderBrandHub();
      const nextInp = $("#brand-model-search", hub);
      if (nextInp) {
        nextInp.focus();
        nextInp.setSelectionRange(pos, pos);
      }
    };
  }

  $$("[data-model]", hub).forEach((btn) => {
    btn.onclick = () => selectBrandModel(state.brand, btn.dataset.model);
  });
}

function renderActiveModelBar() {
  const bar = $("#active-model-bar");
  if (!bar) return;
  if (!state.brand || !brandIndex[state.brand]) {
    bar.hidden = true;
    bar.innerHTML = "";
    return;
  }
  const brandName = brandIndex[state.brand].meta.name;
  const label = state.model ? `${brandName} · ${state.model}` : `Усі товари ${brandName}`;
  bar.hidden = false;
  bar.innerHTML = `
    <div class="active-model-info">
      <span class="active-model-badge">${esc(label)}</span>
      <span>Показано лише сумісні товари</span>
    </div>
    <div class="active-model-btns">
      <button type="button" class="active-model-btn" id="change-model-btn">Змінити модель</button>
      <button type="button" class="active-model-btn" id="clear-model-btn">✕ Скинути</button>
    </div>
  `;
  const chBtn = $("#change-model-btn", bar);
  if (chBtn) {
    chBtn.onclick = () => {
      const hub = $("#brand-hub");
      if (hub) {
        hub.hidden = false;
        hub.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
  }
  const clBtn = $("#clear-model-btn", bar);
  if (clBtn) clBtn.onclick = () => clearBrandFilter(false);
}

/* ---------- Init ---------- */
async function init() {
  initTheme();
  renderCartBadge();
  bindEvents();
  initAuth();

  try {
    const res = await fetch("data/catalog.json?v=47", { cache: "no-store" });
    const data = await res.json();
    state.allProducts = data.products || [];
    state.categories = data.categories || [];
    reconcileCart();
    buildBrandIndex();
    renderBrandDropdown();
    renderHero();
    applyFilters(true);
  } catch (err) {
    $("#catalog-subtitle").textContent = "Не вдалося завантажити каталог";
    console.error(err);
  }
}

document.addEventListener("DOMContentLoaded", init);
