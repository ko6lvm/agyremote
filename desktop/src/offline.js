"use strict";

(function () {
  const api = window.agyDesktop;
  const appVersionEl = document.getElementById("app-version");
  const targetEl = document.getElementById("offline-target");
  const detailEl = document.getElementById("error-detail");
  const switchBtn = document.getElementById("switch-btn");
  const retryBtn = document.getElementById("retry-btn");

  async function init() {
    if (!api) return;
    try {
      const state = await api.getState();
      if (state?.appVersion) {
        appVersionEl.textContent = `v${state.appVersion}`;
      }
      const err = state?.lastLoadError;
      if (err?.url) {
        targetEl.textContent = err.url;
      }
      if (err?.errorDescription || err?.errorCode) {
        const codePart = err.errorCode != null ? ` (${err.errorCode})` : "";
        detailEl.textContent = `${err.errorDescription || "Connection error"}${codePart}`;
      }
    } catch {
      // Keep default offline text
    }
  }

  retryBtn.addEventListener("click", async () => {
    if (!api) return;
    retryBtn.disabled = true;
    await api.retryActiveProfile();
  });

  switchBtn.addEventListener("click", async () => {
    if (!api) return;
    switchBtn.disabled = true;
    await api.openConnectScreen();
  });

  init();
})();
