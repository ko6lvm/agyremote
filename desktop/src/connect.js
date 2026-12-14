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
  const updatesDetailsEl = document.getElementById("updates-details");
  const updateChannelTagEl = document.getElementById("update-channel-tag");
  const updateStatusTagEl = document.getElementById("update-status-tag");
  const checkUpdatesBtn = document.getElementById("check-updates-btn");
  const installUpdateBtn = document.getElementById("install-update-btn");
  const openDownloadsBtn = document.getElementById("open-downloads-btn");
  const updateStatusMsgEl = document.getElementById("update-status-msg");
  const updateFeedUrlInput = document.getElementById("update-feed-url");
  const updateFeedHintEl = document.getElementById("update-feed-hint");
  const updateChannelSelect = document.getElementById("update-channel-select");
  const updateAutocheckInput = document.getElementById("update-autocheck");
  const updateLastCheckedEl = document.getElementById("update-last-checked");
  const saveUpdateBtn = document.getElementById("save-update-btn");

  let editingId = null;
  let currentState = null;
  let updateFormInitialized = false;
  let currentDownloadPageUrl = "";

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

  function formatBytesCompact(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "";
    const mb = bytes / (1024 * 1024);
    if (mb >= 1) return `${mb.toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function showUpdateStatus(text, kind) {
    if (!updateStatusMsgEl) return;
    updateStatusMsgEl.textContent = text;
    updateStatusMsgEl.className = "status-msg" + (kind === "ok" ? " is-ok" : kind === "err" ? " is-err" : "");
    updateStatusMsgEl.hidden = !text;
  }

  function renderUpdateState(updateState) {
    if (!updateState || !updatesDetailsEl) return;

    const effChannel = updateState.effectiveChannel || "stable";
    updateChannelTagEl.textContent = effChannel;

    const defaultChan = updateState.buildDefaults?.channel || "stable";
    const defaultOpt = updateChannelSelect.querySelector('option[value=""]');
    if (defaultOpt) {
      defaultOpt.textContent = `Default (${defaultChan})`;
    }

    if (!updateFormInitialized) {
      updateFeedUrlInput.value = updateState.settings?.feedUrlOverride || "";
      updateChannelSelect.value = updateState.settings?.channel || "";
      updateAutocheckInput.checked = Boolean(updateState.settings?.autoCheckOnStartup);
      updateFormInitialized = true;
    }

    if (updateState.buildDefaults?.feedUrl) {
      updateFeedUrlInput.placeholder = updateState.buildDefaults.feedUrl;
      updateFeedHintEl.textContent = `Default build feed: ${updateState.buildDefaults.feedUrl} (leave blank to use default).`;
    } else {
      updateFeedUrlInput.placeholder = "https://updates.example.com";
      updateFeedHintEl.textContent = "Enter your custom HTTPS update URL (e.g. Cloudflare R2 bucket custom domain).";
    }

    currentDownloadPageUrl = updateState.downloadPageUrl || "";
    openDownloadsBtn.hidden = !currentDownloadPageUrl;

    if (updateState.lastCheckedAt) {
      const dt = new Date(updateState.lastCheckedAt);
      updateLastCheckedEl.textContent = Number.isFinite(dt.getTime())
        ? `Last checked ${dt.toLocaleTimeString()}`
        : "";
    } else {
      updateLastCheckedEl.textContent = "";
    }

    const busy = Boolean(updateState.busy);
    checkUpdatesBtn.disabled = busy;
    saveUpdateBtn.disabled = busy;
    installUpdateBtn.disabled = busy;

    const avail = updateState.availableUpdate;
    if (avail && avail.version) {
      installUpdateBtn.hidden = false;
      installUpdateBtn.textContent =
        updateState.status === "downloading"
          ? "Downloading…"
          : `Download & Install v${avail.version}`;
    } else {
      installUpdateBtn.hidden = true;
    }

    switch (updateState.status) {
      case "checking":
        updateStatusTagEl.textContent = "Checking…";
        updateStatusTagEl.className = "profile-tag";
        showUpdateStatus("Checking for desktop updates…", "");
        break;
      case "downloading": {
        const prog = updateState.downloadProgress;
        const pct = prog && Number.isFinite(prog.ratio) ? Math.round(prog.ratio * 100) : 0;
        const sizeLabel =
          prog && Number.isFinite(prog.totalBytes)
            ? ` (${formatBytesCompact(prog.downloadedBytes)} / ${formatBytesCompact(prog.totalBytes)})`
            : "";
        updateStatusTagEl.textContent = `${pct}%`;
        updateStatusTagEl.className = "profile-tag is-active";
        showUpdateStatus(`Downloading & verifying ${avail?.filename || "installer"}… ${pct}%${sizeLabel}`, "");
        break;
      }
      case "downloaded":
        updateStatusTagEl.textContent = "Ready";
        updateStatusTagEl.className = "profile-tag is-active";
        showUpdateStatus(`Downloaded and verified v${avail?.version || ""}. Follow the prompt to finish installing.`, "ok");
        break;
      case "available":
        updateStatusTagEl.textContent = `v${avail?.version || ""} available`;
        updateStatusTagEl.className = "profile-tag is-active";
        showUpdateStatus(
          `Update available: v${avail?.version || ""} (${avail?.filename || ""}${avail?.size ? " · " + formatBytesCompact(avail.size) : ""}).`,
          "ok",
        );
        break;
      case "up_to_date":
        updateStatusTagEl.textContent = "Up to date";
        updateStatusTagEl.className = "profile-tag";
        showUpdateStatus(`AgyRemote v${currentState?.appVersion || ""} (${effChannel}) is up to date.`, "ok");
        break;
      case "unconfigured":
        updateStatusTagEl.textContent = "No link set";
        updateStatusTagEl.className = "profile-tag";
        showUpdateStatus("Enter an Update Feed URL below and save to enable updates.", "");
        break;
      case "error":
        updateStatusTagEl.textContent = "Error";
        updateStatusTagEl.className = "profile-tag";
        showUpdateStatus(updateState.error || "Update check failed.", "err");
        break;
      default:
        updateStatusTagEl.textContent = updateState.effectiveFeedUrl ? "Ready" : "Not configured";
        updateStatusTagEl.className = "profile-tag";
        showUpdateStatus("", "");
        break;
    }
  }

  async function init() {
    if (!api) {
      showStatus("Desktop bridge unavailable outside local app context.", "err");
      return;
    }
    if (typeof api.onUpdateState === "function") {
      api.onUpdateState((nextUpdateState) => renderUpdateState(nextUpdateState));
    }
    try {
      currentState = await api.getState();
      if (currentState?.appVersion) {
        appVersionEl.textContent = `v${currentState.appVersion}`;
      }
      renderEncryption(currentState?.encryption);
      renderProfiles(currentState);
      if (currentState?.update) {
        renderUpdateState(currentState.update);
      }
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

  if (saveUpdateBtn) {
    saveUpdateBtn.addEventListener("click", async () => {
      if (!api || typeof api.saveUpdateSettings !== "function") return;
      saveUpdateBtn.disabled = true;
      try {
        const nextUpdateState = await api.saveUpdateSettings({
          feedUrlOverride: updateFeedUrlInput.value,
          channel: updateChannelSelect.value,
          autoCheckOnStartup: updateAutocheckInput.checked,
        });
        updateFormInitialized = false;
        renderUpdateState(nextUpdateState);
        showUpdateStatus("Update settings saved.", "ok");
      } catch (err) {
        showUpdateStatus(err?.message || "Could not save update settings.", "err");
      } finally {
        saveUpdateBtn.disabled = false;
      }
    });
  }

  if (checkUpdatesBtn) {
    checkUpdatesBtn.addEventListener("click", async () => {
      if (!api || typeof api.checkForUpdates !== "function") return;
      try {
        const nextUpdateState = await api.checkForUpdates();
        renderUpdateState(nextUpdateState);
      } catch (err) {
        showUpdateStatus(err?.message || "Update check failed.", "err");
      }
    });
  }

  if (installUpdateBtn) {
    installUpdateBtn.addEventListener("click", async () => {
      if (!api || typeof api.installUpdate !== "function") return;
      try {
        const nextUpdateState = await api.installUpdate();
        renderUpdateState(nextUpdateState);
      } catch (err) {
        showUpdateStatus(err?.message || "Update installation failed.", "err");
      }
    });
  }

  if (openDownloadsBtn) {
    openDownloadsBtn.addEventListener("click", async () => {
      if (!api || !currentDownloadPageUrl || typeof api.openExternalUrl !== "function") return;
      try {
        await api.openExternalUrl(currentDownloadPageUrl);
      } catch (err) {
        showUpdateStatus(err?.message || "Could not open download page.", "err");
      }
    });
  }

  init();
})();
