# Privacy Policy — History Sync for SoundCloud

**Last updated:** December 3, 2026

History Sync for SoundCloud is an open-source, unofficial browser extension that syncs your SoundCloud listening history to a ListenBrainz-compatible scrobble server of your choice.

## Data Accessed & How It Is Used

1. **SoundCloud Session Cookie (`oauth_token`)**
   - Read solely from `https://soundcloud.com` in your browser to authenticate requests to `https://api-v2.soundcloud.com/me/play-history/tracks`.
   - Never stored externally, logged, or sent to any server other than `api-v2.soundcloud.com`.

2. **SoundCloud Play History**
   - Track metadata (artist name, track title, album/release title, duration, permalink URL, and playback timestamp) is fetched directly from SoundCloud and submitted directly to the ListenBrainz-compatible endpoint you configure (e.g., `api.listenbrainz.org` or your self-hosted Koito/Maloja server).

3. **Local Extension Storage (`chrome.storage.local`)**
   - Stores your configured destination preset, server URL, API token, sync interval, last synced timestamp watermark, and sync status locally in your browser.

## Data Sharing & Third Parties

- No telemetry, analytics, crash reporting, ads, or third-party tracking.
- Data is never sold, rented, or transmitted to the developer or any third party other than SoundCloud and the scrobble server you explicitly configure.

## Affiliation

History Sync for SoundCloud is an independent, unofficial open-source project and is not affiliated with or endorsed by SoundCloud or MetaBrainz / ListenBrainz.
