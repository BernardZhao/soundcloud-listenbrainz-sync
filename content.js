// Trigger a sync shortly after SoundCloud finishes loading and refreshing its session cookie
setTimeout(() => {
  chrome.runtime.sendMessage({ type: "SC_VISITED" }).catch(() => {});
}, 3000);
