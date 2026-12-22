import hashlib
import io
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from test_regressions import module

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'py_modules'))
import ytm_plugin_updater as updater_mod
from ytm_plugin_updater import LATEST_RELEASE_API, RELEASE_DOWNLOAD_BASE, PluginUpdateManager


def make_fake_ytdlp(ver='2026.12.12'):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as zf:
        zf.writestr('yt_dlp/version.py', f"__version__ = '{ver}'\n")
        zf.writestr('__main__.py', 'print("ok")\n')
    return b'#!/usr/bin/env python3\n' + buf.getvalue()


def make_release_zip(version='0.8.1', extra_files=None, bad_symlink=False, traversal=False, wrong_pkg_version=None):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
        files = {
            'plugin.json': json.dumps({'name': 'YouTube Music', 'author': 'josejuanlr98'}).encode(),
            'package.json': json.dumps({'name': 'decky-youtube-music-cast', 'version': wrong_pkg_version or version}).encode(),
            'main.py': f'# version {version}\nclass Plugin:\n    pass\n'.encode(),
            'dist/index.js': f'// frontend {version}\n'.encode(),
            'backend/out/server.cjs': f'// backend {version}\n'.encode(),
            'bin/node': b'\x7fELF-linux-node-runtime-binary',
            'bin/yt-dlp': make_fake_ytdlp('2026.12.12'),
            **(extra_files or {}),
        }
        for rel, data in files.items():
            info = zipfile.ZipInfo(f'YouTube Music/{rel}')
            info.create_system = 3
            is_exec = rel in ('bin/node', 'bin/yt-dlp')
            info.external_attr = ((stat.S_IFREG | (0o755 if is_exec else 0o644)) << 16)
            zf.writestr(info, data)
        if bad_symlink:
            sym = zipfile.ZipInfo('YouTube Music/evil-link')
            sym.create_system = 3
            sym.external_attr = ((stat.S_IFLNK | 0o777) << 16)
            zf.writestr(sym, b'/etc/passwd')
        if traversal:
            zf.writestr('YouTube Music/../../escaped.txt', b'escaped')
    return buf.getvalue()


class PluginUpdaterTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.plugin_dir = self.root / 'YouTube Music'
        self.settings_dir = self.root / 'settings'
        self.plugin_dir.mkdir(parents=True)
        self.settings_dir.mkdir(parents=True)
        (self.plugin_dir / 'package.json').write_text(json.dumps({'version': '0.8.0'}), encoding='utf-8')
        (self.plugin_dir / 'plugin.json').write_text(json.dumps({'name': 'YouTube Music'}), encoding='utf-8')
        (self.plugin_dir / 'main.py').write_text('# old 0.8.0\n', encoding='utf-8')

    def _mock_github(self, version='0.8.1', zip_bytes=None, bad_sha=False, prerelease=False, wrong_url=False):
        tag = f'v{version}'
        payload_zip = zip_bytes if zip_bytes is not None else make_release_zip(version)
        real_sha = hashlib.sha256(payload_zip).hexdigest()
        manifest_sha = ('0' * 64) if bad_sha else real_sha
        zip_name = f'youtube-music-for-steam-{version}.zip'
        sums_name = f'SHA256SUMS-{version}.txt'
        base = 'https://evil.example/' if wrong_url else f'{RELEASE_DOWNLOAD_BASE}{tag}/'
        release_json = {
            'tag_name': tag,
            'draft': False,
            'prerelease': prerelease,
            'assets': [
                {
                    'name': zip_name,
                    'browser_download_url': base + zip_name,
                    'digest': f'sha256:{manifest_sha}',
                },
                {
                    'name': f'youtube-music-for-steam-{version}-source.zip',
                    'browser_download_url': base + f'youtube-music-for-steam-{version}-source.zip',
                },
                {
                    'name': sums_name,
                    'browser_download_url': base + sums_name,
                },
            ],
        }

        def download(url, limit):
            if url == LATEST_RELEASE_API:
                return json.dumps(release_json).encode('utf-8')
            if url.endswith(sums_name):
                return f'{manifest_sha}  {zip_name}\n{"1"*64}  youtube-music-for-steam-{version}-source.zip\n'.encode('utf-8')
            if url.endswith(zip_name):
                return payload_zip
            raise AssertionError(f'Unexpected URL {url}')

        return download

    def test_auto_update_stages_files_for_next_restart_and_clears_after_reboot(self):
        mgr = PluginUpdateManager(self.plugin_dir, self.settings_dir, download_fn=self._mock_github('0.8.1'))
        status = mgr.check_for_plugin_update(force=True, now=100000)
        self.assertEqual(status['status'], 'staged_for_restart')
        self.assertEqual(status['currentVersion'], '0.8.0')
        self.assertEqual(status['latestVersion'], '0.8.1')
        self.assertEqual(status['stagedVersion'], '0.8.1')
        # Disk files are updated for next boot while running_version remains 0.8.0 in RAM
        self.assertEqual(json.loads((self.plugin_dir / 'package.json').read_text())['version'], '0.8.1')
        self.assertIn('0.8.1', (self.plugin_dir / 'dist/index.js').read_text())
        self.assertTrue((self.plugin_dir / 'bin/node').is_file())
        self.assertTrue((self.plugin_dir / 'bin/yt-dlp').is_file())

        # Simulate Steam Deck restart: new PluginUpdateManager reads 0.8.1 from package.json
        after_reboot = PluginUpdateManager(self.plugin_dir, self.settings_dir, download_fn=self._mock_github('0.8.1'))
        reboot_status = after_reboot.get_status(ytdlp_path=self.plugin_dir / 'bin/yt-dlp')
        self.assertEqual(reboot_status['currentVersion'], '0.8.1')
        self.assertEqual(reboot_status['stagedVersion'], '')
        self.assertEqual(reboot_status['status'], 'up_to_date')
        self.assertEqual(reboot_status['ytdlpVersion'], '2026.12.12')

    def test_manual_mode_reports_available_until_user_applies_update(self):
        mgr = PluginUpdateManager(self.plugin_dir, self.settings_dir, download_fn=self._mock_github('0.8.2'))
        mgr.set_preferences(auto_update=False, notify_updates=True)
        status = mgr.check_for_plugin_update(force=True, now=200000)
        self.assertEqual(status['status'], 'update_available')
        self.assertEqual(status['stagedVersion'], '')
        self.assertEqual(json.loads((self.plugin_dir / 'package.json').read_text())['version'], '0.8.0')

        mgr.ack_notification('available:0.8.2')
        self.assertEqual(mgr.get_status()['notifiedVersion'], 'available:0.8.2')

        installed = mgr.check_for_plugin_update(force=True, install=True, now=200010)
        self.assertEqual(installed['status'], 'staged_for_restart')
        self.assertEqual(installed['stagedVersion'], '0.8.2')
        self.assertEqual(json.loads((self.plugin_dir / 'package.json').read_text())['version'], '0.8.2')

    def test_rejects_bad_checksum_prerelease_untrusted_url_symlink_and_traversal(self):
        cases = [
            self._mock_github('0.8.1', bad_sha=True),
            self._mock_github('0.8.1', prerelease=True),
            self._mock_github('0.8.1', wrong_url=True),
            self._mock_github('0.8.1', zip_bytes=make_release_zip('0.8.1', bad_symlink=True)),
            self._mock_github('0.8.1', zip_bytes=make_release_zip('0.8.1', traversal=True)),
            self._mock_github('0.8.1', zip_bytes=make_release_zip('0.8.1', wrong_pkg_version='0.8.0')),
        ]
        for idx, dl in enumerate(cases):
            (self.settings_dir / 'plugin-update-state.json').unlink(missing_ok=True)
            mgr = PluginUpdateManager(self.plugin_dir, self.settings_dir, download_fn=dl)
            res = mgr.check_for_plugin_update(force=True, now=300000 + idx * 10)
            self.assertNotEqual(res['status'], 'staged_for_restart')
            self.assertTrue(bool(res['error']))
            self.assertEqual(json.loads((self.plugin_dir / 'package.json').read_text())['version'], '0.8.0')
            self.assertFalse((self.root / 'escaped.txt').exists())

    async def test_plugin_rpc_endpoints_expose_and_control_updater(self):
        plugin = module.Plugin()
        mgr = PluginUpdateManager(self.plugin_dir, self.settings_dir, download_fn=self._mock_github('0.8.3'))
        plugin._plugin_updater = mgr
        with patch.object(module, 'check_for_update', return_value={'status': 'current'}):
            st1 = await plugin.set_plugin_update_settings({'autoUpdate': False, 'notifyUpdates': True})
            self.assertFalse(st1['autoUpdate'])
            st2 = await plugin.check_plugin_updates()
            self.assertEqual(st2['status'], 'update_available')
            self.assertEqual(st2['latestVersion'], '0.8.3')
            await plugin.ack_plugin_update_notification('available:0.8.3')
            self.assertEqual((await plugin.get_plugin_update_status())['notifiedVersion'], 'available:0.8.3')
            st3 = await plugin.apply_plugin_update()
            self.assertEqual(st3['status'], 'staged_for_restart')
            self.assertEqual(st3['stagedVersion'], '0.8.3')

    def test_decky_root_owned_plugin_dir_and_readonly_plugin_json_succeed(self):
        # Reproduce Decky Loader's exact filesystem layout on SteamOS:
        # - subdirectories (dist/, backend/out/, bin/) are writable by `deck`
        # - root-level main.py, package.json, LICENSE are writable in-place by `deck`
        # - plugin.json is owned by root:root (read-only to `deck`, 0o444)
        # - top-level plugin_dir is owned by root:root 0755 (non-writable directory
        #   to `deck`, simulated via 0o555 for non-root user)
        for sub in ('dist', 'backend/out', 'bin', 'py_modules'):
            (self.plugin_dir / sub).mkdir(parents=True, exist_ok=True)
        (self.plugin_dir / 'LICENSE').write_text('BSD-3-Clause old\n', encoding='utf-8')
        (self.plugin_dir / 'dist/index.js').write_text('// old 0.8.0\n', encoding='utf-8')
        (self.plugin_dir / 'backend/out/server.cjs').write_text('// old backend\n', encoding='utf-8')
        (self.plugin_dir / 'bin/node').write_bytes(b'\x7fELF-linux-node-runtime-binary')
        (self.plugin_dir / 'bin/node').chmod(0o755)
        (self.plugin_dir / 'bin/yt-dlp').write_bytes(make_fake_ytdlp('2026.11.23'))
        (self.plugin_dir / 'bin/yt-dlp').chmod(0o755)
        (self.plugin_dir / 'plugin.json').write_text(
            json.dumps({'name': 'YouTube Music', 'author': 'josejuanlr98', 'flags': ['_root'], 'api_version': 1}),
            encoding='utf-8',
        )
        node_inode_before = (self.plugin_dir / 'bin/node').stat().st_ino

        def restore_perms():
            try:
                self.plugin_dir.chmod(0o755)
                (self.plugin_dir / 'plugin.json').chmod(0o644)
            except OSError:
                pass

        self.addCleanup(restore_perms)
        (self.plugin_dir / 'plugin.json').chmod(0o444)
        self.plugin_dir.chmod(0o555)

        if os.geteuid() == 0:
            self.skipTest('Non-root POSIX directory permission semantics require unprivileged uid')

        # Updated release changes publish description in plugin.json + updates LICENSE, main.py, dist, backend, yt-dlp
        updated_plugin_json = json.dumps({
            'name': 'YouTube Music',
            'author': 'josejuanlr98',
            'flags': ['_root'],
            'api_version': 1,
            'publish': {'description': 'Updated description'},
        }).encode('utf-8')
        zip_082 = make_release_zip('0.8.2', extra_files={
            'plugin.json': updated_plugin_json,
            'LICENSE': b'BSD-3-Clause updated\n',
        })
        mgr = PluginUpdateManager(self.plugin_dir, self.settings_dir, download_fn=self._mock_github('0.8.2', zip_bytes=zip_082))
        status = mgr.check_for_plugin_update(force=True, now=400000)
        self.assertEqual(status['status'], 'staged_for_restart', f"Unexpected error: {status.get('error')}")
        self.assertEqual(status['error'], '')
        self.assertEqual(status['stagedVersion'], '0.8.2')
        self.assertEqual(json.loads((self.plugin_dir / 'package.json').read_text())['version'], '0.8.2')
        self.assertIn('version 0.8.2', (self.plugin_dir / 'main.py').read_text())
        self.assertEqual((self.plugin_dir / 'LICENSE').read_text(), 'BSD-3-Clause updated\n')
        self.assertIn('0.8.2', (self.plugin_dir / 'dist/index.js').read_text())
        # Identical 124MB-equivalent bin/node should not have been rewritten
        self.assertEqual((self.plugin_dir / 'bin/node').stat().st_ino, node_inode_before)

        # However, if a release attempts to escalate plugin.json flags while plugin.json is root-owned, fail closed
        escalated_plugin_json = json.dumps({
            'name': 'YouTube Music',
            'author': 'josejuanlr98',
            'flags': ['root'],
            'api_version': 1,
        }).encode('utf-8')
        zip_083 = make_release_zip('0.8.3', extra_files={'plugin.json': escalated_plugin_json})
        mgr2 = PluginUpdateManager(self.plugin_dir, self.settings_dir, download_fn=self._mock_github('0.8.3', zip_bytes=zip_083))
        status2 = mgr2.check_for_plugin_update(force=True, now=410000)
        self.assertNotEqual(status2['status'], 'staged_for_restart')
        self.assertIn('PermissionError', status2['error'])


if __name__ == '__main__':
    unittest.main()
