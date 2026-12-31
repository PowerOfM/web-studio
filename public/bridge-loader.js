/**
 * Web Studio Visual Bridge Loader
 * Hosted centrally by Web Studio (/bridge-loader.js) so client websites only
 * need a 1-line iframe gate in <head> and all bridge-loading logic lives here.
 *
 * Optional attributes on the loader <script> tag:
 *   data-site-script="/assets/js/web-studio-site.js"
 *   data-allowed-origins="https://studio.greatby.design,http://localhost:5173"
 */
(function () {
  if (window.self === window.top) return;
  if (window.__WEB_STUDIO_BRIDGE_LOADER_RAN__) return;
  window.__WEB_STUDIO_BRIDGE_LOADER_RAN__ = true;

  var DEFAULT_ALLOWED = [
    "https://studio.greatby.design",
    "http://localhost:5173",
  ];
  var STORAGE_KEY = "__web_studio_origin";

  var currentScript = document.currentScript;
  var siteScript =
    (currentScript &&
      currentScript.dataset &&
      currentScript.dataset.siteScript) ||
    "";
  var allowedAttr =
    (currentScript &&
      currentScript.dataset &&
      currentScript.dataset.allowedOrigins) ||
    "";
  var allowed = allowedAttr
    ? allowedAttr
        .split(",")
        .map(function (s) {
          return s.trim();
        })
        .filter(Boolean)
    : DEFAULT_ALLOWED;

  var origin = "";
  try {
    // 1. Prefer ancestorOrigins (Chromium/Safari): always holds the parent
    //    Web Studio origin even after in-iframe link navigation in Browse mode.
    var ao = window.location.ancestorOrigins;
    if (ao && ao.length) {
      for (var i = 0; i < ao.length; i++) {
        if (allowed.indexOf(ao[i]) !== -1) {
          origin = ao[i];
          break;
        }
      }
    }

    // 2. Fallback to document.referrer only if its origin is explicitly allowed.
    if (!origin && document.referrer) {
      var refOrigin = new URL(document.referrer).origin;
      if (allowed.indexOf(refOrigin) !== -1) {
        origin = refOrigin;
      }
    }

    // 3. Persist verified origin in sessionStorage so browsers without
    //    ancestorOrigins (e.g. Firefox) retain it across in-iframe navigations.
    if (origin) {
      sessionStorage.setItem(STORAGE_KEY, origin);
    } else {
      var cached = sessionStorage.getItem(STORAGE_KEY) || "";
      if (allowed.indexOf(cached) !== -1) {
        origin = cached;
      }
    }
  } catch (e) {}

  if (!origin) return;

  document.documentElement.classList.add("web-studio-mode");

  var scripts = siteScript
    ? [siteScript, origin + "/bridge.js"]
    : [origin + "/bridge.js"];

  for (var j = 0; j < scripts.length; j++) {
    var s = document.createElement("script");
    s.src = scripts[j];
    s.async = false;
    document.head.appendChild(s);
  }
})();
