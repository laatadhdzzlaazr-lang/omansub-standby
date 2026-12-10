/* ==========================================================================
   fluxo.store — light / dark clay theme
   ==========================================================================
   Loaded in <head> (not deferred) so the saved theme is applied before the
   first paint. The switch itself is wired after the DOM is ready; the CSS for
   it lives in clay.css next to the rest of the identity.
   ========================================================================== */

(function () {
  "use strict";

  const STORAGE_KEY = "fluxo_theme";
  const LIGHT_COLOR = "#FBF8FF";
  const DARK_COLOR = "#0D0718";
  const root = document.documentElement;
  const media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

  function readStored() {
    try {
      const value = localStorage.getItem(STORAGE_KEY);
      return value === "dark" || value === "light" ? value : null;
    } catch (_error) {
      return null;
    }
  }

  function initialTheme() {
    return readStored() || (media && media.matches ? "dark" : "light");
  }

  function buttonLabel(mode) {
    const english = String(root.lang || "ar").toLowerCase().indexOf("en") === 0;
    if (mode === "dark") {
      return english ? "Switch to light mode" : "التبديل إلى الوضع النهاري";
    }
    return english ? "Switch to dark mode" : "تفعيل الوضع الليلي";
  }

  function paintButtons(mode) {
    const buttons = document.querySelectorAll("[data-theme-toggle]");
    for (let i = 0; i < buttons.length; i += 1) {
      const button = buttons[i];
      const label = buttonLabel(mode);
      button.setAttribute("aria-pressed", mode === "dark" ? "true" : "false");
      button.setAttribute("aria-label", label);
      button.setAttribute("title", label);
    }
  }

  function applyTheme(mode, persist) {
    root.setAttribute("data-theme", mode);

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", mode === "dark" ? DARK_COLOR : LIGHT_COLOR);

    paintButtons(mode);

    if (persist) {
      try {
        localStorage.setItem(STORAGE_KEY, mode);
      } catch (_error) {
        /* Private mode with storage disabled: the theme still applies. */
      }
    }
  }

  function toggleTheme() {
    applyTheme(root.getAttribute("data-theme") === "dark" ? "light" : "dark", true);
  }

  applyTheme(initialTheme(), false);

  function wire() {
    paintButtons(root.getAttribute("data-theme") || "light");

    document.addEventListener("click", function (event) {
      const button = event.target && event.target.closest
        ? event.target.closest("[data-theme-toggle]")
        : null;
      if (button) toggleTheme();
    });

    /* The language buttons change <html lang> later; refresh the Arabic or
       English accessible label without changing the chosen theme. */
    window.addEventListener("fluxo:language", function () {
      paintButtons(root.getAttribute("data-theme") || "light");
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", wire);
  } else {
    wire();
  }

  /* Follow the operating system only while the visitor has not chosen. */
  if (media && media.addEventListener) {
    media.addEventListener("change", function (event) {
      if (!readStored()) applyTheme(event.matches ? "dark" : "light", false);
    });
  }

  window.fluxoTheme = {
    refresh: function () {
      paintButtons(root.getAttribute("data-theme") || "light");
    },
  };
})();
