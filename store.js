/* fluxo.store — folder-first storefront.
 *
 * The home page shows SECTIONS, never products: GET /api/groups is the only
 * catalogue call the storefront makes, and each section carries exactly the
 * active products the owner put inside it in the admin panel. Active
 * products linked to NO section are not invisible any more: the API appends
 * them as one synthetic "منتجات غير مصنّفة" section at the end of the list
 * (built at read time, never a database row), so every active product has a
 * card somewhere and the home meta line can say so.
 *
 * Every count on this page names what it counts. The home meta total is the
 * API's totalActiveProducts (independent active-product count from
 * /api/groups), with an explicit "+ N غير مصنّفة" suffix while any product
 * is unlinked. A section card's availability badges count DIRECT products
 * only ("منتج مباشر") — a parent never borrows its children's numbers —
 * and the "🔥 الأكثر طلبًا" badge is derived from real 30-day section
 * visits (GET /api/popular-groups), never from a manual switch.
 *
 * Opening a section moves to #group=<id>, so the browser's own back button
 * returns to the section cards, and a shared link opens the section directly.
 *
 * Ordering is WhatsApp only: no cart, no checkout, no payment provider.
 * Everything is rendered with textContent (the CSP is `script-src 'self'`).
 */
"use strict";

(function () {
  const grid = document.getElementById("product-grid");
  const state = document.getElementById("catalogue-state");
  const meta = document.getElementById("catalogue-meta");
  const headerWa = document.getElementById("header-whatsapp");
  const groupNav = document.getElementById("group-nav");
  const subgroupBlock = document.getElementById("subgroup-block");
  const subgroupGrid = document.getElementById("subgroup-grid");

  if (!grid || !state) return;

  /** Digits-only WhatsApp number, or null when the store has none configured. */
  let whatsappNumber = null;
  /** Visible sections, in the owner's order, each with its active products. */
  let groups = [];
  /** Independent active-product total from GET /api/groups (null until the
   * first load; the home meta falls back to summing sections meanwhile). */
  let catalogTotalActiveProducts = null;
  /** Active products linked to no section, from the same response. */
  let catalogUnlinkedCount = 0;
  /** Section ids carrying the derived "most requested" badge this load. */
  let popularSet = new Set();
  /** Tooltip on every derived popular badge, saying what the badge means. */
  const POPULAR_BADGE_TITLE = "ضمن الأعلى 3 أقسام زيارةً في آخر 30 يوماً";
  /** Filter tab bar above a section's product grid; null on the sections page. */
  let filterTabsEl = null;
  let filterEmptyEl = null;
  /** The section header's product-count text before any filter is applied;
   * the tab handler appends the visible card count to it (see below). */
  let sectionMetaBase = "";

  function normaliseNumber(raw) {
    if (typeof raw !== "string") return null;
    const digits = raw.replace(/[^\d]/g, "");
    return digits.length >= 7 ? digits : null;
  }

  function whatsappHref(text) {
    if (!whatsappNumber) return null;
    return "https://wa.me/" + whatsappNumber + "?text=" + encodeURIComponent(text);
  }

  /* Prices: the server sends the Omani Rial amount and its formatted text in
   * `money`, so this file never converts or formats a currency itself. The
   * fallback only covers an older cached API response. */
  /** Blue badge text for a product bought only after a manual check. */
  const ON_REQUEST_LABEL = "عند الطلب";
  const ON_REQUEST_TITLE = "يُتحقق من التوفر عند الطلب";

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

  /** Text for WhatsApp; the visual price uses the official symbol below.
   * Null when the product has no price — the order branch never calls this
   * for a no-price product (orderState routes it to enquiry instead). */
  function formatPriceText(product) {
    if (product && product.money && typeof product.money.formatted === "string") {
      return product.money.formatted;
    }
    const amount = amountText(product);
    return amount === null ? null : amount + " ريال عماني";
  }

  /**
   * Number + official Omani Rial sign. The SVG is used because the Unicode
   * 18.0 character (U+20C4) is not yet drawn by most visitors' fonts.
   */
  function appendPrice(parent, product, className) {
    const wrap = el("span", "price-omr" + (className ? " " + className : ""));
    wrap.dir = "ltr";
    const symbol = el("img", "omr-symbol");
    symbol.src = "/brands/omr-symbol-purple.svg";
    symbol.alt = "ريال عماني";
    symbol.title = "ريال عماني";
    symbol.width = 22;
    symbol.height = 12;
    const amount = amountText(product);
    if (amount === null) {
      wrap.appendChild(el("span", "price-omr__amount", "استفسار"));
      parent.appendChild(wrap);
      return wrap;
    }
    wrap.appendChild(symbol);
    wrap.appendChild(el("span", "price-omr__amount", amount));
    parent.appendChild(wrap);
    return wrap;
  }

  /** OMR sort key: cheapest first, unknown prices last. */
  function priceValue(product) {
    if (product && product.money && Number.isFinite(product.money.amount)) {
      return product.money.amount;
    }
    const cents = Number(product && product.priceCents);
    return Number.isFinite(cents) ? (cents / 100) * 0.3845 : Number.POSITIVE_INFINITY;
  }

  function isOnRequest(product) {
    return Boolean(product) && product.fulfillmentMode === "on_request";
  }

  /** An instant product is "available" when the bot says it is in stock. */
  function isAvailable(product) {
    const state = stockState(product);
    return !state.out && !state.unknown && !state.request;
  }

  /** Arabic count + noun: 1 «منتج», 2 «منتجان», 3–10 «منتجات», 11+ «منتجًا». */
  function countText(n, one, two, few, many) {
    if (n === 1) return n + " " + one;
    if (n === 2) return n + " " + two;
    if (n >= 3 && n <= 10) return n + " " + few;
    return n + " " + many;
  }

  function stockState(product) {
    if (!product || isOnRequest(product)) {
      return { label: ON_REQUEST_LABEL, out: false, request: true };
    }
    // The supplier's availability flag is authoritative. A zero on a manual
    // product is only the schema default, not a counted-out quantity, so it
    // must read «متوفر» without a number instead of a false «نفذت الكمية».
    if (product.inStock === false) return { label: "نفذت الكمية", out: true };
    if (product.unlimited === true) return { label: "متوفر", out: false };
    if (typeof product.stock === "number" && product.stock > 0) {
      return { label: "متوفر · " + product.stock, out: false };
    }
    if (product.stock === 0 && product.inStock === true) return { label: "متوفر", out: false };
    // Known available but without an exact quantity: say so, never invent a
    // number. If availability itself is unknown, do not guess either.
    if (product.inStock === true) return { label: "متوفر", out: false };
    return { label: "التحقق من التوفر", out: false, unknown: true };
  }

  /** "متوفر · 3 منتج مباشر" counts DIRECT instant stock only; a parent never
   * borrows its children's numbers, and the word "مباشر" says so on the card.
   * On-request rows get their own badge. */
  function availabilityBadges(products) {
    const list = Array.isArray(products) ? products : [];
    const available = list.filter(isAvailable).length;
    const onRequest = list.filter(isOnRequest).length;
    const unknown = list.filter(function (product) {
      return stockState(product).unknown === true;
    }).length;
    const badges = [];
    if (available > 0) badges.push({ text: "متوفر · " + available + " منتج مباشر", modifier: "" });
    if (unknown > 0) {
      badges.push({
        text: "التحقق من التوفر · " + unknown + " منتج مباشر",
        modifier: "",
        title: "الكمية غير متاحة من المزود",
      });
    }
    if (onRequest > 0) {
      badges.push({
        text: ON_REQUEST_LABEL + " · " + onRequest + " منتج مباشر",
        modifier: " badge--request",
        title: ON_REQUEST_TITLE,
      });
    }
    if (!badges.length) badges.push({ text: "نفذت الكمية", modifier: " badge--out" });
    return badges;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function initialOf(name) {
    const text = typeof name === "string" ? name.trim() : "";
    return text ? text.slice(0, 1) : "?";
  }

  function groupHref(group) {
    return "#group=" + encodeURIComponent(group.id);
  }

  /** Visible child sections of one section, in the API's order. */
  function childrenOf(groupId) {
    return groups.filter(function (group) {
      return group.parentId === groupId;
    });
  }

  /** A root section, or a visible child whose parent is hidden/absent. */
  function isRootGroup(group) {
    if (!group.parentId) return true;
    return !groups.some(function (candidate) {
      return candidate.id === group.parentId;
    });
  }

  /** Returns to the sections list without leaving a dead hash behind. */
  function goHome() {
    if (window.history && typeof window.history.pushState === "function") {
      window.history.pushState(null, "", window.location.pathname + window.location.search);
      applyRoute();
    } else {
      window.location.hash = "";
    }
  }

  /**
   * Makes the whole card a target, not just its picture, title and button.
   * Links inside the card keep their own behaviour, so a tap on the title or
   * the CTA is not handled twice.
   */
  function linkCard(card, href) {
    card.addEventListener("click", function (event) {
      const target = event.target;
      if (target && typeof target.closest === "function" && target.closest("a")) return;
      window.location.hash = href;
    });
  }

  /* ------------------------------------------------------------- cards */

  /**
   * Bumped whenever the artwork in public/brands/ changes. The server sends
   * max-age=0 but browsers may still serve a revalidated copy of an old
   * path, so same-origin logo URLs carry this query to invalidate them.
   */
  const BRAND_ASSET_VERSION = "2026110601";

  /** Appends ?v= to a bundled logo path; leaves other URLs alone. */
  function withBrandVersion(imageUrl) {
    if (typeof imageUrl !== "string" || imageUrl.indexOf("/brands/") !== 0) return imageUrl;
    return imageUrl + (imageUrl.indexOf("?") === -1 ? "?" : "&") + "v=" + BRAND_ASSET_VERSION;
  }

  /**
   * Logo-free VIP pass used when a product has no artwork of its own. It keeps
   * every manual product looking like a finished membership card instead of a
   * bare initial, and it never carries an app icon.
   */
  const DEFAULT_PASS_IMAGE = "/brands/pass-generic-vip.svg";

  /** The picture block shared by product and section cards. */
  function buildMedia(href, imageUrl, name, ariaLabel) {
    const mediaLink = el("a", "card-media");
    mediaLink.href = href;
    mediaLink.setAttribute("aria-label", ariaLabel || String(name || "قسم"));
    const src = typeof imageUrl === "string" && imageUrl.trim() ? imageUrl.trim() : DEFAULT_PASS_IMAGE;
    const versionedSrc = withBrandVersion(src);
    // No blurred backdrop any more: the blurred copy used to wash the
    // letterbox with the picture's own colours, so a square white logo in
    // a wide frame showed wide lavender side bars. The frame's own neutral
    // background fills the leftover space instead, and the picture keeps a
    // small inset so a logo that touches its own file edges (Canva "C")
    // never looks clipped by the frame.
    const img = el("img", "card-media-image");
    img.src = versionedSrc;
    img.alt = String(name || "");
    img.loading = "lazy";
    img.addEventListener("error", function () {
      img.remove();
      mediaLink.appendChild(el("span", "card-initial", initialOf(name)));
    });
    mediaLink.appendChild(img);
    return mediaLink;
  }

  /**
   * The picture for a section card: the section's own chosen image always
   * wins when set; an empty or whitespace-only value counts as unset. Only a
   * section with NO chosen image falls back to the first product's own image
   * (or the first product of its first child section), and a section with no
   * image at all uses the VIP pass via buildMedia.
   */
  function groupImage(group) {
    const ownImage = typeof group.image === "string" ? group.image.trim() : "";
    if (ownImage) return ownImage;
    const products = group.products || [];
    if (products.length > 0 && products[0].imageUrl) return products[0].imageUrl;
    const children = childrenOf(group.id);
    for (let i = 0; i < children.length; i++) {
      const childProducts = children[i].products || [];
      if (childProducts.length > 0 && childProducts[0].imageUrl) return childProducts[0].imageUrl;
    }
    return group.image;
  }

  function buildGroupCard(group) {
    const count = (group.products || []).length;
    const childCount = childrenOf(group.id).length;
    const card = el("article", "card card--group");
    card.appendChild(buildMedia(groupHref(group), groupImage(group), group.name, "قسم " + (group.name || "")));

    const body = el("div", "card-body");

    const title = el("h2", "card-title");
    const titleLink = el("a", null, group.name || "قسم");
    titleLink.href = groupHref(group);
    title.appendChild(titleLink);
    body.appendChild(title);

    const description = typeof group.description === "string" ? group.description.trim() : "";
    if (description) body.appendChild(el("p", "card-desc", description));

    const row = el("div", "card-row");
    // Derived badge: the section is in this load's top 3 by unique devices
    // in the last 30 days (GET /api/popular-groups). No manual flag exists
    // any more; a section nobody visited simply shows no badge.
    if (popularSet.has(group.id)) {
      const popularBadge = el("span", "badge badge--popular", "🔥 الأكثر طلبًا");
      popularBadge.title = POPULAR_BADGE_TITLE;
      row.appendChild(popularBadge);
    }
    if (count > 0) {
      availabilityBadges(group.products).forEach(function (info) {
        const badge = el("span", "badge" + info.modifier, info.text);
        if (info.title) badge.title = info.title;
        row.appendChild(badge);
      });
    }
    if (childCount > 0) {
      row.appendChild(el("span", "badge badge--nested", childCount + " قسم فرعي"));
    }
    if (count === 0 && childCount === 0) {
      row.appendChild(el("span", "badge badge--out", "لا منتجات بعد"));
    }
    body.appendChild(row);

    const actions = el("div", "card-actions");
    const cta = el("a", "btn-cta", "تصفح القسم");
    cta.href = groupHref(group);
    actions.appendChild(cta);
    body.appendChild(actions);

    card.appendChild(body);
    linkCard(card, groupHref(group));
    return card;
  }

  /* ------------------------------------------- product variants ----
   * One card per base product per section. The base name is the product
   * name with ONLY its subscription-duration token removed — token/credit
   * amounts, plan tiers (Plus/Pro/Team) and warranty flags are never
   * stripped, so they stay different products. A token inside parentheses
   * or immediately before "Warranty"/"Warrnaty" is a warranty length, not
   * the subscription length, and is left alone.
   */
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

  /** Cheapest available first; on-request next; then cheapest; stable. */
  function variantCompare(a, b) {
    const rankA = isAvailable(a.product) ? 0 : (isOnRequest(a.product) ? 1 : 2);
    const rankB = isAvailable(b.product) ? 0 : (isOnRequest(b.product) ? 1 : 2);
    if (rankA !== rankB) return rankA - rankB;
    const priceDiff = priceValue(a.product) - priceValue(b.product);
    if (priceDiff !== 0) return priceDiff;
    return a.index - b.index;
  }

  /* ---- Round 2 grouping key ----
   * The round-1 base, normalised so near-identical spellings of the same
   * product group together. The normalisation is for the KEY only — the
   * card still shows the first variant's own base name.
   * - case-insensitive (as before)
   * - leading/trailing emoji and symbols stripped (📱, ⭐, 🎥 …; flags
   *   included — regional indicators are not pictographs, so they are
   *   listed explicitly). Symbols inside the name (·, 💳 in "(Card
   *   Required 💳)") are left alone.
   * - "[...]" brackets read as "(...)"
   * - "(No Card)", "(No Card Needed)" and "(No Card Required)" are one
   *   thing: "(No Card)" — same product, same delivery, wording only
   * - whitespace and dashes collapse: " - ", "—" and "-" are one separator
   * - spacing around parentheses collapses: "14D(W1D)" is "14D (W1D)"
   * Never merged: "(link)" delivery vs account variants, token/credit
   * amounts, plan tiers, warranty flags, durations, or word order.
   */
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

  /** Provider rows for one duration, cheapest available first, one row per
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

  /** WhatsApp order/enquire state for one product. The button itself shows
   * availability: green order when orderable, grey-orange enquiry when the
   * selected variant is out of stock or its availability is unknown. The
   * provider (bot) name stays appended bare in English, as before. The
   * message text is still built here — the detail page sends it after the
   * customer has read the description. */
  function orderState(product) {
    const stock = stockState(product);
    const ready = hasPrice(product) && (isOnRequest(product) || (!stock.out && !stock.unknown));
    // Provider (bot) name, bare and in English, so the WhatsApp order says
    // who supplies it — no label, no "اسم المزود هو".
    const providerName = product.provider && product.provider.name
      ? " — " + product.provider.name
      : "";
    if (ready) {
      return {
        text: "مرحباً، أريد طلب: " + (product.name || "منتج") + " — " + formatPriceText(product) +
          (isOnRequest(product) ? " (عند الطلب)" : "") + providerName,
        label: "اطلب عبر واتساب",
        short: "اطلب",
        out: false,
      };
    }
    if (!hasPrice(product)) {
      return {
        text: "مرحباً، أريد الاستفسار عن منتج: " + (product.name || "منتج") + providerName,
        label: "استفسار",
        short: "استفسار",
        out: true,
      };
    }
    return {
      text: "مرحباً، أريد الاستفسار عن منتج: " + (product.name || "منتج") + providerName,
      label: "نفذت الكمية — استفسار",
      short: "استفسار",
      out: true,
    };
  }

  /** "3 متبقٍ" chip text for a product with a known stock number, else "". */
  function stockChipText(product) {
    if (isOnRequest(product)) return "";
    if (product && typeof product.stock === "number" && product.stock > 0) {
      return product.stock + " متبقٍ";
    }
    return "";
  }

  function buildProductCard(product) {
    const card = el("article", "card");

    const media = buildMedia(
      "/product.html?id=" + encodeURIComponent(product.id),
      product.imageUrl,
      product.name,
      String(product.name || "منتج"),
    );
    const chipText = stockChipText(product);
    const chip = el("span", "stock-chip", chipText);
    chip.hidden = !chipText;
    media.appendChild(chip);
    card.appendChild(media);

    const body = el("div", "card-body");

    const title = el("h2", "card-title");
    const titleLink = el("a", null, product.name || "منتج");
    titleLink.href = "/product.html?id=" + encodeURIComponent(product.id);
    title.appendChild(titleLink);
    body.appendChild(title);

    const description = typeof product.description === "string" ? product.description.trim() : "";
    if (description) body.appendChild(el("p", "card-desc", description));

    const row = el("div", "card-row");
    if (product.isPopular === true) {
      row.appendChild(el("span", "badge badge--popular", "🔥 الأكثر طلبًا"));
    }
    if (product.provider && product.provider.label) {
      const providerBadge = el("span", "badge badge--provider", product.provider.label);
      if (product.provider.name) providerBadge.title = product.provider.name;
      row.appendChild(providerBadge);
    }
    appendPrice(row, product, "card-price");
    body.appendChild(row);

    const actions = el("div", "card-actions");
    const order = orderState(product);
    const orderLink = el("a", "btn-wa" + (order.out ? " btn-wa--out" : ""));
    orderLink.appendChild(el("span", "cta-long", order.label));
    orderLink.appendChild(el("span", "cta-short", order.short));
    const href = whatsappHref(order.text);
    if (href) {
      // Order must pass through the description first: the button takes
      // the customer to the detail page, scrolled to the description
      // (#desc), where the green WhatsApp order button lives — it never
      // jumps straight to WhatsApp from the card.
      orderLink.href = "/product.html?id=" + encodeURIComponent(product.id) + "#desc";
    } else {
      // No WhatsApp number configured: leave the link without an href so
      // it cannot be keyboard-activated (href="#" would jump the section
      // view back to the sections list via the hash router).
      orderLink.removeAttribute("href");
    }
    if (!href) {
      orderLink.setAttribute("aria-disabled", "true");
      orderLink.title = "رقم واتساب غير مُعد بعد";
    }
    actions.appendChild(orderLink);

    const details = el("a", "btn-details", "التفاصيل");
    details.href = "/product.html?id=" + encodeURIComponent(product.id);
    actions.appendChild(details);

    body.appendChild(actions);
    card.appendChild(body);
    return card;
  }

  /**
   * One card for a base product with several variants: duration pills, then
   * provider pills for the chosen duration. Price, stock chip, provider
   * badge, description, order button and details link all follow the
   * selected variant. Default selection is the cheapest available variant.
   */
  function buildVariantCard(group) {
    const items = group.items;
    const card = el("article", "card card--variant");

    const best = items.slice().sort(variantCompare)[0];
    const durations = durationOptions(items);
    let selectedDuration = best.label === null ? "" : best.label;
    let selectedProvider = (best.product.provider && best.product.provider.name) || "";

    const media = buildMedia(
      "/product.html?id=" + encodeURIComponent(best.product.id),
      best.product.imageUrl,
      group.base,
      String(group.base || "منتج"),
    );
    let mediaImg = media.querySelector(".card-media-image");
    const chip = el("span", "stock-chip");
    chip.hidden = true;
    media.appendChild(chip);
    card.appendChild(media);

    const body = el("div", "card-body");

    const title = el("h2", "card-title");
    const titleLink = el("a", null, group.base || "منتج");
    titleLink.href = "/product.html?id=" + encodeURIComponent(best.product.id);
    title.appendChild(titleLink);
    body.appendChild(title);

    const desc = el("p", "card-desc", "");
    body.appendChild(desc);

    const durationRow = el("div", "variant-row");
    durationRow.setAttribute("role", "group");
    durationRow.setAttribute("aria-label", "المدة");
    const durationButtons = {};
    durations.forEach(function (option) {
      const key = option.label === null ? "" : option.label;
      const button = el("button", "pill", option.label === null ? "بلا مدة" : option.label);
      button.type = "button";
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", function () {
        if (selectedDuration === key) return;
        selectedDuration = key;
        const providers = providerOptions(option.items);
        const names = providers.map(function (item) {
          return (item.product.provider && item.product.provider.name) || "";
        });
        if (names.indexOf(selectedProvider) === -1) selectedProvider = names[0] || "";
        refresh();
      });
      durationRow.appendChild(button);
      durationButtons[key] = button;
    });
    if (durations.length > 1) body.appendChild(durationRow);

    const providerRow = el("div", "variant-row");
    providerRow.setAttribute("role", "group");
    providerRow.setAttribute("aria-label", "المزود");
    body.appendChild(providerRow);

    const row = el("div", "card-row");
    const popularBadge = el("span", "badge badge--popular", "🔥 الأكثر طلبًا");
    const providerBadge = el("span", "badge badge--provider", "");
    row.appendChild(popularBadge);
    row.appendChild(providerBadge);
    const priceWrap = appendPrice(row, best.product, "card-price");
    const amountEl = priceWrap.querySelector(".price-omr__amount");
    body.appendChild(row);

    const actions = el("div", "card-actions");
    const orderLink = el("a", "btn-wa");
    const orderLong = el("span", "cta-long", "");
    const orderShort = el("span", "cta-short", "");
    orderLink.appendChild(orderLong);
    orderLink.appendChild(orderShort);
    actions.appendChild(orderLink);
    const details = el("a", "btn-details", "التفاصيل");
    actions.appendChild(details);
    body.appendChild(actions);
    card.appendChild(body);

    let currentImage = best.product.imageUrl || "";

    /** Rebuilds the card picture after its <img> was removed (load error)
     * or after switching to a variant with no artwork (VIP fallback). The
     * error handler mirrors buildMedia: a picture that fails to load
     * becomes the product initial, never a stale picture from the previous
     * variant. It is also called while the card is still detached (initial
     * build), so it must not assume the old <img> is already gone. */
    function rebuildMediaImage(src) {
      const oldInitial = media.querySelector(".card-initial");
      if (oldInitial) oldInitial.remove();
      // Remove ANY picture currently in the frame, connected or not: at
      // initial build the card is still detached, so mediaImg.isConnected
      // is false and the old <img> would otherwise survive, leaving two
      // pictures side by side in the frame.
      media.querySelectorAll(".card-media-image").forEach(function (old) { old.remove(); });
      const img = el("img", "card-media-image");
      img.src = withBrandVersion(src);
      img.alt = String(group.base || "");
      img.loading = "lazy";
      img.addEventListener("error", function () {
        img.remove();
        media.appendChild(el("span", "card-initial", initialOf(group.base)));
      });
      media.appendChild(img);
      mediaImg = img;
    }

    function durationItems() {
      return items.filter(function (item) {
        return (item.label === null ? "" : item.label) === selectedDuration;
      });
    }

    function currentItem() {
      const options = providerOptions(durationItems());
      const found = options.find(function (item) {
        return ((item.product.provider && item.product.provider.name) || "") === selectedProvider;
      });
      return found || options[0];
    }

    function renderProviderPills() {
      const options = providerOptions(durationItems());
      providerRow.textContent = "";
      providerRow.hidden = options.length < 2;
      options.forEach(function (item) {
        const name = (item.product.provider && item.product.provider.name) || "";
        const button = el("button", "pill", name || "المزود");
        button.type = "button";
        button.setAttribute("aria-pressed", name === selectedProvider ? "true" : "false");
        button.addEventListener("click", function () {
          if (selectedProvider === name) return;
          selectedProvider = name;
          refresh();
        });
        providerRow.appendChild(button);
      });
    }

    function refresh() {
      const item = currentItem();
      if (!item) return;
      const product = item.product;
      titleLink.href = "/product.html?id=" + encodeURIComponent(product.id);
      // The picture links to the selected variant's detail page too, not
      // only the title and the details button (it used to stay on the
      // default variant after a pill change).
      media.href = titleLink.href;
      details.href = titleLink.href;
      const description = typeof product.description === "string" ? product.description.trim() : "";
      desc.textContent = description;
      desc.hidden = !description;
      popularBadge.hidden = product.isPopular !== true;
      if (product.provider && product.provider.label) {
        providerBadge.textContent = product.provider.label;
        if (product.provider.name) providerBadge.title = product.provider.name;
        providerBadge.hidden = false;
      } else {
        providerBadge.hidden = true;
      }
      if (amountEl) {
        // A variant with no price shows "استفسار" with no Rial sign,
        // exactly like a freshly built card (appendPrice) — never a blank
        // amount beside a lone sign.
        const amount = amountText(product);
        const symbolEl = priceWrap.querySelector(".omr-symbol");
        if (amount === null) {
          amountEl.textContent = "استفسار";
          if (symbolEl) symbolEl.hidden = true;
        } else {
          amountEl.textContent = amount;
          if (symbolEl) {
            symbolEl.hidden = false;
          } else {
            // Built from a no-price variant, so no sign exists yet: add
            // it, with the same attributes appendPrice uses.
            const sign = el("img", "omr-symbol");
            sign.src = "/brands/omr-symbol-purple.svg";
            sign.alt = "ريال عماني";
            sign.title = "ريال عماني";
            sign.width = 22;
            sign.height = 12;
            priceWrap.insertBefore(sign, amountEl);
          }
        }
      }
      const imageUrl = product.imageUrl || "";
      if (imageUrl && imageUrl !== currentImage) {
        currentImage = imageUrl;
        if (mediaImg && mediaImg.isConnected) {
          mediaImg.src = withBrandVersion(imageUrl);
        } else {
          // The <img> was removed after an earlier load error: rebuild it.
          rebuildMediaImage(imageUrl);
        }
      } else if (!imageUrl && currentImage) {
        // A variant with no artwork must not keep the previous variant's
        // picture (or its initial): fall back to the VIP pass.
        currentImage = "";
        rebuildMediaImage(DEFAULT_PASS_IMAGE);
      } else if (imageUrl && mediaImg && !mediaImg.isConnected) {
        // Same URL, but the <img> is gone after a load error: rebuild it
        // so a retry can succeed instead of leaving the initial forever.
        rebuildMediaImage(imageUrl);
      }
      const chipText = stockChipText(product);
      chip.textContent = chipText;
      chip.hidden = !chipText;
      const order = orderState(product);
      orderLink.className = "btn-wa" + (order.out ? " btn-wa--out" : "");
      orderLong.textContent = order.label;
      orderShort.textContent = order.short;
      const href = whatsappHref(order.text);
      if (href) {
        // See buildProductCard: order goes to the detail page's
        // description first, never straight to WhatsApp.
        orderLink.href = "/product.html?id=" + encodeURIComponent(product.id) + "#desc";
      } else {
        // See buildProductCard: no href at all when no WhatsApp number is
        // configured, so the button cannot be keyboard-activated to "#".
        orderLink.removeAttribute("href");
      }
      if (!href) {
        orderLink.setAttribute("aria-disabled", "true");
        orderLink.title = "رقم واتساب غير مُعد بعد";
      } else {
        orderLink.removeAttribute("aria-disabled");
        orderLink.removeAttribute("title");
      }
      Object.keys(durationButtons).forEach(function (key) {
        durationButtons[key].setAttribute("aria-pressed", key === selectedDuration ? "true" : "false");
      });
      renderProviderPills();
    }

    // Switching to an available variant (used by the "Available only"
    // filter): a card that stays visible because SOME variant is orderable
    // should not keep displaying an out-of-stock selection.
    card.__selectAvailable = function () {
      const current = currentItem();
      if (current && !orderState(current.product).out) return false;
      const sorted = items.slice().sort(variantCompare);
      const target = sorted.find(function (item) { return !orderState(item.product).out; });
      if (!target) return false;
      selectedDuration = target.label === null ? "" : target.label;
      selectedProvider = (target.product.provider && target.product.provider.name) || "";
      refresh();
      return true;
    };

    refresh();
    return card;
  }

  /**
   * Filter tabs above a section's product grid, client-side only. "الكل" and
   * "المتوفر فقط" always appear; "اشتراكات Plus" and "واجهات API" only when
   * the section actually contains matching cards. A tab with zero matches
   * never appears.
   */
  function renderFilterTabs(cards) {
    if (filterTabsEl) {
      filterTabsEl.remove();
      filterTabsEl = null;
    }
    if (filterEmptyEl) {
      filterEmptyEl.remove();
      filterEmptyEl = null;
    }
    if (!grid || !grid.parentNode || cards.length === 0) return;
    const hasPlus = cards.some(function (card) { return card.__filter && card.__filter.plus; });
    const hasApi = cards.some(function (card) { return card.__filter && card.__filter.api; });
    const bar = el("div", "filter-tabs");
    bar.setAttribute("role", "tablist");
    bar.setAttribute("aria-label", "تصفية المنتجات");
    const tabs = [
      { key: "all", label: "الكل" },
      { key: "available", label: "المتوفر فقط" },
    ];
    if (hasPlus) tabs.push({ key: "plus", label: "اشتراكات Plus" });
    if (hasApi) tabs.push({ key: "api", label: "واجهات API" });
    tabs.forEach(function (tab, tabIndex) {
      const button = el("button", "filter-tab", tab.label);
      button.type = "button";
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", tabIndex === 0 ? "true" : "false");
      if (tabIndex === 0) button.classList.add("is-active");
      button.addEventListener("click", function () {
        bar.querySelectorAll(".filter-tab").forEach(function (other) {
          const isActive = other === button;
          other.classList.toggle("is-active", isActive);
          other.setAttribute("aria-selected", isActive ? "true" : "false");
        });
        cards.forEach(function (card) {
          const flags = card.__filter || {};
          card.hidden = tab.key === "all" ? false :
            tab.key === "available" ? !flags.available :
            tab.key === "plus" ? !flags.plus : !flags.api;
        });
        // "Available only": a visible variant card whose selection is not
        // orderable must switch to an available variant instead of keeping
        // showing the out-of-stock one. "الكل" (and Plus/API) leave the
        // selection exactly as the buyer left it.
        if (tab.key === "available") {
          cards.forEach(function (card) {
            if (!card.hidden && typeof card.__selectAvailable === "function") card.__selectAvailable();
          });
        }
        // Show the empty-state notice exactly when the active filter (other
        // than "All") leaves no visible card; hide it otherwise.
        if (filterEmptyEl) {
          const visibleCards = cards.filter(function (card) { return !card.hidden; }).length;
          filterEmptyEl.hidden = tab.key === "all" || visibleCards > 0;
        }
        // The header counts products in the section, which never changes
        // under a filter — so say how many cards the filter actually shows,
        // or the header disagrees with the grid (e.g. 37 cards shown under
        // "78 منتج"). "الكل" restores the plain product count.
        if (sectionMetaBase) {
          if (tab.key === "all") {
            meta.textContent = sectionMetaBase;
          } else {
            const visible = cards.filter(function (card) { return !card.hidden; }).length;
            meta.textContent = sectionMetaBase + " — " + countText(visible, "بطاقة معروضة", "بطاقتان معروضتان", "بطاقات معروضة", "بطاقةً معروضة");
          }
        }
      });
      bar.appendChild(button);
    });
    grid.parentNode.insertBefore(bar, grid);
    filterTabsEl = bar;
    // Empty-state notice for filtered views: a filter tab can leave a
    // section with zero visible cards (e.g. a single out-of-stock product
    // under "Available only"). Its wording names the filter — unlike the
    // empty-section state, which keeps "لا توجد منتجات في هذا القسم بعد.".
    const emptyNotice = el("p", "filter-empty", "لا توجد منتجات مطابقة لهذه التصفية — جرّب «الكل».");
    emptyNotice.hidden = true;
    grid.parentNode.insertBefore(emptyNotice, grid);
    filterEmptyEl = emptyNotice;
  }

  /* ------------------------------------------------------------ states */

  function showState(message, isError, retry, loading) {
    state.textContent = "";
    state.className = isError ? "state state--error" : "state";
    state.hidden = false;
    grid.hidden = true;
    if (loading) {
      state.appendChild(el("div", "spinner")).setAttribute("aria-hidden", "true");
    }
    state.appendChild(el("p", null, message));
    if (retry) {
      const button = el("button", null, "إعادة المحاولة");
      button.type = "button";
      button.addEventListener("click", load);
      state.appendChild(button);
    }
  }

  function hideState() {
    state.hidden = true;
  }

  /* ------------------------------------------------------------ views */

  function renderSectionNav(group) {
    if (!groupNav) return;
    groupNav.textContent = "";
    if (!group) {
      groupNav.hidden = true;
      return;
    }
    groupNav.hidden = false;

    const parent = group.parentId
      ? groups.find(function (candidate) { return candidate.id === group.parentId; })
      : null;
    const back = el(
      "a",
      "group-back",
      parent ? "→ الرجوع إلى " + (parent.name || "القسم") : "→ الرجوع إلى كل الأقسام",
    );
    back.href = parent ? groupHref(parent) : "#";
    if (!parent) {
      back.addEventListener("click", function (event) {
        event.preventDefault();
        goHome();
      });
    }
    groupNav.appendChild(back);

    // A nested section still offers a one-tap way back to the whole catalogue.
    if (parent) {
      const home = el("a", "group-back", "كل الأقسام");
      home.href = "#";
      home.addEventListener("click", function (event) {
        event.preventDefault();
        goHome();
      });
      groupNav.appendChild(home);
    }

    // No product count in this pill any more: the grey line below it
    // (catalogue-meta) already says "N منتج في <section>", and repeating
    // the same number in the pill doubled the heading. The count — and the
    // "— N بطاقة معروضة" suffix under a filter — lives on that line only.
    groupNav.appendChild(el("span", "group-nav__title", group.name || "قسم"));
    if (popularSet.has(group.id)) {
      const popularBadge = el("span", "badge badge--popular", "🔥 الأكثر طلبًا");
      popularBadge.title = POPULAR_BADGE_TITLE;
      groupNav.appendChild(popularBadge);
    }
  }

  /**
   * Mounts cards in batches of three. On desktop the wrapper is
   * `display: contents`, so its three cards are exactly one row; on a phone
   * a section batch stays a visible block of three, while product batches
   * stay `display: contents` inside the compact two-per-row grid.
   */
  function renderCards(cards) {
    grid.textContent = "";
    for (let index = 0; index < cards.length; index += 3) {
      const triplet = el("div", "triplet-group");
      cards.slice(index, index + 3).forEach(function (card) {
        triplet.appendChild(card);
      });
      grid.appendChild(triplet);
    }
  }

  function renderSections() {
    grid.classList.remove("grid--products");
    if (filterTabsEl) {
      filterTabsEl.remove();
      filterTabsEl = null;
    }
    if (subgroupBlock) subgroupBlock.hidden = true;
    if (subgroupGrid) subgroupGrid.replaceChildren();
    renderSectionNav(null);

    const roots = groups.filter(isRootGroup);
    // The total is the API's independent active-product count, NOT a sum of
    // the sections on this page: a sum silently drops unlinked products and
    // once read 1,299 while the list endpoint said 1,300. While any product
    // is unlinked the line says so outright — the total includes them, and
    // they have their own section card at the end of the list.
    const total = typeof catalogTotalActiveProducts === "number"
      ? catalogTotalActiveProducts
      : groups.reduce(function (sum, group) {
          return sum + (group.products || []).length;
        }, 0);

    renderCards(roots.map(buildGroupCard));

    grid.hidden = roots.length === 0;

    if (roots.length === 0) {
      showState("لا توجد أقسام متاحة الآن.", false, true, false);
      meta.textContent = "";
      meta.title = "";
      sectionMetaBase = "";
      return;
    }

    hideState();
    meta.textContent = countText(roots.length, "قسم", "قسمان", "أقسام", "قسمًا") + " · " + countText(total, "منتج", "منتجان", "منتجات", "منتجًا")
      + (catalogUnlinkedCount > 0 ? " · " + catalogUnlinkedCount + " غير مصنّفة" : "");
    meta.title = "عدد المنتجات النشطة حسب قائمة الأقسام (/api/groups)";
    sectionMetaBase = "";
    document.title = "fluxo.store — أقسام المنتجات";
  }

  function renderGroup(group) {
    grid.classList.add("grid--products");
    renderSectionNav(group);

    const children = childrenOf(group.id);
    if (subgroupBlock && subgroupGrid) {
      subgroupBlock.hidden = children.length === 0;
      subgroupGrid.replaceChildren(...children.map(buildGroupCard));
    }

    // The section must read from the cheapest product to the most expensive.
    const products = (Array.isArray(group.products) ? group.products.slice() : [])
      .sort(function (a, b) { return priceValue(a) - priceValue(b); });
    // One card per base product: durations and providers of the same base
    // become pills inside the card instead of separate repeated cards.
    const variantGroups = groupVariants(products);
    const cards = variantGroups.map(function (variantGroup) {
      if (variantGroup.items.length > 1) return buildVariantCard(variantGroup);
      return buildProductCard(variantGroup.items[0].product);
    });
    cards.forEach(function (card, index) {
      const variantGroup = variantGroups[index];
      const baseLower = variantGroup.base.toLowerCase();
      card.__filter = {
        available: variantGroup.items.some(function (item) { return isAvailable(item.product) || isOnRequest(item.product); }),
        plus: baseLower.indexOf("plus") !== -1,
        api: baseLower.indexOf("api") !== -1,
      };
    });
    renderFilterTabs(cards);
    renderCards(cards);

    grid.hidden = products.length === 0;

    if (products.length === 0 && children.length === 0) {
      showState("لا توجد منتجات في هذا القسم بعد.", false, false, false);
      meta.textContent = "";
      sectionMetaBase = "";
    } else {
      hideState();
      const parts = [];
      if (children.length) parts.push(countText(children.length, "قسم فرعي", "قسمان فرعيان", "أقسام فرعية", "قسمًا فرعيًا"));
      // Direct products only: this page lists group.products and nothing
      // else, so the count says "مباشر" instead of borrowing the subtree.
      if (products.length) parts.push(countText(products.length, "منتج مباشر", "منتجان مباشران", "منتجات مباشرة", "منتجًا مباشرًا"));
      meta.textContent = parts.join(" · ") + " في " + (group.name || "هذا القسم");
      sectionMetaBase = meta.textContent;
    }
    document.title = (group.name || "قسم") + " — fluxo.store";

    // Opening a section from a scrolled-down card list should start at its
    // first product, not halfway down the grid that replaces the cards.
    if (typeof window.scrollTo === "function") window.scrollTo(0, 0);
  }

  /* ------------------------------------------------------------ routing */

  /** `#group=<id>` → id, anything else → null (the sections page). */
  function idFromHash() {
    const match = /^#group=(.+)$/.exec(window.location.hash || "");
    if (!match) return null;
    try {
      return decodeURIComponent(match[1]);
    } catch (error) {
      void error;
      return match[1];
    }
  }

  function applyRoute() {
    const id = idFromHash();
    if (!id) {
      renderSections();
      return;
    }
    const group = groups.find(function (candidate) {
      return candidate.id === id;
    });
    if (!group) {
      // A stale or hand-typed link: land on the sections page instead of a
      // blank one, and drop the dead id so the address bar tells the truth.
      // replaceState keeps this repair out of the back-button history.
      if (window.history && typeof window.history.replaceState === "function") {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      }
      renderSections();
      return;
    }
    renderGroup(group);
  }

  /* -------------------------------------------------------------- data */

  function attachHeaderWhatsapp() {
    if (!headerWa) return;
    const href = whatsappHref("مرحباً، أحتاج مساعدة بخصوص منتجات fluxo.store");
    if (!href) return;
    headerWa.href = href;
    headerWa.target = "_blank";
    headerWa.hidden = false;
  }

  function loadSupport() {
    return fetch("/api/support", { headers: { Accept: "application/json" } })
      .then(function (response) {
        return response.ok ? response.json() : null;
      })
      .then(function (payload) {
        const support = payload && (payload.support || payload);
        whatsappNumber = normaliseNumber(support && support.whatsapp);
        attachHeaderWhatsapp();
      })
      .catch(function () {
        whatsappNumber = null;
      });
  }

  function loadGroups() {
    return fetch("/api/groups", { headers: { Accept: "application/json" } })
      .then(function (response) {
        if (!response.ok) throw new Error("groups HTTP " + response.status);
        return response.json();
      })
      .then(function (payload) {
        const list = payload && Array.isArray(payload.groups) ? payload.groups : [];
        groups = list.filter(function (group) {
          return group && group.id && (group.isVisible === undefined || group.isVisible === true);
        });
        // Same-response totals: the home meta reads these, never a re-sum.
        catalogTotalActiveProducts = payload && typeof payload.totalActiveProducts === "number"
          ? payload.totalActiveProducts
          : null;
        catalogUnlinkedCount = payload && typeof payload.unlinkedCount === "number"
          ? payload.unlinkedCount
          : 0;
      });
  }

  // Derived popular badge, fetched with the catalogue. A failed fetch leaves
  // the set empty — no data, no badge — instead of falling back to any
  // manual flag (none exists any more).
  function loadPopular() {
    return fetch("/api/popular-groups", { headers: { Accept: "application/json" } })
      .then(function (response) {
        if (!response.ok) throw new Error("popular-groups HTTP " + response.status);
        return response.json();
      })
      .then(function (payload) {
        const list = payload && Array.isArray(payload.popularGroups) ? payload.popularGroups : [];
        popularSet = new Set(list.map(function (row) { return row && row.groupId; }).filter(Boolean));
      })
      .catch(function () {
        popularSet = new Set();
      });
  }

  function load() {
    showState("جارٍ تحميل الأقسام…", false, false, true);
    Promise.all([loadSupport(), loadGroups(), loadPopular()])
      .then(function () {
        applyRoute();
      })
      .catch(function () {
        showState("تعذّر تحميل الأقسام الآن. حاول مرة أخرى.", true, true);
        meta.textContent = "";
      });
  }

  window.addEventListener("hashchange", applyRoute);
  window.addEventListener("popstate", applyRoute);

  load();
})();
