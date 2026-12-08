"use strict";

(function () {
  const api = window.agyDesktop;
  const appVersionEl = document.getElementById("app-version");
  const encBannerEl = document.getElementById("encryption-banner");
  const encTextEl = document.getElementById("encryption-text");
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

  let editingId = null;
  let currentState = null;

  function showStatus(text, kind) {
    statusEl.textContent = text;
    statusEl.className = "status-msg" + (kind === "ok" ? " is-ok" : kind === "err" ? " is-err" : "");
    statusEl.hidden = !text;
  }

  function renderEncryption(enc) {
    if (!enc) return;
    if (enc.encrypted) {
      encBannerEl.className = "enc-banner is-encrypted";
      encTextEl.textContent = `Custom header storage encrypted via OS keyring (${enc.backend}).`;
    } else {
      encBannerEl.className = "enc-banner is-warning";
      encTextEl.textContent =
        enc.warning ||
        `OS keyring unavailable (${enc.backend || "plaintext"}); custom headers are stored unencrypted with 0600 permissions.`;
    }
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

  function renderProfiles(state) {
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
        const encLabel = profile.headersEncryptedOnDisk ? "keyring" : "0600 plaintext";
        hdrTag.textContent = `${profile.headerCount} header${profile.headerCount === 1 ? "" : "s"} · ${encLabel}`;
        nameLine.appendChild(hdrTag);
      }

      if (profile.headerDecryptError) {
        const errTag = document.createElement("span");
        errTag.className = "profile-tag";
        errTag.textContent = "Header decrypt error";
        nameLine.appendChild(errTag);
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
      connectBtn.addEventListener("click", async () => {
        connectBtn.disabled = true;
        try {
          await api.connectProfile(profile.id);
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
      deleteBtn.addEventListener("click", async () => {
        deleteBtn.disabled = true;
        try {
          currentState = await api.deleteProfile(profile.id);
          if (editingId === profile.id) resetForm();
          renderProfiles(currentState);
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

  async function init() {
    if (!api) {
      showStatus("Desktop bridge unavailable outside local app context.", "err");
      return;
    }
    try {
      currentState = await api.getState();
      if (currentState?.appVersion) {
        appVersionEl.textContent = `v${currentState.appVersion}`;
      }
      renderEncryption(currentState?.encryption);
      renderProfiles(currentState);
    } catch (err) {
      showStatus(err?.message || "Failed to load saved profiles.", "err");
    }
  }

  testBtn.addEventListener("click", async () => {
    if (!api) return;
    testBtn.disabled = true;
    showStatus("Checking server reachability…", "");
    try {
      const res = await api.testConnection({
        url: urlInput.value,
        headersText: headersInput.value,
      });
      showStatus(res.message, res.ok ? "ok" : "err");
    } catch (err) {
      showStatus(err?.message || "Connection test failed.", "err");
    } finally {
      testBtn.disabled = false;
    }
  });

  cancelEditBtn.addEventListener("click", () => {
    resetForm();
    showStatus("", "");
  });

  formEl.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!api) return;
    saveConnectBtn.disabled = true;
    showStatus("", "");
    try {
      await api.saveProfile({
        id: editingId,
        name: nameInput.value,
        url: urlInput.value,
        headersText: headersInput.value,
        connect: true,
      });
    } catch (err) {
      showStatus(err?.message || "Could not save profile.", "err");
      saveConnectBtn.disabled = false;
    }
  });

  init();
})();
