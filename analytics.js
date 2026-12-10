"use strict";

/**
 * fluxo.store — anonymous visitor + section-view tracker
 *
 * One request per page load, and one when the visible section changes. The
 * server owns the identity in an HttpOnly first-party cookie, so reopening the
 * site later updates the same Visitor row instead of creating a new user.
 * Reloading the same section is harmless: the database unique key ignores it.
 */
(function () {
  let lastGroupId = null;
  let lastPageKey = null;
  const DEVICE_KEY = "fluxo_device_id";

  /** Stable random id used only when the first-party cookie is unavailable. */
  function deviceId() {
    try {
      let value = localStorage.getItem(DEVICE_KEY);
      if (value && /^[A-Za-z0-9_-]{32,128}$/.test(value)) return value;
      const bytes = new Uint8Array(32);
      if (window.crypto && window.crypto.getRandomValues) {
        window.crypto.getRandomValues(bytes);
      } else {
        for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
      }
      value = Array.from(bytes).map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
      localStorage.setItem(DEVICE_KEY, value);
      return value;
    } catch (_error) {
      return null;
    }
  }

  function groupIdFromHash() {
    const match = /^#group=([^&]+)/.exec(window.location.hash || "");
    if (!match) return null;
    try {
      return decodeURIComponent(match[1]);
    } catch (_error) {
      return null;
    }
  }

  /** The server only accepts UUID section ids (assertUuid). The synthetic
   * "منتجات غير مصنّفة" section uses the non-UUID id "unlinked" on purpose,
   * so tracking it would 400 on every open without ever recording a view.
   * Treat a non-UUID hash as "no section": the device visit is still
   * counted, just not attributed to a section. */
  function isSectionId(value) {
    return typeof value === "string"
      && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  }

  function track(groupId) {
    const payload = groupId ? { groupId: groupId } : {};
    const id = deviceId();
    if (id) payload.deviceId = id;
    try {
      fetch("/api/analytics/visit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        credentials: "same-origin",
        keepalive: true,
      }).catch(function () {
        /* Analytics must never break the storefront. */
      });
    } catch (_error) {
      /* Older browsers without fetch simply do not report. */
    }
  }

  function sync() {
    const rawGroupId = groupIdFromHash();
    const groupId = isSectionId(rawGroupId) ? rawGroupId : null;
    const pageKey = window.location.pathname + window.location.search;

    if (groupId) {
      if (groupId !== lastGroupId) {
        lastGroupId = groupId;
        lastPageKey = pageKey;
        track(groupId);
      }
      return;
    }

    lastGroupId = null;
    if (pageKey !== lastPageKey) {
      lastPageKey = pageKey;
      track(null);
    }
  }

  sync();
  window.addEventListener("hashchange", sync);
})();
