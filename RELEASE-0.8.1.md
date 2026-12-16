# YouTube Music for Steam 0.8.1

This release fixes **phone/browser Cast connection failures** caused by YouTube's mid-December 2026 Lounge `screenIdSecret` protocol requirement and eliminates the intermittent **first-attempt `"Could not play audio stream from YouTube. Please retry."`** playback error.

## Cast Receiver Fix (December 2026 YouTube Lounge `screenIdSecret` Protocol)

### What happened
Starting mid-December 2026, YouTube's Lounge API requires Cast receivers to generate screen IDs via `?enable_screen_id_secret_generation=true` (returning `{ screenId, screenIdSecret }`) and include `screenIdSecret` + `enforce_screen_id_secret_validation=true` on Lounge `/bc/bind` and pairing requests. Stored legacy 26-character screen IDs without a secret began failing `initSession` (`missing: ['SID', 'gsessionid']`), preventing DIAL from starting on port 3000 and triggering an infinite teardown/refresh loop in `yt-cast-receiver` `Session.js`.

### How 0.8.1 fixes it
- **Fail-Closed `screenIdSecret` Lounge Bundler Patch (`scripts/cast_receiver_patch.mjs`)**: Requests secret-backed 64-character screen IDs, automatically replaces legacy secret-less `mdxContext` entries in `datastore.json` (and self-heals stale stored screen IDs if `initSession` ever rejects them), and attaches `screenIdSecret` + `enforce_screen_id_secret_validation=true` across all Lounge bind and pairing calls.
- **Session Teardown & Auto-Recovery Hardening**: Guards `Session.end()` and `#refreshLoungeToken()` so failed handshakes during boot or Wi-Fi transitions never dispatch `LoungeScreenDisconnected` without `SID`/`gsessionid` or loop endlessly, and adds `terminate` self-healing in `backend/src/server.ts` so the receiver automatically rebuilds and re-advertises after transient network drops.

## First-Attempt Stream Reliability Fix

- **`ios_producer` Priority & Open-Ended `Range: bytes=0-` Pre-Flight Probe**: Live testing on Steam Deck revealed that `c=VISIONOS` intermittently (~33%) issues tokens that answer 1-byte `Range: bytes=0-0` probes with `HTTP 206` while rejecting Chromium `<audio>`'s open-ended `Range: bytes=0-` stream requests with `HTTP 403 Forbidden`, whereas `ios_producer` succeeded `100%` of the time. Both Python (`py_modules/ytm_audio_runtime.py`) and Cast (`backend/src/ytdlp.ts`) now prioritize `ios_producer,visionos` and verify streams using `Range: bytes=0-`.
- **Single-Generation Retry Guard (`src/services/audioManager.ts`)**: Prevents Chromium's simultaneous `<audio>` `error` event and `play()` Promise rejection on a single failed stream attempt from invoking `handleLocalError()` twice and prematurely giving up before the fresh retry stream can play, while ignoring benign `AbortError` interruptions.
- **Sleep/Wake-Safe Stream Cache (`main.py` & `backend/src/CastPlayer.ts`)**: Replaces `time.monotonic()` (which pauses during SteamOS S3 sleep) with wall-clock `time.time()` and tightens prefetch URL TTL to 4 minutes (`240 s`) so stale IP-bound `googlevideo.com` URLs are never reused after waking the Steam Deck.

## Validation

- 28 frontend & Cast bundler regression suites (`pnpm test`, including `tests/test_081.cjs`), 144 Python tests, and 58 backend Vitest tests.
- Live YouTube Lounge `screenIdSecret` + `initSession` handshake and live Steam Deck `Range: bytes=0-` extraction verified.
- Runtime (`youtube-music-for-steam-0.8.1.zip`) and source (`youtube-music-for-steam-0.8.1-source.zip`) archives verified with SHA-256 checksums (`SHA256SUMS-0.8.1.txt`).

## Installation & Automatic Update

- **On `v0.8.0`**: Automatic Updates will detect `v0.8.1` in the background (or immediately via **Settings → Automatic Updates → Check for updates now**) and stage it for your next Steam Deck restart.
- **Manual install**: Download **youtube-music-for-steam-0.8.1.zip** and install via **Decky -> Developer Options -> Install from ZIP**.
