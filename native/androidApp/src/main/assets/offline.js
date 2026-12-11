"use strict";

(function () {
  const api = window.AgyAndroidShell;
  const appVersionEl = document.getElementById("app-version");
  const targetEl = document.getElementById("offline-target");
  const detailEl = document.getElementById("error-detail");
  const switchBtn = document.getElementById("switch-btn");
  const retryBtn = document.getElementById("retry-btn");

  function haptic(kind) {
    try {
      api?.haptic?.(kind);
    } catch {
      // Ignore unavailable haptic bridge
    }
  }

  function init() {
    if (!api) return;
    try {
      const state = JSON.parse(api.getState());
      if (state?.appVersion) {
        appVersionEl.textContent = `v${state.appVersion}`;
      }
      const err = state?.lastLoadError;
      if (err?.url) {
        targetEl.textContent = err.url;
      }
      if (err?.errorDescription || err?.errorCode != null) {
        const codePart = err.errorCode != null ? ` (${err.errorCode})` : "";
        detailEl.textContent = `${err.errorDescription || "Connection error"}${codePart}`;
      }
    } catch {
      // Keep default offline text
    }
  }

  retryBtn.addEventListener("click", () => {
    if (!api) return;
    haptic("tap");
    retryBtn.disabled = true;
    api.retryActive();
  });

  switchBtn.addEventListener("click", () => {
    if (!api) return;
    haptic("tick");
    switchBtn.disabled = true;
    api.openConnect();
  });

  init();
})();
