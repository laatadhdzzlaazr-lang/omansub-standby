"use strict";

/**
 * ==========================================================================
 *  fluxo.store — static "trust" pages (about / returns / terms)
 *  public/pages.js
 * ==========================================================================
 *
 *  Why this file exists:
 *     Those pages are plain HTML so they load fast and work without the
 *     storefront bundle. They still have to follow the language the customer
 *     picked on the storefront, otherwise the site feels half-Arabic and
 *     half-English — which is exactly what this fixes.
 *
 *  Rules:
 *     - NO inline script anywhere: the storefront is served with
 *       `script-src 'self'` (see STOREFRONT_CSP in src/app.js), so an inline
 *       handler would be silently blocked by the browser.
 *     - Language lives in the SAME localStorage key the storefront uses
 *       ("fluxo_lang"), so choosing English once switches every page.
 *     - Text is swapped from `data-ar` / `data-en` attributes; elements that
 *       only need their text replaced keep their original Arabic markup as
 *       the no-JS fallback.
 *
 *  Language resolution order, first hit wins:
 *     1. ?lang=ar|en in the URL — how the English-only sales page hands a
 *        visitor over in the language they were already reading;
 *     2. the stored choice (shared with the storefront and product pages);
 *     3. Arabic, the authored language of these documents.
 */

const LANG_KEY = "fluxo_lang";
const LANGS = ["ar", "en"];

/** Digits-only phone number, exactly like the storefront's (store.js). */
function normaliseNumber(raw) {
  if (typeof raw !== "string") return null;
  const digits = raw.replace(/[^\d]/g, "");
  return digits.length >= 7 ? digits : null;
}

/** The ?lang= the visitor arrived with, when it names a language we speak. */
function requestedLang() {
  try {
    const raw = new URLSearchParams(window.location.search).get("lang");
    return LANGS.includes(raw) ? raw : null;
  } catch {
    return null;
  }
}

let lang = requestedLang();
if (!lang) {
  let stored = null;
  try {
    stored = localStorage.getItem(LANG_KEY);
  } catch {
    // Private mode / storage disabled: fall through to Arabic.
    stored = null;
  }
  lang = LANGS.includes(stored) ? stored : "ar";
} else {
  // Keep the whole site on the language this visitor just chose.
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    // Storage unavailable: the page still switches, it just will not remember.
  }
}

/** Page titles per language, keyed by pathname. */
const TITLES = {
  "/about.html":   { ar: "من نحن — fluxo.store", en: "About us — fluxo.store" },
  "/returns.html": { ar: "سياسة الاسترجاع — fluxo.store", en: "Refund policy — fluxo.store" },
  "/terms.html":   { ar: "شروط الاستخدام — fluxo.store", en: "Terms of use — fluxo.store" },
  "/privacy.html": { ar: "سياسة الخصوصية — fluxo.store", en: "Privacy policy — fluxo.store" },
};

/** Footer trust links (they are plain <a> without data-* attributes). */
const NAV = {
  "nav-about":   { ar: "من نحن", en: "About us" },
  "nav-contact": { ar: "تواصل معنا", en: "Contact us" },
  "nav-returns": { ar: "سياسة الاسترجاع", en: "Refund policy" },
  "nav-terms":   { ar: "شروط الاستخدام", en: "Terms of use" },
  "nav-privacy": { ar: "سياسة الخصوصية", en: "Privacy policy" },
};

/** Support channel labels (the links themselves come from /api/support). */
const SUPPORT_LABELS = {
  whatsapp: { ar: "واتساب", en: "WhatsApp" },
  telegram: { ar: "تلغرام", en: "Telegram" },
};

/** Applies the active language to every marked element on the page. */
function applyLang() {
  const other = lang === "ar" ? "en" : "ar";

  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";

  document.querySelectorAll("[data-ar][data-en]").forEach((el) => {
    el.textContent = el.dataset[lang];
  });

  for (const [id, pair] of Object.entries(NAV)) {
    const el = document.getElementById(id);
    if (el) el.textContent = pair[lang];
  }

  const toggle = document.getElementById("lang-toggle");
  if (toggle) toggle.textContent = other === "ar" ? "العربية" : "English";

  const title = TITLES[window.location.pathname];
  if (title) document.title = title[lang];

  document.querySelectorAll(".support-btn").forEach((el) => {
    const kind = el.id === "support-telegram" ? "telegram" : "whatsapp";
    el.textContent = SUPPORT_LABELS[kind][lang];
  });

  // The theme button's accessible label follows the page language.
  if (typeof window.Event === "function") window.dispatchEvent(new window.Event("fluxo:language"));
}

function toggleLang() {
  lang = lang === "ar" ? "en" : "ar";
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    // Storage unavailable: the page still switches, it just will not remember.
  }
  applyLang();
}

/**
 * Loads the store's support channels from the same public endpoint the
 * storefront uses, so these pages never hardcode a phone number.
 * When none is configured the section hides itself instead of showing a
 * dead button.
 */
async function loadSupport() {
  const wrap = document.getElementById("support-buttons");
  if (!wrap) return;
  try {
    const res = await fetch("/api/support", { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error("support " + res.status);
    const data = await res.json();
    // The API answers either { whatsapp, telegram } or { support: {...} },
    // like the storefront already accepts — never trust the raw value as a
    // link: the API sends a bare number, and a bare number as href is a
    // relative path, not WhatsApp.
    const support = data && (data.support || data);

    const wa = document.getElementById("support-whatsapp");
    const tg = document.getElementById("support-telegram");
    let hasWa = false;
    let hasTg = false;
    if (wa) {
      const digits = normaliseNumber(support && support.whatsapp);
      if (digits) {
        wa.href = "https://wa.me/" + digits + "?text=" + encodeURIComponent("مرحباً، أحتاج مساعدة بخصوص منتجات fluxo.store");
        wa.hidden = false;
        hasWa = true;
      } else {
        wa.remove();
      }
    }
    if (tg) {
      const url = support && typeof support.telegram === "string" ? support.telegram : null;
      if (url && url.indexOf("https://") === 0) {
        tg.href = url;
        tg.hidden = false;
        hasTg = true;
      } else {
        tg.remove();
      }
    }

    const anyChannel = hasWa || hasTg;
    wrap.hidden = !anyChannel;
    const empty = document.getElementById("support-empty");
    if (empty) empty.hidden = anyChannel;
  } catch {
    wrap.hidden = true;
    const empty = document.getElementById("support-empty");
    if (empty) empty.hidden = false;
  }
}

const toggleBtn = document.getElementById("lang-toggle");
if (toggleBtn) toggleBtn.addEventListener("click", toggleLang);

applyLang();
loadSupport();
