"use strict";

/* ==========================================================================
   fluxo.store — read-only display storefront (SERVICE_ROLE=display)
   public/display.js

   Renders the bot catalogue grouped into the same sections the primary store
   uses: one heading per visible group, in the group order the storefront has
   always used (popular first, then sortOrder, then popularRank, then
   createdAt — the same comparator as public/groups.js), plus an "أخرى"
   section at the end holding every product that no visible section contains.

   Three things this file is responsible for that the first version was not:

   1. One language at a time. Every fixed string comes from the STRINGS table
      below, so choosing English switches the whole page — title, lead, section
      index, page bar, stock wording, footer — instead of leaving Arabic chrome
      around English product names. The choice is stored under the same
      "fluxo_lang" key public/product.js and public/pages.js use, so the trust
      pages follow the visitor across the site.

   2. Pagination instead of one endless page. The catalogue is flattened into
      its section order and cut into PAGE_SIZE-product pages; a page bar with
      السابق/التالي walks them. Sections are still headings inside a page, and
      a section that spans two pages says so ("تكملة القسم") rather than looking
      duplicated. The section index (the chips) points at the page a section
      starts on, so nothing is unreachable.

   3. Cards that can be compared at a glance. The description is NOT on the
      card — it made every card a different height, buried the price and left
      the grid full of holes. It lives on the product's own page, one click
      away. What remains, always in the same place, is image, name, type badge
      (only when the type is real), price and stock.

   Data sources, both public and read-only: GET /api/groups (visible groups
   with their active products) and GET /api/products (the catalogue itself,
   which decides what exists — a product the catalogue does not list is not
   drawn, whatever a group says). No admin route is touched.

   What this file deliberately does NOT contain:
     - no buy / add-to-cart / checkout control, and no payment endpoint;
     - no payment script and no third-party script of any kind;
     - no cart, no wallet, no account, no email prompt.
   The section chips and the page bar are navigation; a card only opens the
   read-only detail page.

   All dynamic content goes through textContent — never innerHTML.

   Loaded as an external script because the page CSP is `script-src 'self'`
   (no 'unsafe-inline').
   ========================================================================== */

const GROUPS_ENDPOINT = "/api/groups";
const PRODUCTS_ENDPOINT = "/api/products";
const DETAIL_PAGE = "/product.html";

/** How many products a catalogue page holds. One number, one place to change. */
const PAGE_SIZE = 12;

/** Where the visitor's language choice lives — shared with the rest of the site. */
const LANG_KEY = "fluxo_lang";
const LANGS = ["ar", "en"];

const STRINGS = {
  ar: {
    htmlLang: "ar",
    dir: "rtl",
    langLabel: "English",
    pageTitle: "المنتجات — fluxo.store",
    title: "المنتجات",
    subtitle: "اشتراكات وأكواد وأرصدة رقمية — كل منتج يعرض سعره وتوفّره قبل الشراء، والوصف يظهر داخل صفحة المنتج.",
    footer: "جميع الأسعار بالريال العماني. نسخة عرض للقراءة فقط.",
    loading: "جارٍ تحميل المنتجات…",
    empty: "لا توجد منتجات معروضة حاليًا.",
    error: "تعذّر تحميل المنتجات. أعد المحاولة لاحقًا.",
    otherSection: "أخرى",
    sectionsLabel: "الأقسام",
    continued: "تكملة القسم",
    available: "متوفر",
    outOfStock: "نفذت الكمية",
    checking: "جارٍ التحقق…",
    onRequest: "التحقق عند الطلب",
    enquire: "استفسار",
    stockLeft: "الكمية المتبقية",
    priceFrom: "تبدأ من {price}",
    pageBarLabel: "تصفّح الصفحات",
    previous: "السابق",
    next: "التالي",
    pageOf: "الصفحة {page} من {pages}",
    pageRange: "{from}–{to} من {total} منتج",
    navAbout: "من نحن",
    navContact: "تواصل معنا",
    navReturns: "سياسة الاسترجاع",
    navTerms: "شروط الاستخدام",
  },
  en: {
    htmlLang: "en",
    dir: "ltr",
    langLabel: "العربية",
    pageTitle: "Products — fluxo.store",
    title: "Products",
    subtitle: "Digital subscriptions, codes and credits — every product shows its price and availability up front, and the full description lives on the product page.",
    footer: "All prices are in Omani Rial (OMR). Read-only showcase.",
    loading: "Loading products…",
    empty: "There are no products on display right now.",
    error: "Could not load the products. Please try again later.",
    otherSection: "Other",
    sectionsLabel: "Sections",
    continued: "continued",
    available: "Available",
    outOfStock: "Out of stock",
    checking: "Checking…",
    onRequest: "Checked on request",
    enquire: "Enquire",
    stockLeft: "Left in stock",
    priceFrom: "From {price}",
    pageBarLabel: "Browse pages",
    previous: "Previous",
    next: "Next",
    pageOf: "Page {page} of {pages}",
    pageRange: "{from}–{to} of {total} products",
    navAbout: "About us",
    navContact: "Contact us",
    navReturns: "Refund policy",
    navTerms: "Terms of use",
  },
};

/** The visitor's language: the stored choice when it is one we speak, else Arabic. */
let lang = readStoredLang();

/** Catalogue split into sections — [{ name, products }], in display order. */
let sections = [];
/** The same catalogue flattened: [{ product, section, positionInSection }]. */
let flat = [];
/** Index of each section in `sections`, so anchors stay stable across pages. */
let page = 1;
let pageCount = 1;
/** True once the catalogue has been fetched: chrome updates can then re-render. */
let loaded = false;

/* ---- Elements ---- */

const gridEl = document.getElementById("display-grid");
const filtersEl = document.getElementById("display-filters");
const paginationEl = document.getElementById("display-pagination");
const prevBtn = document.getElementById("page-prev");
const nextBtn = document.getElementById("page-next");
const statusEl = document.getElementById("page-status");
const titleEl = document.getElementById("page-title");
const subtitleEl = document.getElementById("page-subtitle");
const footerEl = document.getElementById("footer-text");
const toggleEl = document.getElementById("lang-toggle");

/* ---- Language ---- */

/** @returns {"ar"|"en"} the stored language, defaulting to Arabic. */
function readStoredLang() {
  try {
    const stored = localStorage.getItem(LANG_KEY);
    if (LANGS.includes(stored)) return stored;
  } catch {
    // Private mode / storage disabled: fall through to the default.
  }
  return "ar";
}

/** The active language's string table. */
function t() {
  return STRINGS[lang];
}

/** Fills a `{placeholder}` template from STRINGS. */
function fill(template, values) {
  return String(template).replace(/\{(\w+)\}/g, function (match, key) {
    return Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match;
  });
}

/**
 * Applies the fixed chrome for the active language: document language and
 * direction, title, lead, footer, nav labels, the language button and the page
 * bar. Dynamic content is re-rendered by the caller.
 */
function applyChrome() {
  const s = t();

  document.documentElement.lang = s.htmlLang;
  document.documentElement.dir = s.dir;
  document.title = s.pageTitle;

  if (titleEl) titleEl.textContent = s.title;
  if (subtitleEl) subtitleEl.textContent = s.subtitle;
  if (footerEl) footerEl.textContent = s.footer;
  if (toggleEl) toggleEl.textContent = s.langLabel;

  for (const [id, key] of [
    ["nav-about", "navAbout"],
    ["nav-contact", "navContact"],
    ["nav-returns", "navReturns"],
    ["nav-terms", "navTerms"],
  ]) {
    const el = document.getElementById(id);
    if (el) el.textContent = s[key];
  }

  if (paginationEl) paginationEl.setAttribute("aria-label", s.pageBarLabel);
}

/** Switches language, stores the choice and re-renders everything on screen. */
function toggleLanguage() {
  lang = lang === "ar" ? "en" : "ar";
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    // Storage unavailable: the page still switches, it just will not remember.
  }
  applyChrome();
  if (loaded) renderCatalogue();
}

/* ---- Formatting ----
 * Omani Rial only. The server sends the exact amount and its text in
 * `money`, so this page never formats a currency itself; the fallback only
 * covers an older cached API response. A product with no price has no
 * digits to show — never invent 0 (same rule as store.js). */
/** Price digits, or null when the product has no price. */
function amountText(product) {
  if (product && product.money && typeof product.money.amount === "number") {
    return String(product.money.amount);
  }
  if (product && product.money) return null; // server says: no price
  const cents = product && typeof product.priceCents === "number" ? product.priceCents : null;
  if (cents === null || !Number.isFinite(cents) || cents < 0) return null;
  return String(Math.round(((cents / 100) * 0.3845) * 1000) / 1000);
}

function formatPrice(product) {
  if (product && product.money && typeof product.money.formatted === "string") {
    return product.money.formatted;
  }
  const amount = amountText(product);
  return amount === null ? t().enquire : amount + " ريال عماني";
}

/** Number + official Omani Rial SVG. A product with no price shows
 * "استفسار" / "Enquire" with no sign, like the storefront card. */
function appendPrice(parent, product, className) {
  const wrap = document.createElement("span");
  wrap.className = "price-omr" + (className ? " " + className : "");
  wrap.dir = "ltr";
  const symbol = document.createElement("img");
  symbol.className = "omr-symbol";
  symbol.src = "/brands/omr-symbol-purple.svg";
  symbol.alt = "ريال عماني";
  symbol.title = "ريال عماني";
  const amount = amountText(product);
  const amountEl = document.createElement("span");
  amountEl.className = "price-omr__amount";
  if (amount === null) {
    amountEl.textContent = t().enquire;
    wrap.appendChild(amountEl);
    parent.appendChild(wrap);
    return wrap;
  }
  amountEl.textContent = amount;
  wrap.appendChild(symbol);
  wrap.appendChild(amountEl);
  parent.appendChild(wrap);
  return wrap;
}

/** The cheapest priced product in a section, or null when nothing is priced. */
function cheapest(products) {
  const priceValue = function (product) {
    if (product && product.money && typeof product.money.amount === "number" && product.money.amount > 0) {
      return product.money.amount;
    }
    const cents = Number(product && product.priceCents);
    return Number.isFinite(cents) && cents > 0 ? (cents / 100) * 0.3845 : 0;
  };
  const priced = products.filter(function (product) {
    return priceValue(product) > 0;
  });
  if (!priced.length) return null;
  return priced.reduce(function (a, b) {
    return priceValue(a) <= priceValue(b) ? a : b;
  });
}

/**
 * Stock as text plus whether the badge must be red.
 * Mirrors the storefront's stockState (store.js): an on-request product is
 * checked on request, never "out of stock" and never "available".
 * @returns {{ text: string, out: boolean, checking?: boolean, request?: boolean }}
 */
function stockState(product) {
  const s = t();
  if (product && product.fulfillmentMode === "on_request") {
    return { text: s.onRequest, out: false, request: true };
  }
  if (product.inStock === false) return { text: s.outOfStock, out: true };
  if (product.unlimited === true) return { text: s.available, out: false };
  const parsed = product.stock == null || product.stock === "" ? null : Number(product.stock);
  const qty = Number.isFinite(parsed) ? parsed : null;
  // A counted stock wins: the card shows the number.
  if (qty != null && qty > 0) return { text: String(qty), out: false };
  // Zero on an available product is the schema default, not a counted-out
  // quantity. Say «متوفر» without inventing a count.
  if (qty === 0) {
    return product.inStock === true
      ? { text: s.available, out: false }
      : { text: s.outOfStock, out: true };
  }
  if (qty == null) {
    if (product.inStock === true) return { text: s.available, out: false };
    return { text: s.checking, out: false, checking: true };
  }
  return { text: s.checking, out: false, checking: true };
}

/* ---- Section order ---- */

/**
 * The storefront's group order, copied from public/groups.js so the display
 * instance lists sections exactly like the primary store: popular sections
 * first (by rank when both are popular), then sortOrder, then createdAt.
 * @param {object[]} groups
 * @returns {object[]} a sorted copy
 */
function orderGroups(groups) {
  return groups.slice().sort(function (a, b) {
    const pa = !!a.isPopular;
    const pb = !!b.isPopular;
    if (pa !== pb) return pb - pa; // popular first
    const oa = a.sortOrder != null ? a.sortOrder : 0;
    const ob = b.sortOrder != null ? b.sortOrder : 0;
    if (oa !== ob) return oa - ob;
    const ra = a.popularRank == null ? 999 : a.popularRank;
    const rb = b.popularRank == null ? 999 : b.popularRank;
    if (pa && pb && ra !== rb) return ra - rb;
    return String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
  });
}

/**
 * Splits the catalogue into sections.
 *
 * The catalogue list (GET /api/products) decides WHICH products exist — a
 * product it does not contain is never drawn, whatever a group says — while
 * the group listing decides the order products appear in inside their section.
 * A product no visible section holds (no group at all, or a group the admin
 * has hidden) lands in "أخرى" at the end, so nothing that this page showed
 * before grouping can disappear from it.
 *
 * @param {object[]} groups visible groups from GET /api/groups
 * @param {object[]} products the catalogue from GET /api/products
 * @returns {{ name: string, products: object[] }[]}
 */
function buildSections(groups, products) {
  const catalogue = new Map();
  for (const product of products) {
    if (product && product.id) catalogue.set(product.id, product);
  }

  const sectionsOut = [];
  const placed = new Set();

  for (const group of orderGroups(groups)) {
    const listed = Array.isArray(group && group.products) ? group.products : [];
    // Catalogue order wins only for products the catalogue does not list at
    // all; everything else keeps the order the group returned it in.
    const items = [];
    for (const item of listed) {
      if (!item || !item.id || placed.has(item.id) || !catalogue.has(item.id)) continue;
      placed.add(item.id);
      items.push(Object.assign({}, catalogue.get(item.id), { id: item.id }));
    }
    if (items.length) sectionsOut.push({ name: String(group.name || ""), products: items });
  }

  const others = products.filter(function (product) {
    return product && product.id && !placed.has(product.id);
  });
  // The catch-all section is not a name the admin typed, so it is marked
  // synthetic and named at render time — which is what lets "أخرى" become
  // "Other" when the visitor switches language.
  if (others.length) sectionsOut.push({ name: "", synthetic: true, products: others });

  return sectionsOut;
}

/** The heading text of a section, in the active language. */
function sectionName(section) {
  return section.synthetic ? t().otherSection : section.name;
}

/* ---- Pagination model ---- */

/** Rebuilds the page count from the flattened catalogue. Always at least one. */
function refreshPageCount() {
  pageCount = Math.max(1, Math.ceil(flat.length / PAGE_SIZE));
  if (page > pageCount) page = pageCount;
  if (page < 1) page = 1;
}

/** The items of one page: [{ product, section, positionInSection, sectionIndex }]. */
function itemsForPage(target) {
  const start = (target - 1) * PAGE_SIZE;
  return flat.slice(start, start + PAGE_SIZE);
}

/** The page a section starts on, so its index chip can link to it. */
function pageOfSection(sectionIndex) {
  const start = flat.findIndex(function (item) {
    return item.sectionIndex === sectionIndex;
  });
  if (start < 0) return 1;
  return Math.floor(start / PAGE_SIZE) + 1;
}

/**
 * Is this section on the given page? A section long enough to be cut by the
 * page size appears on more than one, and a chip should then stay where the
 * visitor already is instead of sending them to the page it started on.
 */
function sectionOnPage(sectionIndex, target) {
  return itemsForPage(target).some(function (item) {
    return item.sectionIndex === sectionIndex;
  });
}

/**
 * The catalogue's section order and product order flattened, so a page can be
 * cut out of it without losing which section a product belongs to.
 */
function flattenSections(list) {
  const out = [];
  list.forEach(function (section, sectionIndex) {
    section.products.forEach(function (product, positionInSection) {
      out.push({
        product: product,
        section: sectionName(section),
        sectionIndex: sectionIndex,
        positionInSection: positionInSection,
      });
    });
  });
  return out;
}

/* ---- Render ---- */

/** The anchor id of a section — stable across pages, so chips can target it. */
function sectionAnchorId(sectionIndex) {
  return "display-section-" + sectionIndex;
}

/** Replaces the grid's contents with a plain message box. */
function renderMessage(message) {
  if (!gridEl) return;
  gridEl.replaceChildren();
  const box = document.createElement("div");
  box.className = "state-box";
  const p = document.createElement("p");
  p.textContent = message;
  box.appendChild(p);
  gridEl.appendChild(box);
}

/**
 * Builds one card. Everything on it is text or an image: there is no button,
 * no form and no purchase link anywhere in the markup, and no description —
 * the card is a comparison unit, not a page.
 * @param {object} product a row of GET /api/products
 * @returns {HTMLElement}
 */
function createCard(product) {
  const s = t();
  const card = document.createElement("article");
  card.className = "product-card";
  card.dataset.productId = product.id;
  card.tabIndex = 0;
  card.setAttribute("role", "link");

  /* image (or the storefront's placeholder when the supplier has none) */
  const imageWrap = document.createElement("div");
  imageWrap.className = "product-image-wrap";
  if (product.imageUrl) {
    const img = document.createElement("img");
    img.className = "product-image";
    img.src = product.imageUrl;
    img.alt = product.name == null ? "" : String(product.name);
    img.loading = "lazy";
    imageWrap.appendChild(img);
  } else {
    const placeholder = document.createElement("div");
    placeholder.className = "product-image-placeholder";
    placeholder.setAttribute("aria-hidden", "true");
    placeholder.textContent = "📦";
    imageWrap.appendChild(placeholder);
  }
  card.appendChild(imageWrap);

  /* name only — the eSIM type field is no longer shown to customers */
  const top = document.createElement("div");
  top.className = "product-top";
  const name = document.createElement("h2");
  name.className = "product-name";
  name.textContent = product.name == null ? "" : String(product.name);
  top.appendChild(name);
  if (product.provider && product.provider.label) {
    const provider = document.createElement("span");
    provider.className = "product-provider";
    provider.textContent = product.provider.label;
    if (product.provider.name) provider.title = product.provider.name;
    top.appendChild(provider);
  }
  card.appendChild(top);

  /* price + stock, as text — the reason this card exists */
  const footer = document.createElement("div");
  footer.className = "product-footer";
  appendPrice(footer, product, "product-price");

  const state = stockState(product);
  const stock = document.createElement("span");
  // An on-request product reads as "checking": it is neither in stock nor
  // out of stock, so it must not wear the green "available" styling.
  stock.className = state.out ? "product-stock product-stock--out" : ((state.checking || state.request) ? "product-stock product-stock--checking" : "product-stock");
  stock.dataset.stock = state.out ? "0" : ((state.checking || state.request) ? "checking" : "available");
  stock.textContent = state.text;
  stock.setAttribute("aria-label", s.stockLeft + ": " + state.text);
  footer.appendChild(stock);
  card.appendChild(footer);

  /* The whole card opens the read-only detail page — the same behaviour the
     catalogue grid always had. It is not a control: nothing inside the card
     can start a purchase. */
  const href = DETAIL_PAGE + "?id=" + encodeURIComponent(product.id);
  card.setAttribute("aria-label", product.name == null ? "" : String(product.name));
  card.addEventListener("click", function () {
    window.location.href = href;
  });
  card.addEventListener("keydown", function (event) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      window.location.href = href;
    }
  });

  return card;
}

/** The section heading: name, product count and the section's from-price. */
function createSectionTitle(section, sectionIndex, continued) {
  const s = t();
  const title = document.createElement("h2");
  title.className = "display-section__title";
  title.textContent = sectionName(section);
  title.id = sectionAnchorId(sectionIndex);

  const count = document.createElement("span");
  count.className = "display-section__count";
  count.textContent = String(section.products.length);
  title.appendChild(count);

  const low = cheapest(section.products);
  if (low) {
    const price = document.createElement("span");
    price.className = "display-section__price";
    price.textContent = fill(s.priceFrom, { price: formatPrice(low) });
    title.appendChild(price);
  }

  if (continued) {
    const more = document.createElement("span");
    more.className = "display-section__continued";
    more.textContent = s.continued;
    title.appendChild(more);
  }

  return title;
}

/**
 * Builds the headings and grids of the current page. A section keeps its
 * heading in the page it appears in; when it spans two pages the second part
 * is marked as a continuation instead of looking like a repeated section.
 */
function renderSections() {
  if (!gridEl) return;
  if (!flat.length) {
    renderMessage(t().empty);
    return;
  }

  gridEl.replaceChildren();

  const items = itemsForPage(page);
  let current = null; // { sectionIndex, grid }

  for (const item of items) {
    if (!current || current.sectionIndex !== item.sectionIndex) {
      const sectionEl = document.createElement("section");
      sectionEl.className = "display-section";
      sectionEl.dataset.section = item.section;
      sectionEl.appendChild(
        createSectionTitle(sections[item.sectionIndex], item.sectionIndex, item.positionInSection > 0),
      );

      const grid = document.createElement("div");
      grid.className = "products";
      grid.dataset.sectionGrid = item.section;
      sectionEl.appendChild(grid);
      gridEl.appendChild(sectionEl);

      current = { sectionIndex: item.sectionIndex, grid: grid };
    }
    current.grid.appendChild(createCard(item.product));
  }
}

/**
 * Builds the section index. Each chip is a link to its section: an in-page
 * anchor when that section is on the page being read, and a link carrying
 * `?page=N` when it lives on another page — so the whole catalogue stays
 * reachable without pretending to fit on one page.
 */
function renderFilters() {
  if (!filtersEl) return;
  filtersEl.replaceChildren();
  // A single section needs no chooser; the bar appears only when it can do
  // something (two or more sections).
  if (sections.length < 2) return;

  filtersEl.setAttribute("aria-label", t().sectionsLabel);
  sections.forEach(function (section, sectionIndex) {
    const here = sectionOnPage(sectionIndex, page);
    const targetPage = pageOfSection(sectionIndex);
    const chip = document.createElement("a");
    chip.className = here ? "display-chip display-chip--current" : "display-chip";
    chip.setAttribute(
      "href",
      (here ? "" : "?page=" + targetPage) + "#" + sectionAnchorId(sectionIndex),
    );
    chip.textContent = sectionName(section);
    filtersEl.appendChild(chip);
  });
}

/**
 * Builds the page bar. It stays hidden while the catalogue fits on one page:
 * a "next" button that cannot go anywhere is noise.
 */
function renderPagination() {
  const s = t();
  if (!paginationEl) return;

  if (pageCount <= 1) {
    paginationEl.hidden = true;
    if (statusEl) statusEl.textContent = "";
    return;
  }

  paginationEl.hidden = false;
  paginationEl.setAttribute("aria-label", s.pageBarLabel);

  if (prevBtn) {
    prevBtn.textContent = s.previous;
    prevBtn.disabled = page <= 1;
  }
  if (nextBtn) {
    nextBtn.textContent = s.next;
    nextBtn.disabled = page >= pageCount;
  }
  if (statusEl) {
    const from = (page - 1) * PAGE_SIZE + 1;
    const to = Math.min(page * PAGE_SIZE, flat.length);
    statusEl.textContent =
      fill(s.pageOf, { page: page, pages: pageCount }) + " · " +
      fill(s.pageRange, { from: from, to: to, total: flat.length });
  }
}

/** Renders the section index, the current page of sections and the page bar. */
function renderCatalogue() {
  renderFilters();
  renderSections();
  renderPagination();
}

/* ---- Page navigation ---- */

/**
 * Moves to another page: re-renders, scrolls the catalogue back to the top and
 * keeps the URL shareable. Every step is guarded — the page works even when
 * history or scrolling is unavailable (and the unit tests run without them).
 */
function goToPage(target) {
  const next = Math.min(Math.max(1, target), pageCount);
  if (next === page) return;
  page = next;
  renderCatalogue();

  if (typeof window.scrollTo === "function") window.scrollTo(0, 0);

  const history = window.history;
  if (history && typeof history.replaceState === "function") {
    const path = (window.location && window.location.pathname) || "/";
    history.replaceState(null, "", page === 1 ? path : path + "?page=" + page);
  }
}

/**
 * Honours a `#display-section-N` anchor once the sections exist.
 *
 * A chapter index chip that points at another page arrives as
 * `?page=2#display-section-2`: the browser looks for that anchor while the
 * document is still empty, finds nothing, and gives up. Re-applying it after
 * the render is what makes the chip land on the section it names instead of at
 * the top of a page the visitor has to search through.
 */
function scrollToHash() {
  const hash = window.location && window.location.hash;
  if (!hash || hash.length < 2) return;
  const target = document.getElementById(hash.slice(1));
  if (target && typeof target.scrollIntoView === "function") {
    target.scrollIntoView({ block: "start" });
  }
}

/** The page the visitor asked for in the URL, clamped to the catalogue size. */
function requestedPage() {
  try {
    const raw = new URLSearchParams(window.location.search || "").get("page");
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  } catch {
    return 1;
  }
}

/* ---- Load ---- */

/** Fetches and parses a public JSON endpoint; throws on anything else. */
async function fetchJson(url) {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

async function loadCatalogue() {
  if (!gridEl) return;
  applyChrome();
  try {
    // Sections decorate the catalogue: a failed group listing (HTTP error,
    // offline, malformed body) demotes the page to one "أخرى" section instead
    // of losing every product. The catalogue request itself is not optional.
    const groupsPromise = fetchJson(GROUPS_ENDPOINT).catch(function () { return null; });
    const productsJson = await fetchJson(PRODUCTS_ENDPOINT);
    const products = productsJson && Array.isArray(productsJson.products) ? productsJson.products : [];

    const groupsJson = await groupsPromise;
    const groups = groupsJson && Array.isArray(groupsJson.groups) ? groupsJson.groups : [];

    sections = buildSections(groups, products);
    flat = flattenSections(sections);
    page = requestedPage();
    refreshPageCount();
    loaded = true;
    renderCatalogue();
    scrollToHash();
  } catch (error) {
    console.error("display catalogue load failed:", error);
    if (filtersEl) filtersEl.replaceChildren();
    if (paginationEl) paginationEl.hidden = true;
    renderMessage(t().error);
  }
}

if (toggleEl) toggleEl.addEventListener("click", toggleLanguage);
if (prevBtn) prevBtn.addEventListener("click", function () { goToPage(page - 1); });
if (nextBtn) nextBtn.addEventListener("click", function () { goToPage(page + 1); });

loadCatalogue();
