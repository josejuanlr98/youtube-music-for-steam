# YouTube Music for Steam 0.8.2

This release restores **cover-tinted progress and volume sliders on SteamOS 3.9.10+** (`Build 20261217.1+`) and fixes **`Could not update plugin (PermissionError).`** when applying Automatic Updates under Decky Loader's default unprivileged plugin permissions.

## Slider Artwork Theme Fix (SteamOS 3.9.10+ / December 2026 Steam Client Update)

### What happened
In the December 2026 Steam client build shipped with SteamOS `3.9.10`, Valve updated its `GamepadSlider` CSS modules:
1. `gamepadSliderClasses.SliderTrack` was removed (`undefined`), causing `.ytm-compact-slider .${gamepadSliderClasses?.SliderTrack}` to render as `.ytm-compact-slider .undefined` while the hashed internal track element fell back to Steam's stock `#1a9fff` blue.
2. `gamepadSliderClasses.SliderHandle` and `SliderHandleContainer` now return space-separated multi-class strings (`"_1MCEBwX9aDk- IbP2BX0EgtE-"`), breaking single-class selector interpolation for the light cover-tinted slider thumb.

### How 0.8.2 fixes it
- **Hash-Resilient Track Variable Override (`src/components/VolumeSlider.tsx`)**: Applies `--left-track-color` and `--colored-toggles-main-color` across `.ytm-compact-slider, .ytm-compact-slider *` (in addition to legacy `SliderTrack` when present), overriding Steam's internal hashed track fill cleanly without affecting any other plugin.
- **Multi-Class & Escaped Handle Selectors**: Splits and CSS-escapes space-separated `SliderHandle` and `SliderHandleContainer > *` class tokens into individual valid selectors so both progress and volume slider thumbs once again inherit `--ytm-detail-color`.

## Automatic Self-Updater `PermissionError` Fix

### What happened
Decky Loader runs as `root` and installs `/home/deck/homebrew/plugins/YouTube Music/` and `plugin.json` owned by `root:root` (`0755`), while assigning subdirectories (`dist/`, `backend/`, `bin/`, `py_modules/`) and root files (`main.py`, `package.json`, `LICENSE`) to `deck:deck` and running the plugin process unprivileged as `deck` (`flags: ["_root"]`). Creating temporary `.upd` files or calling `os.replace()` inside the `root:root` top-level plugin folder raised `PermissionError`.

### How 0.8.2 fixes it
- **Decky Permission-Aware Staging (`py_modules/ytm_plugin_updater.py`)**:
  - Skips rewriting files whose bytes on disk already match the verified release archive (avoiding redundant writes to unchanged files such as `plugin.json`, `LICENSE`, and the 125 MB `bin/node` binary).
  - Preserves atomic temp-file + `os.replace()` replacement across all `deck:deck` subdirectories (`dist/`, `backend/`, `bin/`, `py_modules/`) and all executable binaries.
  - Falls back to `fsync`-backed in-place writes for existing `deck`-writable top-level text files (`main.py`, `package.json`, `LICENSE`) when the parent plugin folder is owned by `root:root`, and tolerates `PermissionError` on `root`-owned `plugin.json` whenever structural loader fields (`name`, `api_version`, `flags`) are unchanged (failing closed if privilege flags ever change).
  - Writes `package.json` last so the on-disk version marker advances only after every file in the release has been staged.

## Validation

- 29 frontend & Cast bundler regression suites (`pnpm test`, including `tests/test_082.cjs`), 145 Python tests (including POSIX `0555` parent + `0444` `plugin.json` Decky permission simulation), and 58 backend Vitest tests.
- Live SteamOS `3.9.10` (`20261217.1`) Quick Access verification on Steam Deck.
- Runtime (`youtube-music-for-steam-0.8.2.zip`) and source (`youtube-music-for-steam-0.8.2-source.zip`) archives verified with SHA-256 checksums (`SHA256SUMS-0.8.2.txt`).

## Installation

- **Manual upgrade from `0.8.0` / `0.8.1`**: Because `0.8.0` and `0.8.1` run the older self-updater before this fix, install **youtube-music-for-steam-0.8.2.zip** once via **Decky → Developer Options → Install from ZIP** (from `0.8.2` onward, future updates apply automatically without `PermissionError`).
