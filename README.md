# History Sync for SoundCloud

An unofficial, lightweight Chrome extension (Manifest V3) that automatically syncs your **SoundCloud play history — including mobile (iOS/Android) and desktop plays** — to **ListenBrainz**, **Koito**, **Maloja**, **multi-scrobbler**, or any ListenBrainz-compatible scrobble server.

## Why?

Browser scrobblers like Web Scrobbler only track live playback inside your desktop browser tab, missing anything you listen to on the SoundCloud iOS/Android app. Server-side SoundCloud pollers break every 24 hours because SoundCloud's web `oauth_token` JWT expires daily.

This extension uses your browser's own active SoundCloud session cookie to poll SoundCloud's play history endpoint on a background schedule (and whenever you visit `soundcloud.com`), submitting new plays directly to your ListenBrainz-compatible server.

## Features

- **Desktop + Mobile coverage:** Syncs your full recent SoundCloud play history (including iOS/Android listens).
- **Works with any ListenBrainz-compatible server:** Built-in presets for **ListenBrainz.org**, **Koito**, and **Custom URLs** (Maloja, multi-scrobbler, etc.).
- **No duplicate scrobbles:** Tracks a millisecond `played_at` watermark locally and submits original play timestamps.
- **Zero-maintenance auth:** Uses your browser's auto-refreshed `soundcloud.com` session — no manual token copying.
- **Minimal permissions:** Only requests access to `soundcloud.com`, `api-v2.soundcloud.com`, and the specific scrobbler host you configure.

## Install (Load Unpacked)

1. Clone or download this repository.
2. Open `chrome://extensions` in Chrome (or any Chromium browser).
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select this repository folder.
5. Click the extension icon in your toolbar, pick your destination (**ListenBrainz.org**, **Koito**, or **Custom**), paste your API token, and click **Save** → **Sync Now**.

## Privacy

See [PRIVACY.md](PRIVACY.md). In short:
- Your SoundCloud `oauth_token` cookie is **only** sent directly to `https://api-v2.soundcloud.com/me/play-history/tracks` to fetch your play history.
- Track metadata is sent **only** to the scrobbler endpoint you configure.
- No analytics, tracking, page injection, or third-party servers.

*Disclaimer: Independent open-source project, not affiliated with or endorsed by SoundCloud or MetaBrainz / ListenBrainz.*

## License

MIT
