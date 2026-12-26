// Language toggle shared by the Daily Beat support and privacy pages (same behavior as the LP).
(function () {
  var root = document.documentElement;
  var buttons = document.querySelectorAll("[data-set-lang]");
  function apply(lang) {
    root.setAttribute("data-lang", lang);
    root.setAttribute("lang", lang);
    buttons.forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.setLang === lang)); });
  }
  var saved = null;
  // ?lang=en / ?lang=ja in a shared link wins, and carries over to other pages in the same tab.
  var asked = (/[?&]lang=(ja|en)(?=&|$)/.exec(location.search) || [])[1];
  try {
    if (asked) sessionStorage.setItem("lang", asked);
    saved = asked || sessionStorage.getItem("lang") || localStorage.getItem("lang");
  } catch (e) { saved = asked || null; }
  apply(saved || ((navigator.language || "ja").toLowerCase().startsWith("ja") ? "ja" : "en"));
  buttons.forEach(function (b) {
    b.addEventListener("click", function () {
      apply(b.dataset.setLang);
      try { localStorage.setItem("lang", b.dataset.setLang); sessionStorage.removeItem("lang"); } catch (e) {}
      if (asked) history.replaceState(null, "", location.href.replace(/([?&]lang=)(ja|en)/, "$1" + b.dataset.setLang));
    });
  });
})();
