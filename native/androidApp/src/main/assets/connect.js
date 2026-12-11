"use strict";

(function () {
  const api = window.AgyAndroidShell;
  const appVersionEl = document.getElementById("app-version");
  const profilesSectionEl = document.getElementById("profiles-section");
  const profilesListEl = document.getElementById("profiles-list");
  const formEl = document.getElementById("profile-form");
  const formHeadingEl = document.getElementById("form-heading");
  const nameInput = document.getElementById("profile-name");
  const urlInput = document.getElementById("profile-url");
  const headersInput = document.getElementById("profile-headers");
  const headersDisclosureEl = document.getElementById("headers-disclosure");
  const statusEl = document.getElementById("status-msg");
  const testBtn = document.getElementById("test-btn");
  const cancelEditBtn = document.getElementById("cancel-edit-btn");
  const backActiveBtn = document.getElementById("back-active-btn");
  const saveConnectBtn = document.getElementById("save-connect-btn");

  let editingId = null;
  let testSeq = 0;
  const pendingTests = new Map();

  function haptic(kind) {
    try {
      api?.haptic?.(kind);
    } catch {
      // Ignore unavailable haptic bridge
    }
  }

  window.__onAgyTestConnection = function (reqId, resultJson) {
    const cb = pendingTests.get(reqId);
    if (!cb) return;
    pendingTests.delete(reqId);
    try {
      const parsed = typeof resultJson === "string" ? JSON.parse(resultJson) : resultJson;
      cb(parsed);
    } catch {
      cb({ ok: false, message: "Invalid connection test response." });
    }
  };

  function showStatus(text, kind) {
    statusEl.textContent = text;
    statusEl.className = "status-msg" + (kind === "ok" ? " is-ok" : kind === "err" ? " is-err" : "");
    statusEl.hidden = !text;
  }

  function resetForm() {
    editingId = null;
    formHeadingEl.textContent = "Server Connection";
    nameInput.value = "";
    urlInput.value = "";
    headersInput.value = "";
    if (headersDisclosureEl) headersDisclosureEl.open = false;
    cancelEditBtn.hidden = true;
    saveConnectBtn.textContent = "Connect";
  }

  function startEdit(profile) {
    editingId = profile.id;
    formHeadingEl.textContent = `Edit Server: ${profile.name}`;
    nameInput.value = profile.name || "";
    urlInput.value = profile.url || "";
    headersInput.value = profile.headersText || "";
    if (headersDisclosureEl) {
      headersDisclosureEl.open = Boolean(profile.headersText && profile.headersText.trim());
    }
    cancelEditBtn.hidden = false;
    saveConnectBtn.textContent = "Save & Connect";
    showStatus("", "");
    urlInput.focus();
  }

  function callStateApi(fn) {
    const raw = fn();
    if (typeof raw === "string") {
      return JSON.parse(raw);
    }
    return raw;
  }

  function renderState(state) {
    if (state?.appVersion) {
      appVersionEl.textContent = `v${state.appVersion}`;
    }

    const profiles = Array.isArray(state?.profiles) ? state.profiles : [];
    const hasActive = Boolean(
      state?.activeProfileId && profiles.some((p) => p.id === state.activeProfileId),
    );
    if (backActiveBtn) {
      backActiveBtn.hidden = !hasActive;
    }

    profilesListEl.textContent = "";
    profilesSectionEl.hidden = profiles.length === 0;

    for (const profile of profiles) {
      const isActive = profile.id === state.activeProfileId;
      const row = document.createElement("div");
      row.className = "profile-row" + (isActive ? " is-active" : "");

      const main = document.createElement("div");
      main.className = "profile-main";

      const nameLine = document.createElement("div");
      nameLine.className = "profile-name-line";

      const nameEl = document.createElement("span");
      nameEl.className = "profile-name";
      nameEl.textContent = profile.name;
      nameLine.appendChild(nameEl);

      if (isActive) {
        const activeTag = document.createElement("span");
        activeTag.className = "profile-tag is-active";
        activeTag.textContent = "Active";
        nameLine.appendChild(activeTag);
      }

      if (profile.headerCount > 0) {
        const hdrTag = document.createElement("span");
        hdrTag.className = "profile-tag";
        hdrTag.textContent = `${profile.headerCount} header${profile.headerCount === 1 ? "" : "s"}`;
        nameLine.appendChild(hdrTag);
      }

      const urlEl = document.createElement("div");
      urlEl.className = "profile-url";
      urlEl.textContent = profile.url;

      main.appendChild(nameLine);
      main.appendChild(urlEl);

      const actions = document.createElement("div");
      actions.className = "profile-actions";

      const connectBtn = document.createElement("button");
      connectBtn.type = "button";
      connectBtn.className = "primary";
      connectBtn.textContent = "Connect";
      connectBtn.addEventListener("click", () => {
        connectBtn.disabled = true;
        haptic("tap");
        try {
          api.connectProfile(profile.id);
        } catch (err) {
          haptic("reject");
          showStatus(err?.message || "Failed to connect.", "err");
          connectBtn.disabled = false;
        }
      });

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.textContent = "Edit";
      editBtn.addEventListener("click", () => {
        haptic("tick");
        startEdit(profile);
      });

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "danger";
      deleteBtn.textContent = "Delete";
      deleteBtn.addEventListener("click", () => {
        deleteBtn.disabled = true;
        haptic("reject");
        try {
          const next = callStateApi(() => api.deleteProfile(profile.id));
          if (editingId === profile.id) resetForm();
          renderState(next);
        } catch (err) {
          showStatus(err?.message || "Failed to delete profile.", "err");
          deleteBtn.disabled = false;
        }
      });

      actions.appendChild(connectBtn);
      actions.appendChild(editBtn);
      actions.appendChild(deleteBtn);

      row.appendChild(main);
      row.appendChild(actions);
      profilesListEl.appendChild(row);
    }
  }

  function init() {
    if (!api) {
      showStatus("Android shell bridge unavailable outside local app context.", "err");
      return;
    }
    try {
      renderState(callStateApi(() => api.getState()));
    } catch (err) {
      showStatus(err?.message || "Failed to load saved servers.", "err");
    }
  }

  testBtn.addEventListener("click", () => {
    if (!api) return;
    testBtn.disabled = true;
    haptic("tap");
    showStatus("Checking server reachability…", "");
    const reqId = `t_${++testSeq}`;
    pendingTests.set(reqId, (res) => {
      testBtn.disabled = false;
      haptic(res?.ok ? "confirm" : "reject");
      showStatus(res?.message || "Connection check finished.", res?.ok ? "ok" : "err");
    });
    try {
      api.testConnectionAsync(
        reqId,
        JSON.stringify({
          url: urlInput.value,
          headersText: headersInput.value,
        }),
      );
    } catch (err) {
      pendingTests.delete(reqId);
      testBtn.disabled = false;
      haptic("reject");
      showStatus(err?.message || "Connection test failed.", "err");
    }
  });

  cancelEditBtn.addEventListener("click", () => {
    haptic("tick");
    resetForm();
    showStatus("", "");
  });

  backActiveBtn?.addEventListener("click", () => {
    if (!api) return;
    haptic("tick");
    backActiveBtn.disabled = true;
    api.retryActive();
  });

  formEl.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!api) return;
    saveConnectBtn.disabled = true;
    showStatus("", "");
    try {
      const res = callStateApi(() =>
        api.saveProfile(
          JSON.stringify({
            id: editingId,
            name: nameInput.value,
            url: urlInput.value,
            headersText: headersInput.value,
            connect: true,
          }),
        ),
      );
      if (res?.error) {
        haptic("reject");
        showStatus(res.error, "err");
        saveConnectBtn.disabled = false;
      } else {
        haptic("confirm");
      }
    } catch (err) {
      haptic("reject");
      showStatus(err?.message || "Could not connect to server.", "err");
      saveConnectBtn.disabled = false;
    }
  });

  init();
})();
