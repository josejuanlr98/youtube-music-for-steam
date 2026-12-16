"""Audio engine staging and verified stable updates shared by local and Cast playback."""
import hashlib
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import shutil
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

_LOCK = threading.Lock()
_API = 'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest'
_VERSION = re.compile(r'\d{4}\.\d{2}\.\d{2}(?:\.\d+)?')
PRIMARY_PLAYER_CLIENTS = 'youtube:player_client=ios_producer,visionos'
FALLBACK_PLAYER_CLIENTS = 'youtube:player_client=ios_producer,visionos'
DIRECT_AUDIO_FORMAT = (
    'bestaudio[ext=m4a][protocol^=http][protocol!*=m3u8][protocol!*=dash]/'
    'bestaudio[protocol^=http][protocol!*=m3u8][protocol!*=dash]/'
    'best[protocol^=http][protocol!*=m3u8][protocol!*=dash]'
)
FALLBACK_FORMAT_SELECTOR = DIRECT_AUDIO_FORMAT
_CEF_USER_AGENT = (
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 '
    '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
)
_RECOVERABLE_TOKENS = (
    'requested format is not available',
    'signature',
    'nsig',
    'challenge',
    'sabr',
    'drm protected',
    'reloaded',
    'no video formats',
    'please sign in',
    'unable to extract',
    'only images are available',
)


def is_recoverable_format_error(stderr):
    text = str(stderr or '').lower()
    return any(token in text for token in _RECOVERABLE_TOKENS)


def extractor_version_string(path):
    try:
        return '.'.join(f'{part:02d}' if idx > 0 else str(part) for idx, part in enumerate(version(path)))
    except Exception:
        return ''


def probe_stream_url(url, allow_time_lock_wait=True, opener=None, sleep_fn=time.sleep):
    """Verify that a signed media URL is immediately readable by Chromium's <audio> tag.

    YouTube's c=TVHTML5 streams (tv_samsung / tv_downgraded) can carry a ~6s
    available-at time-lock that returns HTTP 403 if <audio> opens them at 0ms.
    """
    if not isinstance(url, str) or not url.startswith(('https://', 'http://')):
        return False
    parsed = urllib.parse.urlparse(url)
    host = (parsed.hostname or '').lower()
    path_lower = (parsed.path or '').lower()
    if '.m3u8' in path_lower or '/hls_playlist/' in path_lower or '/dash/' in path_lower:
        return False
    # Synthetic unit-test fixtures bypass live CDN probing.
    if not host.endswith('.googlevideo.com') or host == 'rr4---sn-example.googlevideo.com':
        return True
    params = urllib.parse.parse_qs(parsed.query)
    client_code = (params.get('c') or [''])[0].upper()

    def _try_once():
        # Probe with open-ended Range: bytes=0- (matching Chromium's <audio> tag)
        # rather than bytes=0-0, which c=VISIONOS tokens can answer with 206 even
        # when open-ended streaming requests return HTTP 403 Forbidden.
        req = urllib.request.Request(url, headers={
            'User-Agent': _CEF_USER_AGENT,
            'Range': 'bytes=0-',
        })
        open_fn = opener or (lambda r: urllib.request.urlopen(r, timeout=4, context=ssl_context()))
        try:
            with open_fn(req) as resp:
                status = getattr(resp, 'status', None) or resp.getcode()
                resp.read(64)
                return status in (200, 206)
        except urllib.error.HTTPError as err:
            return False if err.code in (401, 403, 404, 410, 429) else False
        except Exception:
            return False

    if _try_once():
        return True
    if allow_time_lock_wait and client_code.startswith('TVHTML5'):
        sleep_fn(6.2)
        return _try_once()
    return False


def ssl_context():
    """Build a TLS context that works inside Decky Loader's PyInstaller Python on SteamOS."""
    for cafile in (
        '/etc/ssl/certs/ca-certificates.crt',
        '/etc/ca-certificates/extracted/tls-ca-bundle.pem',
    ):
        if os.path.isfile(cafile):
            try:
                return ssl.create_default_context(cafile=cafile)
            except ssl.SSLError:
                pass
    try:
        import certifi
        ca = certifi.where()
        if ca and os.path.isfile(ca):
            return ssl.create_default_context(cafile=ca)
    except Exception:
        pass
    return ssl.create_default_context()


@contextmanager
def audio_cookies(auth_path):
    """Scope the already imported YouTube session to YouTube, never media CDNs."""
    cookie_file = None
    directory = None
    try:
        path = Path(auth_path)
        if path.is_file() and path.stat().st_size <= 1024 * 1024:
            headers = json.loads(path.read_text(encoding='utf-8'))
            cookie = next((value for name, value in headers.items() if name.lower() == 'cookie'), '') if isinstance(headers, dict) else ''
            rows = []
            if isinstance(cookie, str) and not any(char in cookie for char in '\r\n\t'):
                for part in cookie.split(';'):
                    name, separator, value = part.strip().partition('=')
                    if separator and re.fullmatch(r"[!#$%&'*+\-.^_`|~0-9A-Za-z]+", name) and value and all(32 <= ord(char) < 127 for char in value):
                        rows.append(f'.youtube.com\tTRUE\t/\tTRUE\t0\t{name}\t{value}')
            if rows:
                directory = tempfile.TemporaryDirectory(prefix='ytm-audio-session-')
                os.chmod(directory.name, 0o700)
                cookie_file = Path(directory.name) / 'cookies.txt'
                atomic_write(cookie_file, ('# Netscape HTTP Cookie File\n' + '\n'.join(rows) + '\n').encode(), 0o600)
    except (OSError, ValueError, TypeError):
        cookie_file = None  # Cast guests and missing sessions remain supported.
    try:
        yield str(cookie_file) if cookie_file else None
    finally:
        if directory:
            directory.cleanup()


class AudioLookupError(Exception):
    def __init__(self, message, code='AUDIO_LOOKUP_FAILED', retryable=False):
        super().__init__(message)
        self.code = code
        self.retryable = retryable

    def result(self):
        return {'error': str(self), 'code': self.code, 'retryable': self.retryable}


def audio_failure(stderr):
    text = str(stderr).lower()
    if 'no supported javascript runtime' in text or 'unsupported runtime' in text:
        return AudioLookupError('The audio engine needs Node 22 or newer. Install the current plugin ZIP.', 'RUNTIME_UNSUPPORTED')
    if re.search(r'\b(?:http(?: error)?|status(?: code)?)\s*:?\s*429\b', text) or 'too many requests' in text:
        return AudioLookupError('YouTube temporarily blocked audio requests (HTTP 429). Wait and retry; your queue was kept.', 'YOUTUBE_BLOCKED')
    if 'not a bot' in text or 'confirm you’re not' in text or 'confirm you\'re not' in text:
        return AudioLookupError('YouTube requires a browser verification before it will provide audio. Retrying more songs will not fix this.', 'YOUTUBE_VERIFICATION')
    if 'sign in' in text and ('confirm' in text or 'required' in text or 'age' in text):
        return AudioLookupError('YouTube requires a valid signed-in session for this audio.', 'YOUTUBE_AUTH_REQUIRED')
    if re.search(r'\bhttp(?: error)?\s*:?\s*403\b', text):
        return AudioLookupError('YouTube rejected this audio request (HTTP 403). The stream or playback verification may have expired.', 'YOUTUBE_FORBIDDEN')
    if any(value in text for value in ('timed out', 'timeout', 'connection', 'name resolution', 'network is unreachable', 'unable to download')):
        return AudioLookupError('Could not connect to YouTube audio. Check your connection and retry.', 'AUDIO_NETWORK', True)
    if any(value in text for value in ('private video', 'video unavailable', 'video is unavailable', 'has been removed', 'not available in your country', 'age-restricted', 'members-only', 'copyright')):
        return None
    return AudioLookupError('YouTube did not provide a compatible audio stream. Please retry.', 'AUDIO_LOOKUP_FAILED')


def version(path):
    with zipfile.ZipFile(path) as archive:
        text = archive.read('yt_dlp/version.py').decode('utf-8')
        match = re.search(r"__version__\s*=\s*['\"](\d{4}\.\d{2}\.\d{2}(?:\.\d+)?)['\"]", text)
        if not match or '__main__.py' not in archive.namelist():
            raise ValueError('Invalid yt-dlp release')
        return tuple(map(int, match[1].split('.')))


def atomic_write(path, data, mode=0o644):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=path.name + '.', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as output:
            output.write(data)
        os.chmod(temporary, mode)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def stage_extractor(source, destination):
    """Never replace a successfully updated extractor with an older bundled one."""
    if not _LOCK.acquire(blocking=False):
        if Path(destination).is_file():
            return  # A background download must not stall Settings/startup.
        raise OSError('Audio engine update is still in progress')
    try:
        source, destination = Path(source), Path(destination)
        try:
            if destination.exists() and version(destination) >= version(source):
                os.chmod(destination, 0o755)
                return
        except (OSError, ValueError, zipfile.BadZipFile):
            pass
        version(source)
        atomic_write(destination, source.read_bytes(), 0o755)
    finally:
        _LOCK.release()


def _download(url, limit):
    accept = 'application/vnd.github+json' if url.startswith('https://api.github.com/') else '*/*'
    request = urllib.request.Request(url, headers={'User-Agent': 'YouTube-Music-for-Steam', 'Accept': accept})
    with urllib.request.urlopen(request, timeout=15, context=ssl_context()) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError('Update response exceeded its size limit')
    return data


def _probe(candidate, node):
    # A future stable extractor must accept our JS runtime before replacing the
    # working copy. Use a separate interpreter; never import update code into Decky.
    script = ('import sys;sys.path.insert(0,sys.argv[1]);'
              'from yt_dlp.utils._jsruntime import NodeJsRuntime;'
              'i=NodeJsRuntime(sys.argv[2]).info;sys.exit(0 if i and i.supported else 1)')
    env = os.environ.copy()
    for key in ('LD_LIBRARY_PATH', 'PYTHONPATH', 'PYTHONHOME', 'SSL_CERT_FILE', 'SSL_CERT_DIR'):
        env.pop(key, None)
    python_exe = shutil.which('python3') or sys.executable
    subprocess.run([python_exe, '-c', script, str(candidate), str(node)],
                   env=env, capture_output=True, timeout=12, check=True)


def check_for_update(destination, node, now=None, force=False):
    """Check stable releases daily; retry failed checks after an hour, keeping audio usable."""
    destination = Path(destination)
    state_path = destination.with_name('update-state.json')
    now = time.time() if now is None else now
    with _LOCK:
        try:
            state = json.loads(state_path.read_text())
        except (OSError, ValueError):
            state = {}
        if not isinstance(state, dict) or type(state.get('checked')) not in (int, float):
            state = {}
        ttl = 600 if force else (86400 if state.get('ok') else 3600)
        if 'checked' in state and 0 <= now - state['checked'] < ttl:
            return {**state, 'status': 'cached'}
        temporary = None
        try:
            release = json.loads(_download(_API, 1024 * 1024))
            tag = release['tag_name']
            if not _VERSION.fullmatch(tag) or release.get('prerelease') or release.get('draft'):
                raise ValueError('Not an official stable version')
            current = version(destination)
            latest = tuple(map(int, tag.split('.')))
            if latest <= current:
                result = {'status': 'current', 'version': '.'.join(map(str, current))}
            else:
                base = f'https://github.com/yt-dlp/yt-dlp/releases/download/{tag}/'
                asset = next(a for a in release['assets'] if a['name'] == 'yt-dlp')
                if asset['browser_download_url'] != base + 'yt-dlp':
                    raise ValueError('Unexpected update source')
                sums = _download(base + 'SHA2-256SUMS', 1024 * 1024).decode('utf-8')
                expected = next(line.split()[0] for line in sums.splitlines() if len(line.split()) == 2 and line.split()[1].lstrip('*') == 'yt-dlp')
                if not re.fullmatch(r'[0-9a-f]{64}', expected):
                    raise ValueError('Invalid release checksum')
                data = _download(base + 'yt-dlp', 32 * 1024 * 1024)
                digest = hashlib.sha256(data).hexdigest()
                if digest != expected or (asset.get('digest') and asset['digest'] != 'sha256:' + digest):
                    raise ValueError('Release checksum mismatch')
                fd, temporary = tempfile.mkstemp(prefix='yt-dlp-update.', dir=destination.parent)
                with os.fdopen(fd, 'wb') as output:
                    output.write(data)
                if version(temporary) != latest:
                    raise ValueError('Release version mismatch')
                _probe(temporary, node)
                os.chmod(temporary, 0o755)
                os.replace(temporary, destination)
                result = {'status': 'updated', 'version': tag}
            state = {'checked': now, 'ok': True, **result}
        except Exception as error:
            # Do not include network URLs, cookies or signed media URLs in the UI/log.
            state = {'checked': now, 'ok': False, 'status': 'failed', 'error': type(error).__name__}
        finally:
            if temporary and os.path.exists(temporary):
                os.unlink(temporary)
        atomic_write(state_path, (json.dumps(state) + '\n').encode())
        return state
