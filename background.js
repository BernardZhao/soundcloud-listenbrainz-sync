const ALARM_NAME = "sc-history-sync";
const SC_API_ORIGIN = "https://api-v2.soundcloud.com";
const MIN_AUTO_INTERVAL_MS = 3 * 60 * 1000;
const CHUNK_SIZE = 25;
const MAX_PAGES = 20;

const DEFAULTS = {
  preset: "listenbrainz",
  baseUrl: "",
  apiToken: "",
  intervalMinutes: 10,
  enabled: true,
};

let activeSync = null;

function computeEndpoint(preset, baseUrl) {
  if (preset === "listenbrainz") {
    return "https://api.listenbrainz.org/1/submit-listens";
  }
  const trimmed = (baseUrl || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (preset === "koito") {
    return trimmed.endsWith("/submit-listens")
      ? trimmed
      : `${trimmed}/apis/listenbrainz/1/submit-listens`;
  }
  return trimmed;
}

async function getSettings() {
  const stored = await chrome.storage.local.get([
    "preset",
    "baseUrl",
    "apiToken",
    "intervalMinutes",
    "enabled",
    "lastSyncAt",
    "lastPlayedAtMs",
    "totalSynced",
  ]);
  const preset = stored.preset || DEFAULTS.preset;
  const baseUrl = stored.baseUrl ?? DEFAULTS.baseUrl;
  return {
    preset,
    baseUrl,
    endpointUrl: computeEndpoint(preset, baseUrl),
    apiToken: (stored.apiToken || "").trim(),
    intervalMinutes: Math.max(5, Number(stored.intervalMinutes) || DEFAULTS.intervalMinutes),
    enabled: stored.enabled !== undefined ? Boolean(stored.enabled) : DEFAULTS.enabled,
    lastSyncAt: Number(stored.lastSyncAt || 0),
    lastPlayedAtMs: Number(stored.lastPlayedAtMs || 0),
    totalSynced: Number(stored.totalSynced || 0),
  };
}

function setErrorBadge(isError) {
  if (isError) {
    chrome.action.setBadgeBackgroundColor({ color: "#e11d48" });
    chrome.action.setBadgeText({ text: "!" });
  } else {
    chrome.action.setBadgeText({ text: "" });
  }
}

function extractClientIdFromJwt(token) {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return "";
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded));
    return typeof payload.client_id === "string" ? payload.client_id : "";
  } catch {
    return "";
  }
}

function parseTrack(entry) {
  const track = entry?.track;
  const titleRaw = (track?.title || "").trim();
  const playedAtMs = Number(entry?.played_at || 0);
  if (!titleRaw || !playedAtMs) return null;

  const pub = track.publisher_metadata || {};
  const user = track.user || {};
  let artist = (pub.artist || user.username || "").trim() || "Unknown Artist";
  let title = titleRaw;

  if (!pub.artist && title.includes(" - ")) {
    const [left, ...rest] = title.split(" - ");
    const right = rest.join(" - ").trim();
    if (left.trim().length >= 1 && left.trim().length <= 60 && right) {
      artist = left.trim();
      title = right;
    }
  }

  const album = (pub.album_title || pub.release_title || "").trim();
  const duration = Math.floor(Number(track.duration || 0) / 1000);

  return {
    key: `${track.id}:${playedAtMs}`,
    playedAtMs,
    listenedAt: Math.floor(playedAtMs / 1000),
    artist,
    title,
    album,
    duration,
    originUrl: track.permalink_url || "",
  };
}

async function submitChunk(endpointUrl, apiToken, chunk) {
  const payload = {
    listen_type: chunk.length > 1 ? "import" : "single",
    payload: chunk.map((p) => {
      const additionalInfo = { submission_client: "history-sync-for-soundcloud" };
      if (p.duration > 0) additionalInfo.duration = p.duration;
      if (p.originUrl) additionalInfo.origin_url = p.originUrl;

      const meta = {
        artist_name: p.artist,
        track_name: p.title,
        additional_info: additionalInfo,
      };
      if (p.album) meta.release_name = p.album;

      return { listened_at: p.listenedAt, track_metadata: meta };
    }),
  };

  const res = await fetch(endpointUrl, {
    method: "POST",
    headers: {
      Authorization: `Token ${apiToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Scrobbler HTTP ${res.status}${body ? `: ${body.slice(0, 120)}` : ""}`);
  }
}

async function configureAlarm() {
  const { enabled, intervalMinutes } = await getSettings();
  await chrome.alarms.clear(ALARM_NAME);
  if (enabled) {
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: intervalMinutes });
  }
}

async function runSync(force) {
  try {
    const settings = await getSettings();
    if (!force && !settings.enabled) {
      return { ok: false, message: "Sync is paused." };
    }

    if (!settings.endpointUrl || !settings.apiToken) {
      const msg = "Configure your destination and API token first.";
      if (force) await chrome.storage.local.set({ lastError: msg });
      return { ok: false, message: msg };
    }

    if (!force && Date.now() - settings.lastSyncAt < MIN_AUTO_INTERVAL_MS) {
      return { ok: true, synced: 0, message: "Recently synced." };
    }

    const originPattern = `${new URL(settings.endpointUrl).origin}/*`;
    const hasPerm = await chrome.permissions.contains({ origins: [originPattern] });
    if (!hasPerm) {
      const msg = "Host permission missing — click Save to re-authorize.";
      await chrome.storage.local.set({ lastError: msg });
      setErrorBadge(true);
      return { ok: false, message: msg };
    }

    const cookie = await chrome.cookies.get({
      url: "https://soundcloud.com",
      name: "oauth_token",
    });
    const oauthToken = cookie?.value || "";
    if (!oauthToken) {
      const msg = "Not signed into soundcloud.com in Chrome.";
      await chrome.storage.local.set({ lastError: msg });
      setErrorBadge(true);
      return { ok: false, message: msg };
    }

    const clientId = extractClientIdFromJwt(oauthToken);
    const newPlays = [];
    const seen = new Set();

    let nextUrl = `${SC_API_ORIGIN}/me/play-history/tracks?limit=50&linked_partitioning=1${
      clientId ? `&client_id=${encodeURIComponent(clientId)}` : ""
    }`;

    for (let page = 0; page < MAX_PAGES && nextUrl; page++) {
      const parsedNext = new URL(nextUrl);
      if (parsedNext.origin !== SC_API_ORIGIN) {
        throw new Error("Unexpected SoundCloud pagination host.");
      }

      const res = await fetch(parsedNext.toString(), {
        headers: {
          Authorization: `OAuth ${oauthToken}`,
          Accept: "application/json",
        },
      });

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          const msg = "SoundCloud session expired — open soundcloud.com to refresh.";
          await chrome.storage.local.set({ lastError: msg });
          setErrorBadge(true);
          return { ok: false, message: msg };
        }
        throw new Error(`SoundCloud HTTP ${res.status}`);
      }

      const data = await res.json();
      const collection = Array.isArray(data?.collection) ? data.collection : [];
      if (collection.length === 0) break;

      let hitOld = false;
      for (const entry of collection) {
        const play = parseTrack(entry);
        if (!play) continue;
        if (settings.lastPlayedAtMs && play.playedAtMs <= settings.lastPlayedAtMs) {
          hitOld = true;
          break;
        }
        if (seen.has(play.key)) continue;
        seen.add(play.key);
        newPlays.push(play);
      }

      if (hitOld) break;
      nextUrl = data.next_href || "";
      if (nextUrl && clientId && !nextUrl.includes("client_id=")) {
        nextUrl += `${nextUrl.includes("?") ? "&" : "?"}client_id=${encodeURIComponent(clientId)}`;
      }
    }

    if (newPlays.length === 0) {
      await chrome.storage.local.set({
        lastSyncAt: Date.now(),
        lastSyncCount: 0,
        lastError: "",
      });
      setErrorBadge(false);
      return { ok: true, synced: 0, message: "Up to date (0 new plays)." };
    }

    // Submit oldest -> newest, advancing watermark after each chunk so partial failures never duplicate
    newPlays.sort((a, b) => a.playedAtMs - b.playedAtMs);
    let watermark = settings.lastPlayedAtMs;
    let totalSynced = settings.totalSynced;
    let syncedThisRun = 0;

    for (let i = 0; i < newPlays.length; i += CHUNK_SIZE) {
      const chunk = newPlays.slice(i, i + CHUNK_SIZE);
      await submitChunk(settings.endpointUrl, settings.apiToken, chunk);
      watermark = Math.max(watermark, chunk[chunk.length - 1].playedAtMs);
      syncedThisRun += chunk.length;
      totalSynced += chunk.length;
      await chrome.storage.local.set({
        lastPlayedAtMs: watermark,
        totalSynced,
      });
    }

    await chrome.storage.local.set({
      lastSyncAt: Date.now(),
      lastSyncCount: syncedThisRun,
      lastError: "",
    });
    setErrorBadge(false);
    return { ok: true, synced: syncedThisRun, message: `Synced ${syncedThisRun} new play(s).` };
  } catch (err) {
    const msg = err?.message || "Sync failed.";
    await chrome.storage.local.set({ lastError: msg }).catch(() => {});
    setErrorBadge(true);
    return { ok: false, message: msg };
  }
}

function syncHistory(force = false) {
  if (activeSync) return activeSync;
  activeSync = runSync(force).finally(() => {
    activeSync = null;
  });
  return activeSync;
}

chrome.runtime.onInstalled.addListener(() => {
  configureAlarm();
});

chrome.runtime.onStartup.addListener(() => {
  configureAlarm();
  syncHistory(false);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    syncHistory(false);
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.enabled || changes.intervalMinutes)) {
    configureAlarm();
  }
});

chrome.cookies.onChanged.addListener(({ cookie, removed }) => {
  if (!removed && cookie.name === "oauth_token" && cookie.domain.endsWith("soundcloud.com")) {
    syncHistory(false);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "SYNC_NOW") {
    syncHistory(true)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, message: err?.message || "Sync failed." }));
    return true;
  }
});
