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
  const statusEl = document.getElementById("status-msg");
  const testBtn = document.getElementById("test-btn");
  const cancelEditBtn = document.getElementById("cancel-edit-btn");
  const saveConnectBtn = document.getElementById("save-connect-btn");
  const toggleKeepAliveEl = document.getElementById("toggle-keepalive");
  const toggleBiometricEl = document.getElementById("toggle-biometric");
  const biometricRowEl = document.getElementById("biometric-row");

  let editingId = null;
  let currentState = null;
  let testSeq = 0;
  const pendingTests = new Map();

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
    formHeadingEl.textContent = "Add Server Profile";
    nameInput.value = "";
    urlInput.value = "";
    headersInput.value = "";
    cancelEditBtn.hidden = true;
    saveConnectBtn.textContent = "Save & Connect";
  }

  function startEdit(profile) {
    editingId = profile.id;
    formHeadingEl.textContent = `Edit Profile: ${profile.name}`;
    nameInput.value = profile.name || "";
    urlInput.value = profile.url || "";
    headersInput.value = profile.headersText || "";
    cancelEditBtn.hidden = false;
    saveConnectBtn.textContent = "Update & Connect";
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
    currentState = state;
    if (state?.appVersion) {
      appVersionEl.textContent = `v${state.appVersion}`;
    }
    toggleKeepAliveEl.checked = state?.backgroundKeepAliveEnabled !== false;
    toggleBiometricEl.checked = Boolean(state?.biometricLockEnabled);
    if (state?.biometricAvailable === false) {
      toggleBiometricEl.disabled = true;
      biometricRowEl.classList.add("is-disabled");
    } else {
      toggleBiometricEl.disabled = false;
      biometricRowEl.classList.remove("is-disabled");
    }

    const profiles = Array.isArray(state?.profiles) ? state.profiles : [];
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
        try {
          api.connectProfile(profile.id);
        } catch (err) {
          showStatus(err?.message || "Failed to connect.", "err");
          connectBtn.disabled = false;
        }
      });

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.textContent = "Edit";
      editBtn.addEventListener("click", () => startEdit(profile));

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "danger";
      deleteBtn.textContent = "Delete";
      deleteBtn.addEventListener("click", () => {
        deleteBtn.disabled = true;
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
      showStatus(err?.message || "Failed to load saved profiles.", "err");
    }
  }

  testBtn.addEventListener("click", () => {
    if (!api) return;
    testBtn.disabled = true;
    showStatus("Checking server reachability…", "");
    const reqId = `t_${++testSeq}`;
    pendingTests.set(reqId, (res) => {
      testBtn.disabled = false;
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
      showStatus(err?.message || "Connection test failed.", "err");
    }
  });

  cancelEditBtn.addEventListener("click", () => {
    resetForm();
    showStatus("", "");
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
        showStatus(res.error, "err");
        saveConnectBtn.disabled = false;
      }
    } catch (err) {
      showStatus(err?.message || "Could not save profile.", "err");
      saveConnectBtn.disabled = false;
    }
  });

  toggleKeepAliveEl.addEventListener("change", () => {
    if (!api) return;
    try {
      const next = callStateApi(() => api.setKeepAliveEnabled(Boolean(toggleKeepAliveEl.checked)));
      renderState(next);
    } catch {
      // Keep UI unchanged on error
    }
  });

  toggleBiometricEl.addEventListener("change", () => {
    if (!api) return;
    try {
      const next = callStateApi(() => api.setBiometricEnabled(Boolean(toggleBiometricEl.checked)));
      renderState(next);
    } catch {
      // Keep UI unchanged on error
    }
  });

  init();
})();
