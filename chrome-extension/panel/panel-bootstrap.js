/**
 * Early panel bootstrap — must run before CSS (embedded mode + opacity from URL).
 */
(function () {
  "use strict";

  var params = new URLSearchParams(location.search);
  if (params.get("mode") === "popup") {
    document.documentElement.classList.add("popup-mode");
  } else if (params.get("embedded") === "1") {
    document.documentElement.classList.add("embedded-mode");
    var opacity = Number(params.get("opacity"));
    if (!Number.isFinite(opacity)) opacity = 55;
    opacity = Math.max(5, Math.min(100, opacity));
    document.documentElement.style.setProperty("--panel-bg-alpha", String(opacity / 100));
  }
})();
