"""Verified background self-updater for YouTube Music for Steam GitHub releases.

Downloads official release ZIPs in the background, verifies SHA-256 checksums
and archive structure, and atomically installs files onto disk so the updated
plugin activates cleanly on the next Steam Deck / Decky restart without
disrupting the active listening session.
"""
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import stat
import threading
import time
import urllib.request
import zipfile

from ytm_audio_runtime import atomic_write, extractor_version_string, ssl_context, version as ytdlp_version

REPO_SLUG = 'josejuanlr98/youtube-music-for-steam'
LATEST_RELEASE_API = f'https://api.github.com/repos/{REPO_SLUG}/releases/latest'
RELEASE_DOWNLOAD_BASE = f'https://github.com/{REPO_SLUG}/releases/download/'
PLUGIN_FOLDER_NAME = 'YouTube Music'
SEMVER_RE = re.compile(r'^v?(\d+)\.(\d+)\.(\d+)$')

CHECK_TTL_OK = 6 * 3600       # Check GitHub releases every 6 hours
CHECK_TTL_ERROR = 3600        # Retry failed checks after 1 hour
MAX_API_BYTES = 1024 * 1024
MAX_ZIP_BYTES = 110 * 1024 * 1024
MAX_UNCOMPRESSED_BYTES = 340 * 1024 * 1024
REQUIRED_FILES = (
    'plugin.json',
    'package.json',
    'main.py',
    'dist/index.js',
    'backend/out/server.cjs',
    'bin/node',
    'bin/yt-dlp',
)
EXECUTABLE_FILES = frozenset({'bin/node', 'bin/yt-dlp'})


def parse_semver(value):
    match = SEMVER_RE.fullmatch(str(value or '').strip())
    if not match:
        raise ValueError(f'Invalid semantic version: {value!r}')
    return (int(match.group(1)), int(match.group(2)), int(match.group(3)))


def format_semver(parts):
    return f'{parts[0]}.{parts[1]}.{parts[2]}'


def read_package_version(package_json_path):
    try:
        data = json.loads(Path(package_json_path).read_text(encoding='utf-8'))
        ver = str(data.get('version') or '').strip()
        return format_semver(parse_semver(ver))
    except Exception:
        return '0.0.0'


def _default_download(url, limit):
    accept = 'application/vnd.github+json' if url.startswith('https://api.github.com/') else '*/*'
    timeout = 20 if limit <= MAX_API_BYTES else 120
    request = urllib.request.Request(url, headers={
        'User-Agent': 'YouTube-Music-for-Steam-Updater',
        'Accept': accept,
    })
    with urllib.request.urlopen(request, timeout=timeout, context=ssl_context()) as response:
        chunks = []
        total = 0
        while True:
            block = response.read(min(262144, (limit + 1) - total))
            if not block:
                break
            chunks.append(block)
            total += len(block)
            if total > limit:
                raise ValueError('Download exceeded maximum allowed size')
    return b''.join(chunks)


def _safe_chown(path, uid, gid):
    if uid is None or gid is None or not hasattr(os, 'chown'):
        return
    try:
        os.chown(path, uid, gid)
    except OSError:
        pass


def _files_equal(path_a, path_b):
    try:
        st_a = os.stat(path_a, follow_symlinks=False)
        st_b = os.stat(path_b, follow_symlinks=False)
        if not stat.S_ISREG(st_a.st_mode) or not stat.S_ISREG(st_b.st_mode):
            return False
        if st_a.st_size != st_b.st_size:
            return False
        with open(path_a, 'rb') as fa, open(path_b, 'rb') as fb:
            while True:
                ba = fa.read(262144)
                bb = fb.read(262144)
                if ba != bb:
                    return False
                if not ba:
                    return True
    except OSError:
        return False


def _plugin_json_compatible(existing_path, candidate_path):
    try:
        old_meta = json.loads(Path(existing_path).read_text(encoding='utf-8'))
        new_meta = json.loads(Path(candidate_path).read_text(encoding='utf-8'))
        if not isinstance(old_meta, dict) or not isinstance(new_meta, dict):
            return False
        for key in ('name', 'api_version', 'flags'):
            if old_meta.get(key) != new_meta.get(key):
                return False
        return True
    except Exception:
        return False


class PluginUpdateManager:
    def __init__(self, plugin_dir, settings_dir, download_fn=None):
        self.plugin_dir = Path(plugin_dir).resolve()
        self.settings_dir = Path(settings_dir).resolve()
        self.state_path = self.settings_dir / 'plugin-update-state.json'
        self.manifest_path = self.settings_dir / 'plugin-installed-files.json'
        self._download = download_fn or _default_download
        self._lock = threading.RLock()
        self._op_lock = threading.Lock()
        self._active_phase = None
        # Capture the version loaded into memory at startup so the active session
        # knows when a newer version has been staged on disk for the next reboot.
        self.running_version = read_package_version(self.plugin_dir / 'package.json')
        self._state = self._load_state()
        self._reconcile_startup()

    def _load_state(self):
        defaults = {
            'auto_update': True,
            'notify_updates': True,
            'latest_version': self.running_version,
            'staged_version': '',
            'notified_version': '',
            'status': 'up_to_date',
            'last_checked': 0.0,
            'error': '',
            'release_url': f'https://github.com/{REPO_SLUG}/releases',
        }
        try:
            raw = json.loads(self.state_path.read_text(encoding='utf-8'))
            if isinstance(raw, dict):
                for key, default_val in defaults.items():
                    val = raw.get(key)
                    if isinstance(default_val, bool):
                        if type(val) is bool:
                            defaults[key] = val
                    elif isinstance(default_val, float):
                        if type(val) in (int, float) and val >= 0:
                            defaults[key] = float(val)
                    elif isinstance(val, str):
                        defaults[key] = val[:300]
        except (OSError, ValueError, TypeError):
            pass
        return defaults

    def _save_state(self):
        with self._lock:
            payload = (json.dumps(self._state, indent=2) + '\n').encode('utf-8')
        try:
            atomic_write(self.state_path, payload, 0o600)
        except OSError:
            pass

    def _reconcile_startup(self):
        changed = False
        with self._lock:
            running_tuple = parse_semver(self.running_version)
            staged = self._state.get('staged_version') or ''
            if staged:
                try:
                    if running_tuple >= parse_semver(staged):
                        self._state['staged_version'] = ''
                        self._state['status'] = 'up_to_date'
                        self._state['error'] = ''
                        changed = True
                except ValueError:
                    self._state['staged_version'] = ''
                    changed = True
            latest = self._state.get('latest_version') or ''
            try:
                if not latest or parse_semver(latest) < running_tuple:
                    self._state['latest_version'] = self.running_version
                    changed = True
            except ValueError:
                self._state['latest_version'] = self.running_version
                changed = True
            if not self._state.get('staged_version'):
                try:
                    if parse_semver(self._state['latest_version']) <= running_tuple and self._state.get('status') in ('update_available', 'staged_for_restart', 'downloading', 'checking'):
                        self._state['status'] = 'up_to_date'
                        changed = True
                except ValueError:
                    pass
        if changed:
            self._save_state()

    def get_status(self, ytdlp_path=None):
        with self._lock:
            status = self._active_phase or self._state.get('status') or 'up_to_date'
            if not self._active_phase and self._state.get('staged_version'):
                status = 'staged_for_restart'
            return {
                'currentVersion': self.running_version,
                'latestVersion': self._state.get('latest_version') or self.running_version,
                'stagedVersion': self._state.get('staged_version') or '',
                'notifiedVersion': self._state.get('notified_version') or '',
                'status': status,
                'autoUpdate': bool(self._state.get('auto_update', True)),
                'notifyUpdates': bool(self._state.get('notify_updates', True)),
                'lastChecked': float(self._state.get('last_checked') or 0),
                'error': self._state.get('error') or '',
                'releaseUrl': self._state.get('release_url') or f'https://github.com/{REPO_SLUG}/releases',
                'ytdlpVersion': extractor_version_string(ytdlp_path) if ytdlp_path else '',
            }

    def set_preferences(self, auto_update=None, notify_updates=None):
        should_trigger_download = False
        with self._lock:
            if auto_update is not None:
                if type(auto_update) is not bool:
                    raise ValueError('Invalid autoUpdate value')
                self._state['auto_update'] = auto_update
            if notify_updates is not None:
                if type(notify_updates) is not bool:
                    raise ValueError('Invalid notifyUpdates value')
                self._state['notify_updates'] = notify_updates
            if self._state['auto_update'] and self._state.get('status') == 'update_available' and not self._state.get('staged_version'):
                should_trigger_download = True
        self._save_state()
        return should_trigger_download

    def ack_notification(self, version_str):
        clean = str(version_str or '').strip()
        if not clean:
            return
        with self._lock:
            self._state['notified_version'] = clean[:32]
        self._save_state()

    def check_for_plugin_update(self, force=False, install=None, now=None):
        now = time.time() if now is None else float(now)
        acquired = self._op_lock.acquire(blocking=bool(force))
        if not acquired:
            return self.get_status()
        try:
            with self._lock:
                last_checked = float(self._state.get('last_checked') or 0)
                had_error = bool(self._state.get('error'))
                ttl = CHECK_TTL_ERROR if had_error else CHECK_TTL_OK
                if not force and last_checked > 0 and 0 <= now - last_checked < ttl:
                    return self.get_status()
                self._active_phase = 'checking'

            release = json.loads(self._download(LATEST_RELEASE_API, MAX_API_BYTES).decode('utf-8'))
            tag = str(release.get('tag_name') or '').strip()
            if not tag or release.get('draft') or release.get('prerelease'):
                raise ValueError('Latest GitHub release is not a published stable version')
            latest_tuple = parse_semver(tag)
            latest_str = format_semver(latest_tuple)
            release_url = f'https://github.com/{REPO_SLUG}/releases/tag/{tag}'

            with self._lock:
                running_tuple = parse_semver(self.running_version)
                staged_str = self._state.get('staged_version') or ''
                staged_tuple = parse_semver(staged_str) if staged_str else (0, 0, 0)
                ceiling = max(running_tuple, staged_tuple)
                should_install = self._state.get('auto_update', True) if install is None else bool(install)

            if latest_tuple <= ceiling:
                with self._lock:
                    self._state['latest_version'] = format_semver(max(latest_tuple, ceiling))
                    self._state['last_checked'] = now
                    self._state['error'] = ''
                    self._state['release_url'] = release_url
                    self._state['status'] = 'staged_for_restart' if staged_str else 'up_to_date'
                    self._active_phase = None
                self._save_state()
                return self.get_status()

            zip_name = f'youtube-music-for-steam-{latest_str}.zip'
            sums_name = f'SHA256SUMS-{latest_str}.txt'
            expected_base = f'{RELEASE_DOWNLOAD_BASE}{tag}/'
            assets = release.get('assets') or []
            zip_asset = next((a for a in assets if isinstance(a, dict) and a.get('name') == zip_name), None)
            sums_asset = next((a for a in assets if isinstance(a, dict) and a.get('name') == sums_name), None)
            if not zip_asset or zip_asset.get('browser_download_url') != expected_base + zip_name:
                raise ValueError('Release installer ZIP asset is missing or invalid')
            if not sums_asset or sums_asset.get('browser_download_url') != expected_base + sums_name:
                raise ValueError('Release SHA256SUMS asset is missing or invalid')

            if not should_install:
                with self._lock:
                    self._state['latest_version'] = latest_str
                    self._state['last_checked'] = now
                    self._state['error'] = ''
                    self._state['release_url'] = release_url
                    self._state['status'] = 'update_available'
                    self._active_phase = None
                self._save_state()
                return self.get_status()

            with self._lock:
                self._state['latest_version'] = latest_str
                self._state['release_url'] = release_url
                self._active_phase = 'downloading'

            sums_text = self._download(expected_base + sums_name, MAX_API_BYTES).decode('utf-8')
            expected_sha = ''
            for line in sums_text.splitlines():
                parts = line.strip().split()
                if len(parts) == 2 and parts[1].lstrip('*') == zip_name:
                    expected_sha = parts[0].lower()
                    break
            if not re.fullmatch(r'[0-9a-f]{64}', expected_sha):
                raise ValueError('Invalid SHA-256 checksum in release manifest')

            zip_bytes = self._download(expected_base + zip_name, MAX_ZIP_BYTES)
            actual_sha = hashlib.sha256(zip_bytes).hexdigest().lower()
            asset_digest = str(zip_asset.get('digest') or '').lower()
            if actual_sha != expected_sha or (asset_digest and asset_digest != f'sha256:{actual_sha}'):
                raise ValueError('Downloaded plugin ZIP checksum mismatch')

            self._install_verified_zip(zip_bytes, latest_str)

            with self._lock:
                self._state['latest_version'] = latest_str
                self._state['staged_version'] = latest_str
                self._state['status'] = 'staged_for_restart'
                self._state['last_checked'] = now
                self._state['error'] = ''
                self._state['release_url'] = release_url
                self._active_phase = None
            self._save_state()
            return self.get_status()
        except Exception as err:
            with self._lock:
                self._state['last_checked'] = now
                self._state['error'] = f'Could not update plugin ({type(err).__name__}).'
                if not self._state.get('staged_version'):
                    try:
                        has_newer = parse_semver(self._state.get('latest_version') or '0.0.0') > parse_semver(self.running_version)
                    except ValueError:
                        has_newer = False
                    self._state['status'] = 'update_available' if has_newer else 'error'
                self._active_phase = None
            self._save_state()
            return self.get_status()
        finally:
            with self._lock:
                self._active_phase = None
            self._op_lock.release()

    def _install_verified_zip(self, zip_bytes, expected_version):
        self.settings_dir.mkdir(parents=True, exist_ok=True)
        staging_root = (self.settings_dir / f'.plugin-update-staging-{os.getpid()}').resolve()
        if staging_root.exists():
            shutil.rmtree(staging_root, ignore_errors=True)
        staging_root.mkdir(parents=True, exist_ok=True)
        try:
            extracted_rel_paths = []
            total_uncompressed = 0
            prefix = PLUGIN_FOLDER_NAME + '/'
            with zipfile.ZipFile(io.BytesIO(zip_bytes)) as archive:
                for info in archive.infolist():
                    name = info.filename.replace('\\', '/')
                    if name.endswith('/'):
                        continue
                    mode_hi = info.external_attr >> 16
                    if stat.S_ISLNK(mode_hi):
                        raise ValueError('Symlinks are not permitted in plugin updates')
                    if not name.startswith(prefix):
                        raise ValueError('Archive entry outside YouTube Music root folder')
                    rel = name[len(prefix):]
                    if not rel or rel.startswith('/') or '..' in rel.split('/'):
                        raise ValueError('Unsafe relative path in plugin archive')
                    total_uncompressed += max(0, int(info.file_size))
                    if total_uncompressed > MAX_UNCOMPRESSED_BYTES:
                        raise ValueError('Uncompressed plugin archive exceeds size limit')
                    dest = (staging_root / rel).resolve()
                    if not dest.is_relative_to(staging_root):
                        raise ValueError('Archive path escaped staging directory')
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    with archive.open(info, 'r') as src, open(dest, 'wb') as out:
                        shutil.copyfileobj(src, out, length=262144)
                    extracted_rel_paths.append(rel)

            for req in REQUIRED_FILES:
                candidate = staging_root / req
                if not candidate.is_file() or candidate.stat().st_size == 0:
                    raise ValueError(f'Missing required plugin file: {req}')

            plugin_meta = json.loads((staging_root / 'plugin.json').read_text(encoding='utf-8'))
            if plugin_meta.get('name') != PLUGIN_FOLDER_NAME:
                raise ValueError('Unexpected plugin.json name')
            pkg_ver = read_package_version(staging_root / 'package.json')
            if pkg_ver != expected_version:
                raise ValueError(f'Package version mismatch: expected {expected_version}, got {pkg_ver}')
            with open(staging_root / 'bin/node', 'rb') as node_f:
                if node_f.read(4) != b'\x7fELF':
                    raise ValueError('Staged Node runtime is not a Linux ELF binary')
            ytdlp_version(staging_root / 'bin/yt-dlp')

            uid = gid = None
            for owner_probe in (self.plugin_dir / 'main.py', self.settings_dir, self.plugin_dir):
                try:
                    st = os.stat(owner_probe)
                    uid, gid = getattr(st, 'st_uid', None), getattr(st, 'st_gid', None)
                    break
                except OSError:
                    continue

            try:
                old_manifest = set(json.loads(self.manifest_path.read_text(encoding='utf-8')))
            except Exception:
                old_manifest = set()

            # Stage package.json last so the on-disk version marker only advances
            # after every code, asset, and runtime file has been written cleanly.
            ordered_paths = sorted(extracted_rel_paths, key=lambda p: (p == 'package.json', p))
            for rel in ordered_paths:
                src_file = staging_root / rel
                dst_file = (self.plugin_dir / rel).resolve()
                if not dst_file.is_relative_to(self.plugin_dir):
                    raise ValueError('Destination path escaped plugin directory')
                is_exec = rel in EXECUTABLE_FILES
                mode = 0o755 if is_exec else 0o644
                if _files_equal(src_file, dst_file):
                    if is_exec:
                        try:
                            cur_mode = os.stat(dst_file, follow_symlinks=False).st_mode
                            if (cur_mode & 0o111) != 0o111:
                                os.chmod(dst_file, mode)
                        except OSError:
                            pass
                    continue
                if not dst_file.parent.exists():
                    dst_file.parent.mkdir(parents=True, exist_ok=True)
                    try:
                        os.chmod(dst_file.parent, 0o755)
                    except OSError:
                        pass
                    _safe_chown(dst_file.parent, uid, gid)
                tmp_dst = dst_file.parent / f'.{dst_file.name}.upd.{os.getpid()}'
                try:
                    shutil.copyfile(src_file, tmp_dst)
                    try:
                        os.chmod(tmp_dst, mode)
                    except OSError:
                        pass
                    _safe_chown(tmp_dst, uid, gid)
                    os.replace(tmp_dst, dst_file)
                except PermissionError:
                    # Decky Loader owns the top-level plugin folder and plugin.json
                    # as root:root 0755 while running unprivileged plugins as `deck`.
                    # Creating temp files in plugin_dir root raises PermissionError,
                    # whereas subdirectories are owned by `deck:deck` and existing
                    # root-level files (main.py, package.json, LICENSE) are writable
                    # in-place by `deck`.
                    if rel == 'plugin.json' and dst_file.is_file() and not dst_file.is_symlink() and _plugin_json_compatible(dst_file, src_file):
                        pass
                    elif not is_exec and dst_file.is_file() and not dst_file.is_symlink():
                        with open(src_file, 'rb') as src_f, open(dst_file, 'wb') as dst_f:
                            shutil.copyfileobj(src_f, dst_f, length=262144)
                            dst_f.flush()
                            os.fsync(dst_f.fileno())
                        try:
                            os.chmod(dst_file, mode)
                        except OSError:
                            pass
                    else:
                        raise
                finally:
                    try:
                        if tmp_dst.exists():
                            tmp_dst.unlink()
                    except OSError:
                        pass

            new_set = set(extracted_rel_paths)
            for stale_rel in sorted(old_manifest - new_set):
                if not isinstance(stale_rel, str) or '..' in stale_rel.split('/'):
                    continue
                stale_path = (self.plugin_dir / stale_rel).resolve()
                if stale_path.is_relative_to(self.plugin_dir) and stale_path.is_file():
                    try:
                        stale_path.unlink()
                    except OSError:
                        pass

            try:
                atomic_write(self.manifest_path, (json.dumps(sorted(new_set)) + '\n').encode('utf-8'), 0o600)
            except OSError:
                pass
        finally:
            shutil.rmtree(staging_root, ignore_errors=True)
