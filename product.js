"use strict";

/* ==========================================================================
   fluxo.store — product detail page script
   public/product.js

   Reads ?id= from the URL, fetches GET /api/products/:id,
   renders the detail card, and adds the support contact buttons
   (WhatsApp and/or Telegram) from GET /api/support.
   All dynamic content via textContent — never innerHTML.
   ========================================================================== */

const STRINGS = {
  ar: {
    back:        "العودة",
    footer:      "جميع الأسعار بالريال العماني. الطلب والتنسيق عبر واتساب.",
    footerDisplay: "جميع الأسعار بالريال العماني. نسخة عرض للقراءة فقط.",
    priceLabel:  "السعر",
    whatsapp:    "تواصل عبر واتساب",
    enquire:     "استفسار",
    outEnquire:  "غير متوفر — استفسار",
    waNote:      "اضغط الزر ليفتح واتساب، ونرد عليك في أقرب وقت ممكن",
    telegram:    "تواصل عبر تلغرام",
    noContact:   "للاستفسار تواصل معنا.",
    stockLeft:   "الكمية المتبقية",
    outOfStock:  "نفذت الكمية",
    available:   "متوفر",
    notFound:    "المنتج غير موجود.",
    error:       "تعذّر تحميل تفاصيل المنتج.",
    retry:       "إعادة المحاولة",
    langLabel:   "English",
    htmlLang:    "ar",
    dir:         "rtl",
    priceLocale: "ar-SA",
    navAbout:    "من نحن",
    navContact:  "تواصل معنا",
    navReturns:  "سياسة الاسترجاع",
    navTerms:    "شروط الاستخدام",
    navPrivacy:  "سياسة الخصوصية",
  },
  en: {
    back:        "Back",
    footer:      "All prices are in Omani Rial (OMR). Orders are arranged over WhatsApp.",
    footerDisplay: "All prices are in Omani Rial (OMR). Read-only showcase.",
    priceLabel:  "Price",
    whatsapp:    "Contact via WhatsApp",
    enquire:     "Enquire",
    outEnquire:  "Out of stock — enquire",
    waNote:      "Tap the button to open WhatsApp — we reply as soon as we can.",
    telegram:    "Contact via Telegram",
    noContact:   "Contact us for enquiries.",
    stockLeft:   "Left in stock",
    outOfStock:  "Out of stock",
    available:   "Available",
    notFound:    "Product not found.",
    error:       "Could not load product details.",
    retry:       "Retry",
    langLabel:   "العربية",
    htmlLang:    "en",
    dir:         "ltr",
    priceLocale: "en-US",
    navAbout:    "About us",
    navContact:  "Contact us",
    navReturns:  "Refund policy",
    navTerms:    "Terms of use",
    navPrivacy:  "Privacy policy",
  },
};

const LANG_STORAGE = "fluxo_lang";

/* The stored language, defaulting to Arabic. The read is guarded like
 * theme.js: a blocked storage must not kill the whole detail script. */
let lang = "ar";
try {
  lang = localStorage.getItem(LANG_STORAGE) || "ar";
} catch {
  lang = "ar";
}

/* The stored buyer email, if any. Guarded like the language above: the
 * reads in init() and selectVariant() sit inside try blocks whose catch
 * would otherwise turn a blocked storage into a failed page / failed
 * variant switch, so a throw here must read as "no email", not as an
 * error. (P-06 covers every storage access, not just the language ones.) */
function readStoredEmail() {
  try {
    return localStorage.getItem("customerEmail") || "";
  } catch {
    return "";
  }
}
let productData = null;
/* The variant currently displayed: the URL product at first, another
 * sibling after a pill click. renderDetail always renders this one, so a
 * language switch never resets the buyer's selection. */
let shownProduct = null;
// Which deployment role served this page. The primary store ("all") takes
// payments; the read-only showcase ("display") does not, so its footer must
// not advertise a payment method it cannot offer. "all" is the safe default:
// it is what the primary store says today, and a failed lookup leaves the
// page exactly as it was.
let serviceRole = "all";
// Support channels from GET /api/support (feature F4); null until loaded.
let supportData = null;

const mainEl    = document.getElementById("main-content");
const toggleEl  = document.getElementById("lang-toggle");
const footerEl  = document.getElementById("footer-text");
const backLabel = document.getElementById("back-label");

/* ---- Restriction alert ---- */

function showRestrictionMessage(reason) {
  mainEl.replaceChildren();
  const alert = document.createElement("div");
  alert.className = "restriction-alert";
  alert.setAttribute("role", "alert");
  alert.textContent = reason;
  mainEl.appendChild(alert);
}

/**
 * Asks GET /api/site which service role answered. Never throws and never blocks
 * the page: the caller re-applies the footer once it resolves.
 */
async function loadServiceRole() {
  try {
    const res = await fetch("/api/site", { headers: { accept: "application/json" } });
    if (!res.ok) return;
    const data = await res.json();
    if (data && (data.serviceRole === "all" || data.serviceRole === "display")) {
      serviceRole = data.serviceRole;
    }
  } catch {
    // Keep the default role; the page stays fully usable either way.
  }
}

/** Footer line for the active role (the display instance takes no payments). */
function footerText() {
  const s = STRINGS[lang];
  return serviceRole === "display" ? s.footerDisplay : s.footer;
}

/* ---- Language ---- */
function applyStrings() {
  const s = STRINGS[lang];
  document.documentElement.lang = s.htmlLang;
  document.documentElement.dir  = s.dir;
  toggleEl.textContent  = s.langLabel;
  footerEl.textContent  = footerText();
  if (backLabel) backLabel.textContent = s.back;
  for (const [id, key] of [["nav-about","navAbout"],["nav-contact","navContact"],["nav-returns","navReturns"],["nav-terms","navTerms"],["nav-privacy","navPrivacy"]]) {
    const el = document.getElementById(id);
    if (el) el.textContent = s[key];
  }
  if (shownProduct) renderDetail(shownProduct);
  // The theme button's accessible label follows the page language.
  if (typeof window.Event === "function") window.dispatchEvent(new window.Event("fluxo:language"));
}

function toggleLanguage() {
  lang = lang === "ar" ? "en" : "ar";
  try {
    localStorage.setItem(LANG_STORAGE, lang);
  } catch {
    // Storage unavailable: the page still switches, it just will not remember.
  }
  applyStrings();
}

/* ---- Price ----
 * Omani Rial only. The server already sends the exact amount and its text in
 * product.money, so this page never converts anything; the fallback keeps a
 * half-deployed cache readable. */
/** True when the product has a real price to show. The server is the
 * authority: money.amount null means "no price" (money.js, ND-P4); an
 * explicit 0 is a real free product, not "no price". Without a money
 * object (older cached response) fall back to priceCents. */
function hasPrice(product) {
  if (!product) return false;
  if (product.money) return typeof product.money.amount === "number";
  return typeof product.priceCents === "number" && Number.isFinite(product.priceCents) && product.priceCents >= 0;
}

/** Price digits, or null when the product has no price — never invent 0. */
function amountText(product) {
  if (product && product.money && typeof product.money.amount === "number") {
    return String(product.money.amount);
  }
  if (product && product.money) return null; // server says: no price
  const cents = product && typeof product.priceCents === "number" ? product.priceCents : null;
  if (cents === null || !Number.isFinite(cents) || cents < 0) return null;
  return String(Math.round(((cents / 100) * 0.3845) * 1000) / 1000);
}

function formatPriceText(product) {
  if (product && product.money && typeof product.money.formatted === "string") {
    return product.money.formatted;
  }
  const amount = amountText(product);
  return amount === null ? null : amount + " ريال عماني";
}

/** Number + official Omani Rial SVG (U+20C4 font support is still limited). */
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
    amountEl.textContent = "استفسار";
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

/** True when the product is bought only after a manual availability check. */
function isOnRequest(product) {
  return Boolean(product) && product.fulfillmentMode === "on_request";
}

/**
 * True when the detail page may send an order message (same readiness rule
 * as the storefront card in store.js: on-request, or in stock with known
 * availability). An out-of-stock or unknown-availability product only gets
 * an enquiry message, never an order with a price the seller cannot honour.
 * Mirrors the stock row in renderDetail: stock 0 still counts as available
 * when inStock is true, and a null stock with inStock true is available too.
 */
function isOrderable(product) {
  if (!product) return false;
  if (!hasPrice(product)) return false; // no price: enquiry, never an order
  if (isOnRequest(product)) return true;
  if (product.unlimited === true) return true;
  if (product.inStock === false) return false;
  if (product.stock == null) return product.inStock === true;
  const n = Number(product.stock);
  if (Number.isFinite(n) && n > 0) return true;
  if (n === 0) return product.inStock === true;
  return false;
}

/* ---- Badge ---- */
/* ---- WhatsApp SVG icon ---- */
function waIcon() {
  const ns  = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d",
    "M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15" +
    "-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463" +
    "-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606." +
    "134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025" +
    "-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008" +
    "-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0" +
    " 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262" +
    ".489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413" +
    ".248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"
  );
  const path2 = document.createElementNS(ns, "path");
  path2.setAttribute("d",
    "M12 0C5.373 0 0 5.373 0 12c0 2.123.554 4.116 1.524 5.845L0 24l6.336-1.501" +
    "A11.94 11.94 0 0012 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 21.818a9.818" +
    " 9.818 0 01-5.012-1.374l-.36-.214-3.733.884.938-3.622-.234-.373A9.818 9.818" +
    " 0 1112 21.818z"
  );
  svg.appendChild(path);
  svg.appendChild(path2);
  return svg;
}

/* ---- Telegram SVG icon ---- */
function tgIcon() {
  const ns  = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d",
    "M11.944 0A12 12 0 000 12a12 12 0 0012 12 12 12 0 0012-12A12 12 0 0012 0a12 12 0 00-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 01.171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"
  );
  svg.appendChild(path);
  return svg;
}

/* ---- Description helpers (feature F1) ---------------------------------- */

/**
 * Extracts the 11-character YouTube video ID from a stored video URL
 * (canonical watch URL, shorts/embed/live, or youtu.be). Returns null when
 * there is no video, so the caller falls back to the written description.
 * The watch URL is built from the ID alone, never from the raw stored
 * string, so a non-YouTube URL can never become the link href.
 */
function youtubeVideoId(url) {
  if (typeof url !== "string") return null;
  const m = url.match(/(?:youtube\.com\/(?:watch\?[^#]*v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

/* A video can arrive either through the dedicated youtubeUrl field (admin
   form) or inside the written description, where an older editor pasted the
   full <iframe> embed code or the watch URL. Descriptions are rendered with
   textContent so those strings used to appear as text and never played. We
   collect the video IDs, strip the embed code/URLs from the visible text, and
   keep the remaining description. Only YouTube IDs are accepted. */
const MAX_DESCRIPTION_VIDEOS = 3;
const DESCRIPTION_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const DESCRIPTION_VIDEO_URL_RE = /(?:https?:\/\/)?(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?(?:[^#\s<>]*?&)?v=|shorts\/|embed\/|live\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[?&#][^\s<>]*)?/gi;

function rememberDescriptionVideo(value, ids) {
  const raw = String(value == null ? "" : value).replace(/&amp;/gi, "&").trim();
  if (!raw || ids.length >= MAX_DESCRIPTION_VIDEOS) return;
  if (DESCRIPTION_VIDEO_ID_RE.test(raw)) {
    if (!ids.includes(raw)) ids.push(raw);
    return;
  }
  raw.replace(DESCRIPTION_VIDEO_URL_RE, function (match, id) {
    if (ids.length < MAX_DESCRIPTION_VIDEOS && !ids.includes(id)) ids.push(id);
    return match;
  });
}

function splitDescriptionMedia(rawDesc) {
  const ids = [];
  let text = String(rawDesc == null ? "" : rawDesc);

  /* Pull the URL out of a pasted iframe before removing the element. */
  text = text.replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, function (tag) {
    const src = tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    if (src) rememberDescriptionVideo(src[1], ids);
    return " ";
  });
  text = text.replace(/<iframe\b[^>]*>/gi, function (tag) {
    const src = tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    if (src) rememberDescriptionVideo(src[1], ids);
    return " ";
  });

  /* No arbitrary video/object/embed element is ever kept. */
  text = text.replace(/<(video|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  text = text.replace(/<(video|object|embed)\b[^>]*\/?>/gi, " ");
  text = text.replace(/<\/(?:iframe|video|object|embed)>/gi, " ");

  /* A bare YouTube link is media too: show the player, not the URL. */
  text = text.replace(DESCRIPTION_VIDEO_URL_RE, function (match, id) {
    if (ids.length < MAX_DESCRIPTION_VIDEOS && !ids.includes(id)) ids.push(id);
    return " ";
  });

  text = text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { text: text, ids: ids };
}

/** Digits-only WhatsApp number, or null when there is none (same as store.js). */
function normaliseNumber(raw) {
  if (typeof raw !== "string") return null;
  const digits = raw.replace(/[^\d]/g, "");
  return digits.length >= 7 ? digits : null;
}

/* ---- Support actions (feature F4) -------------------------------------- */

/**
 * Appends the contact area to the detail card: a big WhatsApp button and/or
 * a Telegram button, taken from GET /api/support. When no channel is
 * configured, a plain note is shown instead.
 */
function renderSupportActions(card, product) {
  const s = STRINGS[lang];
  // The API answers either { whatsapp, telegram } or { support: {...} };
  // the storefront already accepts both, this page used to read only the
  // flat shape. The number is normalised exactly like the storefront's
  // (digits only), so a stored "+968 12-34" still makes a working link.
  const rawSupport = supportData || {};
  const support = rawSupport.support || rawSupport;
  const whatsapp = normaliseNumber(support.whatsapp);

  if (whatsapp || support.telegram) {
    const actions = document.createElement("div");
    actions.className = "pd-support-actions";

    if (whatsapp) {
      const onRequest = isOnRequest(product);
      // An available product orders like its storefront card does (with its
      // price); only an out-of-stock or unknown-availability product
      // enquiries. Before this, every non-on-request product enquired —
      // even an in-stock one — so the seller got no price at all.
      const orderable = isOrderable(product);
      // Provider (bot) name, bare and in English, appended to every product
      // WhatsApp message — no label, no "اسم المزود هو".
      const providerSuffix = product.provider && product.provider.name
        ? " — " + product.provider.name
        : "";
      const msg = encodeURIComponent(
        orderable
          ? (lang === "ar"
            ? `مرحباً، أريد طلب: ${product.name} — ${formatPriceText(product)}${onRequest ? " (عند الطلب)" : ""}${providerSuffix}`
            : `Hello, I'd like to order: ${product.name} — ${formatPriceText(product)}${onRequest ? " (on request)" : ""}${providerSuffix}`)
          : (lang === "ar"
            ? `مرحباً، أريد الاستفسار عن منتج: ${product.name}${providerSuffix}`
            : `Hello, I'd like to enquire about: ${product.name}${providerSuffix}`)
      );
      const btn = document.createElement("a");
      btn.className = "btn-whatsapp";
      btn.href = `https://wa.me/${whatsapp}?text=${msg}`;
      btn.target = "_blank";
      btn.rel = "noopener noreferrer";
      btn.appendChild(waIcon());
      const btnText = document.createElement("span");
      // The label matches the storefront card for the same product: an
      // orderable product orders, a no-price product enquires, and a
      // priced but unavailable product says so. The message itself is
      // unchanged (enquiry without a price for no-price products).
      btnText.textContent = orderable
        ? (lang === "ar" ? "اطلب عبر واتساب" : "Order via WhatsApp")
        : (hasPrice(product) ? s.outEnquire : s.enquire);
      btn.appendChild(btnText);
      actions.appendChild(btn);
    }

    if (support.telegram) {
      const btn = document.createElement("a");
      btn.className = "btn-telegram";
      btn.href = support.telegram;
      btn.target = "_blank";
      btn.rel = "noopener noreferrer";
      btn.appendChild(tgIcon());
      const btnText = document.createElement("span");
      btnText.textContent = s.telegram;
      btn.appendChild(btnText);
      actions.appendChild(btn);
    }

    card.appendChild(actions);

    const note = document.createElement("p");
    note.className = "pd-note";
    note.textContent = whatsapp ? s.waNote : "";
    card.appendChild(note);
  } else {
    const note = document.createElement("p");
    note.className = "pd-note";
    note.textContent = s.noContact;
    card.appendChild(note);
  }
}

/**
 * Stock text + class for a product (or a live-stock payload — same shape).
 * One function for the initial render and the live-stock refresh, which
 * used to be two copies of the same decision (~30 lines each). The dead
 * inline `style:` strings the copies carried were never assigned to any
 * element — the classes below carry the colours (see product.css) — so
 * they are gone, not moved. The on-request branch stays at the first
 * call site, exactly as before (the live refresh never sees it: the
 * fetch below is skipped for on-request products).
 */
function stockDisplayInfo(value, s) {
  // A counted stock wins over the unlimited flag: the card chip shows the
  // number ("31 متبقي") whenever the payload carries one, so the detail
  // must show the same number instead of the word "متوفر". Unlimited only
  // falls back to the word when there is no number to show.
  if (value.stock != null && Number(value.stock) > 0) return { text: String(value.stock), cls: "pd-stock pd-stock--in" };
  if (value.unlimited === true) return { text: s.available, cls: "pd-stock pd-stock--in" };
  if (value.inStock === false) return { text: s.outOfStock, cls: "pd-stock pd-stock--out" };
  if (value.stock == null) {
    if (value.inStock === true) return { text: s.available, cls: "pd-stock pd-stock--in" };
    return { text: "جارٍ التحقق…", cls: "pd-stock pd-stock--checking" };
  }
  if (Number(value.stock) > 0) return { text: String(value.stock), cls: "pd-stock pd-stock--in" };
  if (Number(value.stock) === 0 && value.inStock === true) return { text: s.available, cls: "pd-stock pd-stock--in" };
  return { text: s.outOfStock, cls: "pd-stock pd-stock--out" };
}

/**
 * Machine-readable stock state for [data-stock]: a counted stock reports
 * its own number, out-of-stock reports "0", on-request / unknown report
 * "checking", everything else available reports "available". Derived from
 * the stock value and the display class — never from the localised text,
 * which made a number ("31") fall through to "checking".
 */
function stockDataset(sd, value) {
  if (sd && typeof sd.cls === "string" && sd.cls.indexOf("pd-stock--request") !== -1) return "checking";
  if (value && value.inStock === false) return "0";
  if (value && value.stock != null && Number(value.stock) > 0) return String(Number(value.stock));
  if (sd && typeof sd.cls === "string" && sd.cls.indexOf("pd-stock--out") !== -1) return "0";
  if (sd && typeof sd.cls === "string" && sd.cls.indexOf("pd-stock--in") !== -1) return "available";
  return "checking";
}

/* ---- Variants (same grouping as the storefront card in store.js) ---- */
/* The detail page shows the same duration + provider pills as the listing
 * card, so a buyer can switch to 12 months or another provider without
 * going back to the listing. The grouping logic is identical to store.js
 * (duration token only; token amounts, plan tiers and warranty flags are
 * never stripped; the three No-Card phrasings unified; emoji/brackets
 * normalised) — the UI harness checks the detail page's pills against the
 * listing card's pills for the same product, so the two must stay in sync.
 * One deliberate difference: variantCompare ranks by isOrderable (the
 * detail page's readiness rule) instead of store.js's three-way rank —
 * only pill ordering for on-request variants can differ, never the set. */
const DURATION_PATTERNS = [
  { re: /\b(\d+)\s*Months?\b/gi, kind: "months" },
  { re: /\b(\d+)\s*Years?\b/gi, kind: "years" },
  { re: /\b(\d+)\s*Days?\b/gi, kind: "days" },
  { re: /\b30\s*[Dd]\b/g, kind: "days", number: 30 },
  { re: /\b(1|3|6|12)\s*[Mm]\b(?!\s*(?:Token|Credit|Credits|توكن))/g, kind: "months" },
  { re: /(\d+)\s*(يوم|أيام|ايام|شهر|أشهر|اشهر|سنة|سنوات|سنه)(?![\u0600-\u06FF])/g, kind: "arabic" },
];

function parenSpans(name) {
  const spans = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < name.length; i++) {
    if (name[i] === "(") {
      if (depth === 0) start = i;
      depth++;
    } else if (name[i] === ")") {
      depth--;
      if (depth === 0 && start >= 0) {
        spans.push([start, i]);
        start = -1;
      }
    }
  }
  return spans;
}

function inSpans(spans, pos) {
  return spans.some(function (span) { return pos >= span[0] && pos <= span[1]; });
}

/** First duration token in the name, or null when the name states none. */
function findDuration(name) {
  const spans = parenSpans(name);
  for (let p = 0; p < DURATION_PATTERNS.length; p++) {
    const pattern = DURATION_PATTERNS[p];
    pattern.re.lastIndex = 0;
    let match;
    while ((match = pattern.re.exec(name)) !== null) {
      const after = name.slice(match.index + match[0].length, match.index + match[0].length + 14);
      if (!inSpans(spans, match.index) &&
          !/^\s*(?:-|–|—)?\s*(?:Warranty|Warrnaty)\b/i.test(after)) {
        return { index: match.index, length: match[0].length, pattern: pattern, match: match };
      }
      if (match[0].length === 0) break;
    }
  }
  return null;
}

function arabicPlural(n, one, two, few, many) {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return n + " " + few;
  return n + " " + many;
}

/** Arabic pill label for a found duration token. */
function durationLabel(found) {
  if (!found) return null;
  const pattern = found.pattern;
  if (pattern.kind === "arabic") return found.match[0].trim();
  const n = pattern.number !== undefined ? pattern.number : parseInt(found.match[1], 10);
  if (pattern.kind === "months") return arabicPlural(n, "شهر واحد", "شهران", "أشهر", "شهرًا");
  if (pattern.kind === "years") return arabicPlural(n, "سنة واحدة", "سنتان", "سنوات", "سنة");
  return arabicPlural(n, "يوم واحد", "يومان", "أيام", "يومًا");
}

/** { base, label }: base name with the duration token removed, and the
 * Arabic duration label for the pill (null when the name states none). */
function splitDuration(name) {
  const text = typeof name === "string" ? name : "";
  const found = findDuration(text);
  if (!found) return { base: text.trim(), label: null };
  const rest = text.slice(0, found.index) + text.slice(found.index + found.length);
  const parts = rest.split(" - ").map(function (part) { return part.trim(); }).filter(Boolean);
  let base = parts.join(" - ").replace(/\s{2,}/g, " ").replace(/\(\s*\)/g, "").replace(/\s{2,}/g, " ").trim();
  base = base.replace(/^[-–—\s]+|[-–—\s]+$/g, "").trim();
  // Collapse empty pipe segments left when the removed token sat between
  // pipes ("A | 12M | B" -> "A | B", not "A | | B"); also trim a pipe
  // left dangling at either end.
  base = base.replace(/\|\s*\|/g, "|").replace(/^\s*\|\s*|\s*\|\s*$/g, "").replace(/\s{2,}/g, " ").trim();
  return { base: base, label: durationLabel(found) };
}

const EDGE_SYMBOL = /[\p{Extended_Pictographic}\uFE0F\u200D\u{1F1E6}-\u{1F1FF}★☆✦✧]/u;
function stripEdgeSymbols(text) {
  const chars = Array.from(String(text || "").trim());
  let start = 0;
  let end = chars.length;
  while (start < end && EDGE_SYMBOL.test(chars[start])) start++;
  while (end > start && EDGE_SYMBOL.test(chars[end - 1])) end--;
  return chars.slice(start, end).join("").trim();
}
function groupingKey(base) {
  let s = String(base || "");
  s = s.replace(/\[/g, "(").replace(/\]/g, ")");
  s = s.replace(/\(\s*no\s+card\s+(?:needed|required)\s*\)/gi, "(No Card)");
  s = stripEdgeSymbols(s);
  s = s.replace(/\s*\(\s*/g, " (").replace(/\s*\)\s*/g, ") ");
  s = s.replace(/\s*[-–—―]\s*/g, " ");
  s = s.replace(/\s{2,}/g, " ").trim();
  return s.toLowerCase();
}

/** Same-section products grouped by normalised base name. */
function groupVariants(products) {
  const byKey = new Map();
  const keys = [];
  products.forEach(function (product, index) {
    const info = splitDuration(product.name || "");
    const key = groupingKey(info.base);
    if (!byKey.has(key)) {
      byKey.set(key, { base: info.base, items: [] });
      keys.push(key);
    }
    byKey.get(key).items.push({ product: product, label: info.label, index: index });
  });
  return keys.map(function (key) { return byKey.get(key); });
}

/** OMR sort key: cheapest first, unknown prices last (as in store.js). */
function priceValue(product) {
  if (product && product.money && Number.isFinite(product.money.amount)) {
    return product.money.amount;
  }
  const cents = Number(product && product.priceCents);
  return Number.isFinite(cents) ? (cents / 100) * 0.3845 : Number.POSITIVE_INFINITY;
}

/** Orderable first, then cheapest; stable. */
function variantCompare(a, b) {
  const rankA = isOrderable(a.product) ? 0 : 1;
  const rankB = isOrderable(b.product) ? 0 : 1;
  if (rankA !== rankB) return rankA - rankB;
  const priceDiff = priceValue(a.product) - priceValue(b.product);
  if (priceDiff !== 0) return priceDiff;
  return a.index - b.index;
}

/** Provider rows for one duration, cheapest orderable first, one row per
 * provider — identical duplicate listings collapse to their best row. */
function providerOptions(items) {
  const byProvider = new Map();
  items.forEach(function (item) {
    const name = (item.product.provider && item.product.provider.name) || "";
    const key = name.toLowerCase();
    const existing = byProvider.get(key);
    if (!existing || variantCompare(item, existing) < 0) byProvider.set(key, item);
  });
  const list = Array.from(byProvider.values());
  list.sort(variantCompare);
  return list;
}

/** Duration options for a variant group, cheapest duration first. */
function durationOptions(items) {
  const byLabel = new Map();
  items.forEach(function (item) {
    const key = item.label === null ? "" : item.label;
    if (!byLabel.has(key)) byLabel.set(key, { label: item.label, items: [] });
    byLabel.get(key).items.push(item);
  });
  const list = Array.from(byLabel.values());
  list.sort(function (a, b) {
    const cheapestA = a.items.slice().sort(variantCompare)[0];
    const cheapestB = b.items.slice().sort(variantCompare)[0];
    return variantCompare(cheapestA, cheapestB);
  });
  return list;
}

/* Sibling variants of the product on this page (same base product, other
 * durations or providers), or null when it has no siblings. Filled by
 * loadVariants before the first render. */
let variantGroup = null;
/* Full product payloads by id (the URL product plus any variant the buyer
 * selects), so a switch never renders from the thinner groups payload. */
const variantCache = new Map();
/* Render sequence: a live-stock reply for an older selection must not
 * overwrite the stock row of the current one. */
let renderSeq = 0;
/* Selection sequence: a slower variant fetch must not overwrite a newer
 * selection the buyer already made. */
let selectSeq = 0;

/**
 * Finds the sibling variants of one product: the section that contains it,
 * grouped by the same normalised base name the storefront uses. Never
 * throws and never blocks the page — a failure just means no pills.
 */
async function loadVariants(product) {
  variantGroup = null;
  if (!product || !product.id) return;
  try {
    const res = await fetch("/api/groups", { headers: { accept: "application/json" } });
    if (!res.ok) return;
    const data = await res.json();
    const list = data && Array.isArray(data.groups) ? data.groups : [];
    // Union the variant groups across ALL groups containing the product.
    // (Today every product sits in exactly one group, so this changes
    // nothing yet — but the first-holder-only lookup would silently drop
    // siblings the moment the admin places a product in two sections.)
    const holders = list.filter(function (g) {
      return (g.products || []).some(function (p) { return p.id === product.id; });
    });
    if (!holders.length) return;
    const pooled = [];
    holders.forEach(function (g) {
      (g.products || []).forEach(function (p) {
        if (!pooled.some(function (q) { return q.id === p.id; })) pooled.push(p);
      });
    });
    const key = groupingKey(splitDuration(product.name || "").base);
    const match = groupVariants(pooled)
      .find(function (g) { return groupingKey(g.base) === key; });
    if (match && match.items.length > 1) variantGroup = match;
  } catch (e) {
    variantGroup = null;
  }
}

/** Switches the detail view to another variant of the same base product. */
async function selectVariant(id) {
  if (!id || !shownProduct || id === shownProduct.id) return;
  const my = ++selectSeq;
  let next = variantCache.get(id);
  if (!next) {
    try {
      const email = readStoredEmail();
      const qs = email ? `?email=${encodeURIComponent(email)}` : "";
      const res = await fetch(`/api/products/${encodeURIComponent(id)}${qs}`, {
        headers: { accept: "application/json" },
      });
      if (!res.ok) return;
      const data = await res.json();
      next = data.product;
      if (!next) return;
      variantCache.set(id, next);
    } catch (e) {
      return;
    }
  }
  if (my !== selectSeq) return;
  shownProduct = next;
  renderDetail(shownProduct);
}

/**
 * Duration + provider pills for the product's sibling variants, identical
 * in behaviour to the listing card. The page opens on the product the URL
 * names (the listing already links to the cheapest available variant by
 * default); a pill click switches the whole card — name, price, stock,
 * image, description and WhatsApp message — to the chosen variant, and
 * the message still ends with the selected provider's name. A product
 * with no siblings gets no pills at all, exactly as before.
 */
function renderVariantSelectors(card, product) {
  if (!variantGroup || variantGroup.items.length < 2) return;
  const items = variantGroup.items;
  const durations = durationOptions(items);
  const currentLabel = (function () {
    const info = splitDuration(product.name || "");
    return info.label === null ? "" : info.label;
  })();
  const currentProvider = (product.provider && product.provider.name) || "";

  function itemsFor(label) {
    return items.filter(function (item) {
      return (item.label === null ? "" : item.label) === label;
    });
  }

  // Duration pills (only when the group spans more than one duration).
  if (durations.length > 1) {
    const durationRow = document.createElement("div");
    durationRow.className = "pd-variant-row";
    durationRow.setAttribute("role", "group");
    durationRow.setAttribute("aria-label", "المدة");
    durations.forEach(function (option) {
      const key = option.label === null ? "" : option.label;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "pd-pill";
      button.textContent = option.label === null ? "بلا مدة" : option.label;
      button.setAttribute("aria-pressed", key === currentLabel ? "true" : "false");
      button.addEventListener("click", function () {
        if (key === currentLabel) return;
        // Switch duration, keeping the provider when the new duration
        // offers it; otherwise the cheapest provider of that duration.
        const options = providerOptions(itemsFor(key));
        const target = options.find(function (item) {
          return ((item.product.provider && item.product.provider.name) || "") === currentProvider;
        }) || options[0];
        if (target) selectVariant(target.product.id);
      });
      durationRow.appendChild(button);
    });
    card.appendChild(durationRow);
  }

  // Provider pills for the current duration (only when more than one).
  const providers = providerOptions(itemsFor(currentLabel));
  if (providers.length > 1) {
    const providerRow = document.createElement("div");
    providerRow.className = "pd-variant-row";
    providerRow.setAttribute("role", "group");
    providerRow.setAttribute("aria-label", "المزود");
    providers.forEach(function (item) {
      const name = (item.product.provider && item.product.provider.name) || "";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "pd-pill";
      button.textContent = name || "المزود";
      button.setAttribute("aria-pressed", name === currentProvider ? "true" : "false");
      button.addEventListener("click", function () {
        if (name !== currentProvider) selectVariant(item.product.id);
      });
      providerRow.appendChild(button);
    });
    card.appendChild(providerRow);
  }
}

/* ---- Render detail card ---- */
function renderDetail(product) {
  mainEl.replaceChildren();
  const seq = ++renderSeq;
  const s = STRINGS[lang];

  document.title = product.name + " — fluxo.store";

  const card = document.createElement("div");
  card.className = "pd-card";

  /* image — a manual product without artwork gets the logo-free VIP pass */
  const imageUrl = product.imageUrl || "/brands/pass-generic-vip.svg";
  const img = document.createElement("img");
  img.src = imageUrl;
  img.alt = product.name || "";
  img.className = "pd-image";
  card.appendChild(img);

  /* top row */
  const top = document.createElement("div");
  top.className = "pd-top";

  const name = document.createElement("h1");
  name.className = "pd-name";
  name.textContent = product.name;

  top.appendChild(name);

  // Blue "on request" badge, identical wording to the storefront card.
  if (isOnRequest(product)) {
    const requestBadge = document.createElement("span");
    requestBadge.className = "pd-badge pd-badge--request";
    requestBadge.textContent = "عند الطلب";
    top.appendChild(requestBadge);
  }

  // Per-product popularity badge, independent of the section badge.
  if (product.isPopular === true) {
    const popularBadge = document.createElement("span");
    popularBadge.className = "pd-badge pd-badge--popular";
    popularBadge.textContent = "🔥 الأكثر طلبًا";
    top.appendChild(popularBadge);
  }

  // Which provider this offer comes from (1, 2, 3 …), so similar products
  // are never confused with each other.
  if (product.provider && product.provider.label) {
    const providerBadge = document.createElement("span");
    providerBadge.className = "pd-badge pd-badge--provider";
    providerBadge.textContent = product.provider.label;
    if (product.provider.name) providerBadge.title = product.provider.name;
    top.appendChild(providerBadge);
  }

  /* divider */
  const hr = document.createElement("hr");
  hr.className = "pd-divider";

  /* price row */
  const priceRow = document.createElement("div");
  priceRow.className = "pd-price-row";

  const priceLabel = document.createElement("span");
  priceLabel.className = "pd-price-label";
  priceLabel.textContent = s.priceLabel;

  priceRow.appendChild(priceLabel);
  appendPrice(priceRow, product, "pd-price");

  /* stock row (live snapshot from the supplier, refreshed by admin sync) */
  const stockRow = document.createElement("div");
  stockRow.className = "pd-stock-row";

  const stockLabel = document.createElement("span");
  stockLabel.className = "pd-stock-label";
  stockLabel.textContent = s.stockLeft;

  const stockVal = document.createElement("span");
  (function(){
    // Bought on request: there is no bot stock to show, and pretending it is
    // out of stock would be wrong. The blue wording matches the card badge.
    const sd = isOnRequest(product)
      ? { text: "عند الطلب", cls: "pd-stock pd-stock--request" }
      : stockDisplayInfo(product, s);
    stockVal.className=sd.cls; stockVal.dataset.stock=stockDataset(sd, product); stockVal.textContent=sd.text;
  })();
  stockVal.setAttribute("aria-label", `${s.stockLeft}: ${stockVal.textContent}`);

  stockRow.appendChild(stockLabel);
  stockRow.appendChild(stockVal);
  // Live stock update right after render — no reload needed. Skipped for
  // on-request products: the supplier never stocks them.
  if (!isOnRequest(product)) {
    try {
      fetch("/api/products/" + encodeURIComponent(product.id) + "/live-stock", { headers: { accept: "application/json" } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) {
          if (!j || seq !== renderSeq) return;
          const sd2 = stockDisplayInfo(j, s);
          stockVal.className = sd2.cls;
          stockVal.dataset.stock = stockDataset(sd2, j);
          stockVal.textContent = sd2.text;
          stockVal.setAttribute("aria-label", s.stockLeft + ": " + sd2.text);
        })
        .catch(function () {});
    } catch (_e) {}
  }

  /* description (feature F1) — below price & stock so the price is the
     first thing a buyer sees; hidden entirely when empty (null / "" /
     whitespace / the legacy "-" placeholder). Line breaks are preserved.
     When the product has a YouTube video, the video replaces the written
     description entirely — the customer watches instead of reading.
     A legacy "-" in an earlier field must not shadow a real description
     written later in a lower-priority field, so pick the first value
     that is non-empty and not just "-". */
  function pickDesc(v){ const s = typeof v === "string" ? v.trim() : ""; return s !== "" && s !== "-" ? v : ""; }
  const rawDesc = pickDesc(product.description_final) || pickDesc(product.description_manual) || pickDesc(product.description_auto) || pickDesc(product.description);
  const descParts = splitDescriptionMedia(rawDesc);
  const descText = descParts.text;
  const explicitVideoId = youtubeVideoId(product.youtubeUrl);
  const videoId = explicitVideoId || descParts.ids[0] || null;
  // Built from the validated ID alone, never from the raw stored string:
  // a stored URL can carry extra parameters (or a foreign host in front of
  // a youtube.com substring), and the raw string used to become the href.
  const videoUrl = videoId ? "https://www.youtube.com/watch?v=" + videoId : null;
  const hasDesc = descText !== "";

  card.appendChild(top);
  card.appendChild(hr);
  card.appendChild(priceRow);
  card.appendChild(stockRow);
  // Variant pills (durations + providers of the same base product), or
  // nothing at all when this product has no siblings.
  renderVariantSelectors(card, product);
  if (videoId) {
    /* No embedded player by design: tapping the thumbnail takes the
       customer straight to YouTube (app or site, per their device)
       instead of fighting the in-page player. No player script, no
       iframe, no auto-play/mute logic, no fallback link — the thumbnail
       IS the link. The 16:9 box keeps the same look as before. */
    const videoLink = document.createElement("a");
    videoLink.className = "pd-video";
    videoLink.href = videoUrl;
    videoLink.target = "_blank";
    videoLink.rel = "noopener noreferrer";
    videoLink.setAttribute("aria-label", "مشاهدة الفيديو على يوتيوب");
    videoLink.style.display = "block";
    videoLink.style.background = "#000";
    const thumb = document.createElement("img");
    thumb.className = "pd-video__thumb";
    thumb.src = "https://i.ytimg.com/vi/" + videoId + "/hqdefault.jpg";
    thumb.alt = "";
    thumb.setAttribute("aria-hidden", "true");
    thumb.style.position = "absolute";
    thumb.style.inset = "0";
    thumb.style.width = "100%";
    thumb.style.height = "100%";
    thumb.style.objectFit = "cover";
    thumb.style.pointerEvents = "none";
    const play = document.createElement("span");
    play.className = "pd-video__play";
    play.setAttribute("aria-hidden", "true");
    play.textContent = "▶";
    play.style.position = "absolute";
    play.style.inset = "0";
    play.style.display = "flex";
    play.style.alignItems = "center";
    play.style.justifyContent = "center";
    play.style.fontSize = "44px";
    play.style.color = "#fff";
    play.style.textShadow = "0 2px 12px rgba(0,0,0,0.65)";
    play.style.pointerEvents = "none";
    videoLink.appendChild(thumb);
    videoLink.appendChild(play);
    card.appendChild(videoLink);
  }

  /* A video can coexist with written text: when the video came from the
     description, the embed code is gone but the useful text remains. */
  if (hasDesc) {
    const desc = document.createElement("p");
    desc.className = "pd-description";
    desc.id = "desc";
    desc.textContent = descText;
    card.appendChild(desc);
  }

  /* support actions (feature F4) — WhatsApp and/or Telegram from
     GET /api/support (whatsapp falls back to the CONTACT_WHATSAPP env
     value when the admin has not set it). */
  renderSupportActions(card, product);

  mainEl.appendChild(card);

  /* "#desc" — arrived from a card's order button: the customer must read
     the description first, so jump straight to it. The description only
     exists after this render, so the browser's native anchor scroll
     cannot do it on its own. And one scroll is not enough: the product
     image has no fixed height (height: auto), so it grows from 0px when
     it finishes loading and pushes the description down, undoing an
     early scroll — that is why the first click-through stayed at the top
     while a reload (cached image) scrolled correctly. So scroll once now
     and again when the image loads and when the window finishes loading
     (the window load also covers the video thumbnail, if any). */
  if (window.location.hash === "#desc") {
    const scrollToDesc = function () {
      const descEl = document.getElementById("desc");
      if (descEl) descEl.scrollIntoView();
    };
    img.addEventListener("load", scrollToDesc);
    img.addEventListener("error", scrollToDesc);
    window.addEventListener("load", scrollToDesc, { once: true });
    scrollToDesc();
  }
}

/* ---- Render error ---- */
function renderError(msg) {
  mainEl.replaceChildren();
  const box = document.createElement("div");
  box.className = "pd-error";

  const icon = document.createElement("div");
  icon.className = "state-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = "⚠";

  const p = document.createElement("p");
  p.textContent = msg;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "retry-button";
  btn.textContent = STRINGS[lang].retry;
  btn.addEventListener("click", init);

  box.appendChild(icon);
  box.appendChild(p);
  box.appendChild(btn);
  mainEl.appendChild(box);
}

/* ---- Support channels (feature F4) ------------------------------------- */

async function loadSupport() {
  try {
    const res = await fetch("/api/support", { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    supportData = await res.json();
  } catch (err) {
    console.error("support load failed:", err);
    supportData = { whatsapp: null, telegram: null };
  }
}

/* ---- Load ---- */
async function init() {
  const params = new URLSearchParams(window.location.search);
  const id     = params.get("id");

  if (!id) {
    window.location.replace("/");
    return;
  }

  const s = STRINGS[lang];
  document.documentElement.lang = s.htmlLang;
  document.documentElement.dir  = s.dir;
  toggleEl.textContent  = s.langLabel;
  footerEl.textContent  = footerText();
  if (backLabel) backLabel.textContent = s.back;
  if (typeof window.Event === "function") window.dispatchEvent(new window.Event("fluxo:language"));

  // Started in parallel with the product fetch and never awaited: a slow
  // /api/site must not delay the page, it only re-applies the footer wording
  // once the role is known.
  loadServiceRole().then(function () { footerEl.textContent = footerText(); });
  for (const [id, key] of [["nav-about","navAbout"],["nav-contact","navContact"],["nav-returns","navReturns"],["nav-terms","navTerms"],["nav-privacy","navPrivacy"]]) {
    const el = document.getElementById(id);
    if (el) el.textContent = s[key];
  }

  try {
    const email = readStoredEmail();
    const qs = email ? `?email=${encodeURIComponent(email)}` : "";
    const res = await fetch(`/api/products/${encodeURIComponent(id)}${qs}`, {
      headers: { accept: "application/json" },
    });

    // The buyer is blocked from this product: show the red banner instead.
    if (res.status === 403) {
      const data = await res.json().catch(() => ({}));
      showRestrictionMessage(
        data.error?.message || "أنت محظور من هذا المنتج / You are restricted from this product"
      );
      return;
    }

    if (res.status === 404) {
      // Show a retry button (the product might be added while the page is open).
      renderError(STRINGS[lang].notFound);
      return;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const data = await res.json();
    productData = data.product;
    shownProduct = productData;
    if (productData) variantCache.set(productData.id, productData);

    // Support channels for the contact area (feature F4): independent of the
    // product payload, shared with the storefront footer. The variant list
    // loads alongside it, so the pills are there on the first paint.
    await Promise.all([loadSupport(), loadVariants(productData)]);

    renderDetail(shownProduct);
  } catch (err) {
    console.error("product load failed:", err);
    renderError(STRINGS[lang].error);
  }
}

toggleEl.addEventListener("click", toggleLanguage);
init();
