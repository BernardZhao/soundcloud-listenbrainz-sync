const presetEl = document.getElementById("preset");
const urlFieldEl = document.getElementById("url-field");
const urlLabelEl = document.getElementById("url-label");
const baseUrlEl = document.getElementById("baseUrl");
const urlHintEl = document.getElementById("url-hint");
const apiTokenEl = document.getElementById("apiToken");
const toggleTokenBtn = document.getElementById("toggle-token");
const intervalEl = document.getElementById("intervalMinutes");
const enabledEl = document.getElementById("enabled");
const formEl = document.getElementById("settings-form");
const saveBtn = document.getElementById("save-btn");
const syncBtn = document.getElementById("sync-btn");
const resetBtn = document.getElementById("reset-btn");
const statusTextEl = document.getElementById("status-text");
const totalSyncedEl = document.getElementById("total-synced");

function computeEndpoint(preset, rawUrl) {
  if (preset === "listenbrainz") {
    return "https://api.listenbrainz.org/1/submit-listens";
  }
  const trimmed = (rawUrl || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (preset === "koito") {
    return trimmed.endsWith("/submit-listens")
      ? trimmed
      : `${trimmed}/apis/listenbrainz/1/submit-listens`;
  }
  return trimmed;
}

function updateUrlUi() {
  const preset = presetEl.value;
  if (preset === "listenbrainz") {
    urlFieldEl.style.display = "none";
  } else if (preset === "koito") {
    urlFieldEl.style.display = "flex";
    urlLabelEl.textContent = "Koito Base URL";
    baseUrlEl.placeholder = "https://koito.example.com";
  } else {
    urlFieldEl.style.display = "flex";
    urlLabelEl.textContent = "Submit-Listens Endpoint URL";
    baseUrlEl.placeholder = "https://example.com/apis/listenbrainz/1/submit-listens";
  }
  const ep = computeEndpoint(preset, baseUrlEl.value);
  urlHintEl.textContent = ep ? `→ ${ep}` : "";
}

function formatRelative(ms) {
  if (!ms) return "never";
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

function setStatus(text, kind = "") {
  statusTextEl.textContent = text;
  statusTextEl.className = `status-line${kind ? " " + kind : ""}`;
}

async function loadState() {
  const data = await chrome.storage.local.get([
    "preset",
    "baseUrl",
    "endpointUrl",
    "apiToken",
    "intervalMinutes",
    "enabled",
    "lastSyncAt",
    "lastSyncCount",
    "totalSynced",
    "lastError",
  ]);

  presetEl.value = data.preset || "listenbrainz";
  baseUrlEl.value = data.baseUrl || "";
  apiTokenEl.value = data.apiToken || "";
  intervalEl.value = String(data.intervalMinutes || 10);
  enabledEl.checked = data.enabled !== undefined ? Boolean(data.enabled) : true;
  updateUrlUi();

  totalSyncedEl.textContent = `${Number(data.totalSynced || 0)} synced`;

  if (data.lastError) {
    setStatus(data.lastError, "err");
  } else if (data.lastSyncAt) {
    const count = Number(data.lastSyncCount || 0);
    const suffix = count > 0 ? ` (+${count} plays)` : "";
    setStatus(`Last synced ${formatRelative(data.lastSyncAt)}${suffix}`, "ok");
  } else {
    setStatus("Not synced yet.");
  }
}

async function ensureHostPermission(endpointUrl) {
  let originPattern = "";
  try {
    const u = new URL(endpointUrl);
    if (u.protocol !== "https:" && u.protocol !== "http:") {
      throw new Error("URL must start with https:// or http://");
    }
    originPattern = `${u.origin}/*`;
  } catch {
    throw new Error("Invalid server URL.");
  }

  const has = await chrome.permissions.contains({ origins: [originPattern] });
  if (has) return true;
  const granted = await chrome.permissions.request({ origins: [originPattern] });
  if (!granted) {
    throw new Error(`Host permission denied for ${originPattern}`);
  }
  return true;
}

presetEl.addEventListener("change", updateUrlUi);
baseUrlEl.addEventListener("input", updateUrlUi);

toggleTokenBtn.addEventListener("click", () => {
  const isPw = apiTokenEl.type === "password";
  apiTokenEl.type = isPw ? "text" : "password";
  toggleTokenBtn.textContent = isPw ? "Hide" : "Show";
});

enabledEl.addEventListener("change", async () => {
  await chrome.storage.local.set({ enabled: enabledEl.checked });
  await chrome.runtime.sendMessage({ type: "SETTINGS_UPDATED" });
});

formEl.addEventListener("submit", async (e) => {
  e.preventDefault();
  saveBtn.disabled = true;
  try {
    const preset = presetEl.value;
    const baseUrl = baseUrlEl.value.trim();
    const endpointUrl = computeEndpoint(preset, baseUrl);
    const apiToken = apiTokenEl.value.trim();
    const intervalMinutes = Number(intervalEl.value) || 10;

    if (!endpointUrl) throw new Error("Please enter a server URL.");
    if (!apiToken) throw new Error("Please enter an API token.");

    await ensureHostPermission(endpointUrl);

    await chrome.storage.local.set({
      preset,
      baseUrl,
      endpointUrl,
      apiToken,
      intervalMinutes,
      enabled: enabledEl.checked,
      lastError: "",
    });
    await chrome.runtime.sendMessage({ type: "SETTINGS_UPDATED" });
    setStatus("Settings saved.", "ok");
  } catch (err) {
    setStatus(err?.message || "Failed to save settings.", "err");
  } finally {
    saveBtn.disabled = false;
  }
});

syncBtn.addEventListener("click", async () => {
  syncBtn.disabled = true;
  setStatus("Syncing SoundCloud history...");
  try {
    const res = await chrome.runtime.sendMessage({ type: "SYNC_NOW" });
    await loadState();
    if (res?.ok) {
      setStatus(res.message || "Synced.", "ok");
    } else if (res?.message) {
      setStatus(res.message, "err");
    }
  } catch (err) {
    setStatus(err?.message || "Sync failed.", "err");
  } finally {
    syncBtn.disabled = false;
  }
});

resetBtn.addEventListener("click", async () => {
  await chrome.storage.local.set({ lastPlayedAtMs: 0, lastSyncAt: 0 });
  setStatus("Watermark reset — next sync will re-check recent history.", "ok");
});

loadState();
