# YouTube Music for Steam 0.8.0

This release fixes the **mid-December 2026 stream playback error** (`HTTP 403 Forbidden` when opening extracted streams in Steam's `<audio>` player) and introduces **Automatic Background Plugin Updates** directly from GitHub Releases with a dedicated **Automatic Updates** section in Settings.

## Stream Error Fix (December 2026 YouTube `c=TVHTML5` Time-Lock)

### What happened
In mid-December 2026, YouTube introduced an ~6-second `available_at` time-lock on `c=TVHTML5` media URLs (`tv_samsung` and `tv_downgraded`, which are `yt-dlp`'s default clients). While `yt-dlp --print urls` / `-j` exited with status `0` immediately, opening those `c=TVHTML5` URLs at `0 ms` in Steam's Chromium `<audio>` element caused `googlevideo.com` to reject every request with **`HTTP 403 Forbidden`**.

### How 0.8.0 fixes it
- **2-Stage Pre-Flight Verified Stream Pipeline** (shared by both direct playback and Cast):
  - **Stage 1 (Fast `0 ms` JS-less direct audio)**: Extracts direct HTTP/HTTPS audio streams (explicitly excluding `.m3u8` HLS and DASH manifests that Chromium's native `<audio>` tag cannot play) using `visionos,ios_producer` and verifies immediate readability with a 1-byte `Range: bytes=0-0` check (`HTTP 200/206`). Songs start in ~2.5s with zero 6-second lock and zero `403` errors.
  - **Stage 2 (Authenticated `--cookies` fallback with time-lock absorption)**: For age-restricted, private uploads, or members-only tracks requiring cookies (or if JS-less clients ever change), automatically falls back to authenticated extraction and absorbs any `c=TVHTML5` 6-second time-lock on the backend until `Range: bytes=0-0` confirms `HTTP 200/206` before handing the URL to `<audio>`.
- **Bundled `yt-dlp 2026.12.12` & `<audio referrerpolicy="no-referrer">`**: Ships verified official `yt-dlp 2026.12.12`, prevents Steam's `steamloopback.host` referer from leaking to media CDNs, and displays a clear inline alert whenever an unrecoverable stream failure occurs.

## Automatic Background Plugin Updates

- **Hands-Free GitHub Release Updates**: Checks official stable releases on `josejuanlr98/youtube-music-for-steam` in the background, verifies the release `SHA256SUMS` digest and archive integrity (including Zip-Slip protection, Linux ELF runtime checks, and executable permissions), and atomically writes the updated files to disk while keeping the current session's Python modules preloaded in RAM—so your music keeps playing and the new version activates automatically the next time you restart your Steam Deck.
- **Steam Update Notifications**: Emits a non-intrusive, silent Steam toast notification when a new plugin version is ready for restart (or available for manual download if automatic updates are turned off), plus a subtle indicator dot on the Settings gear icon.
- **Settings → Automatic Updates**: New dedicated settings tab (localized in English, Spanish, French, German, Portuguese, Italian, and Japanese) displaying the installed plugin version, active `yt-dlp` audio engine version, live update status, toggles for automatic background updates and notifications, and a **Check for updates now** button.

## Validation

- 27 frontend regression suites, 143 Python tests, and 57 backend Vitest tests.
- Live extraction + Chromium CEF `Range` stream playback (`HTTP 206 Partial Content`, `audio/mp4`) verified across Artist-Topic (`ATV`) and music video (`OMV`) tracks.
- Runtime (`youtube-music-for-steam-0.8.0.zip`) and source (`youtube-music-for-steam-0.8.0-source.zip`) archives verified with SHA-256 checksums (`SHA256SUMS-0.8.0.txt`).

## Installation

Download **youtube-music-for-steam-0.8.0.zip** and install it once through **Decky -> Developer Options -> Install from ZIP**, then restart your Steam Deck (or Decky). Future releases will download in the background and apply automatically on restart!
