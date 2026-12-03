const ALARM_NAME = "sc-history-sync";
const MIN_AUTO_INTERVAL_MS = 3 * 60 * 1000;
const CHUNK_SIZE = 10;
const MAX_PAGES = 20;

const DEFAULT_SETTINGS = {
  preset: "listenbrainz",
  baseUrl: "https://api.listenbrainz.org",
  endpointUrl: "https://api.listenbrainz.org/1/submit-listens",
  apiToken: "",
  intervalMinutes: 10,
  enabled: true,
};

let syncing = false;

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

  const album = (pub.album_title || pub.release_title || title).trim();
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
    payload: chunk.map((p) => ({
      listened_at: p.listenedAt,
      track_metadata: {
        artist_name: p.artist,
        track_name: p.title,
        release_name: p.album,
        additional_info: {
          duration: p.duration,
          submission_client: "soundcloud-history-sync",
          origin_url: p.originUrl,
        },
      },
    })),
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

function flashBadge(text, color) {
  chrome.action.setBadgeBackgroundColor({ color });
  chrome.action.setBadgeText({ text });
  setTimeout(() => chrome.action.setBadgeText({ text: "" }), 4000);
}

async function configureAlarm() {
  const stored = await chrome.storage.local.get(["enabled", "intervalMinutes"]);
  const enabled = stored.enabled !== undefined ? Boolean(stored.enabled) : DEFAULT_SETTINGS.enabled;
  const interval = Math.max(5, Number(stored.intervalMinutes) || DEFAULT_SETTINGS.intervalMinutes);

  await chrome.alarms.clear(ALARM_NAME);
  if (enabled) {
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: interval });
  }
}

async function syncHistory(force = false) {
  if (syncing) return { ok: false, message: "Sync already in progress." };

  const stored = await chrome.storage.local.get([
    "endpointUrl",
    "apiToken",
    "enabled",
    "lastSyncAt",
    "lastPlayedAtMs",
    "totalSynced",
  ]);

  const enabled = stored.enabled !== undefined ? Boolean(stored.enabled) : DEFAULT_SETTINGS.enabled;
  if (!force && !enabled) return { ok: false, message: "Sync is paused." };

  const endpointUrl = (stored.endpointUrl || "").trim();
  const apiToken = (stored.apiToken || "").trim();
  if (!endpointUrl || !apiToken) {
    if (force) {
      await chrome.storage.local.set({
        lastError: "Configure your endpoint URL and API token first.",
      });
    }
    return { ok: false, message: "Not configured." };
  }

  const lastSyncAt = Number(stored.lastSyncAt || 0);
  if (!force && Date.now() - lastSyncAt < MIN_AUTO_INTERVAL_MS) {
    return { ok: true, synced: 0, message: "Recently synced." };
  }

  const cookie = await chrome.cookies.get({
    url: "https://soundcloud.com",
    name: "oauth_token",
  });
  const oauthToken = cookie?.value || "";
  if (!oauthToken) {
    const msg = "Not signed into soundcloud.com in Chrome.";
    await chrome.storage.local.set({ lastError: msg });
    if (force) flashBadge("!", "#e11d48");
    return { ok: false, message: msg };
  }

  syncing = true;
  if (force) {
    chrome.action.setBadgeBackgroundColor({ color: "#e5a00d" });
    chrome.action.setBadgeText({ text: "..." });
  }

  try {
    const clientId = extractClientIdFromJwt(oauthToken);
    const lastPlayedAtMs = Number(stored.lastPlayedAtMs || 0);
    const newPlays = [];
    const seen = new Set();

    let nextUrl = `https://api-v2.soundcloud.com/me/play-history/tracks?limit=50&linked_partitioning=1${
      clientId ? `&client_id=${encodeURIComponent(clientId)}` : ""
    }`;

    for (let page = 0; page < MAX_PAGES && nextUrl; page++) {
      const res = await fetch(nextUrl, {
        headers: {
          Authorization: `OAuth ${oauthToken}`,
          Accept: "application/json",
        },
      });

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          const msg = "SoundCloud session expired — open soundcloud.com to refresh.";
          await chrome.storage.local.set({ lastError: msg });
          if (force) flashBadge("401", "#e11d48");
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
        if (lastPlayedAtMs && play.playedAtMs <= lastPlayedAtMs) {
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

    const now = Date.now();
    if (newPlays.length === 0) {
      await chrome.storage.local.set({
        lastSyncAt: now,
        lastError: "",
        lastSyncCount: 0,
      });
      if (force) flashBadge("0", "#10b981");
      return { ok: true, synced: 0, message: "Up to date (0 new plays)." };
    }

    newPlays.sort((a, b) => a.playedAtMs - b.playedAtMs);
    for (let i = 0; i < newPlays.length; i += CHUNK_SIZE) {
      await submitChunk(endpointUrl, apiToken, newPlays.slice(i, i + CHUNK_SIZE));
    }

    const newestMs = Math.max(...newPlays.map((p) => p.playedAtMs));
    const totalSynced = Number(stored.totalSynced || 0) + newPlays.length;
    await chrome.storage.local.set({
      lastSyncAt: now,
      lastPlayedAtMs: Math.max(lastPlayedAtMs, newestMs),
      lastSyncCount: newPlays.length,
      totalSynced,
      lastError: "",
    });

    flashBadge(`+${newPlays.length}`, "#10b981");
    return { ok: true, synced: newPlays.length, message: `Synced ${newPlays.length} new play(s).` };
  } catch (err) {
    const msg = err?.message || "Sync failed.";
    await chrome.storage.local.set({ lastError: msg });
    if (force) flashBadge("ERR", "#e11d48");
    return { ok: false, message: msg };
  } finally {
    syncing = false;
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  const toSet = {};
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (existing[k] === undefined) toSet[k] = v;
  }
  if (Object.keys(toSet).length > 0) {
    await chrome.storage.local.set(toSet);
  }
  await configureAlarm();
});

chrome.runtime.onStartup.addListener(async () => {
  await configureAlarm();
  syncHistory(false);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    syncHistory(false);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "SC_VISITED") {
    syncHistory(false);
    return;
  }
  if (msg?.type === "SYNC_NOW") {
    syncHistory(true).then(sendResponse);
    return true;
  }
  if (msg?.type === "SETTINGS_UPDATED") {
    configureAlarm().then(() => sendResponse({ ok: true }));
    return true;
  }
});
