/**
 * Early panel bootstrap — embedded mode + opacity from URL.
 */
(function () {
  "use strict";

  var params = new URLSearchParams(location.search);
  if (params.get("mode") === "popup") {
    document.documentElement.classList.add("popup-mode");
    document.documentElement.classList.add("screenshot-mode");
  } else {
    document.documentElement.classList.add("embedded-mode");
    document.documentElement.classList.add("screenshot-mode");
    var opacity = Number(params.get("opacity"));
    if (!Number.isFinite(opacity)) opacity = 55;
    opacity = Math.max(5, Math.min(100, opacity));
    document.documentElement.style.setProperty("--panel-bg-alpha", String(opacity / 100));
  }
})();
