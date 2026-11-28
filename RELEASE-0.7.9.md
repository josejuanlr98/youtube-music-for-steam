# YouTube Music for Steam 0.7.9

This update fixes the **"YouTube did not provide a compatible audio stream. Please retry."** (`AUDIO_LOOKUP_FAILED`) playback failure reported in **GitHub Issue #4**, affecting both direct plugin playback and Cast sessions.

## What caused Issue #4

Three separate factors combined in late November 2026:

1. **YouTube player JS & `tv` client changes**: Around November 20–21, 2026, YouTube rolled out updated web player bundles (`05a4ffc0`, `b485e332`, `b17b74e6`, `92eef845`) that broke signature/`n`-challenge solving in `yt-dlp <= 2026.10.26` (`TypeError: a.addOnDisposeCallback is not a function`), while also retiring the legacy `tv` Innertube client (`The page needs to be reloaded`).
2. **Signed-in cookie filtering blocked JS-less fallback clients**: Because signed-in playback passes `--cookies` to `yt-dlp`, `yt-dlp` automatically skipped non-cookie JS-less clients (`visionos`, `ios`) and relied exclusively on JS-dependent clients. When the primary extraction failed, the fallback retry kept `--cookies` and requested `tv,ios,mweb`—all three of which now fail or get skipped under signed-in SABR sessions—producing `Requested format is not available` (`AUDIO_LOOKUP_FAILED`).
3. **Auto-updater TLS verification inside Decky Loader on SteamOS**: Decky Loader runs plugins inside a PyInstaller Python binary whose default OpenSSL certificate path can miss SteamOS's CA bundle (`/etc/ssl/certs/ca-certificates.crt`), causing `urllib.request.urlopen` in the background `yt-dlp` updater to fail silently with `URLError` instead of updating `2026.08.19` to `2026.11.23`.

## Fixes in 0.7.9

- **Bundled `yt-dlp 2026.11.23`**: Ships the verified official `2026.11.23` release out of the box (verified against `SHA2-256SUMS` and smoke-tested with `Node 22.23.3`), restoring authenticated `tv_samsung` and web JS challenge solving immediately upon installation.
- **SteamOS / PyInstaller-safe Automatic Updater**: Configured `ytm_audio_runtime.ssl_context()` to load SteamOS system CA certificates (`/etc/ssl/certs/ca-certificates.crt`, `/etc/ca-certificates/extracted/tls-ca-bundle.pem`) or bundled `certifi`, and stripped PyInstaller `PYTHONHOME` / `_MEI` `SSL_CERT_FILE` environment variables when spawning system `python3` for runtime probes and extraction.
- **Resilient JS-less Fallback (`tv_samsung,visionos,ios_producer`)**: Updated the retry path in both direct playback (`main.py`) and Cast (`backend/src/ytdlp.ts`) to strip `--cookies` on fallback and use `youtube:player_client=tv_samsung,visionos,ios_producer` with `bestaudio[ext=m4a]/bestaudio/best[protocol^=http]`. Even if YouTube alters web player JS challenges again before a new `yt-dlp` release is published, JS-less clients (`visionos`, `ios_producer`) remain available to deliver `m4a` audio streams.
- **Improved Diagnostic Visibility & On-Demand Update Trigger**: Replaced `--no-warnings -q` with `--no-progress` so `stderr` preserves signature/challenge warnings without polluting `stdout`, and triggers a background `check_for_update(..., force=True)` (throttled to 10 minutes) whenever a signature/challenge error is detected.

## Validation

- 26 frontend regression suites, 138 Python tests, and 57 backend Vitest tests.
- Live audio URL extraction verified against YouTube Music Artist-Topic (`ATV`) and music video (`OMV`) tracks across both primary and fallback client profiles with `Node 22.23.3` + `yt-dlp 2026.11.23`.
- Runtime (`youtube-music-for-steam-0.7.9.zip`) and source (`youtube-music-for-steam-0.7.9-source.zip`) archives verified with SHA-256 checksums (`SHA256SUMS-0.7.9.txt`).

## Installation

Download **youtube-music-for-steam-0.7.9.zip** and install it through **Decky -> Developer Options -> Install from ZIP**. Restart Decky (or Steam) once after installing so the updated extractor is staged immediately.

The **youtube-music-for-steam-0.7.9-source.zip** archive is for developers, with editable sources nested under `project/`. Do not install the source ZIP or GitHub's automatic source archives in Decky. Checksums for both release ZIPs are provided in **SHA256SUMS-0.7.9.txt**.
