const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const Fragment = 'fragment';
const jsx = (type, props, key) => ({ type: type || Fragment, props: props || {}, key });
const walk = (node) => {
  if (!node || typeof node !== 'object') return [];
  const resolved = typeof node.type === 'function' && node.type.name === 'SettingsToggle'
    ? node.type(node.props || {})
    : node;
  return [resolved, ...[resolved.props?.children].flat(Infinity).flatMap(walk)];
};

function transpileLoad(file, modules = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  vm.runInNewContext(code, {
    exports,
    require: (name) => modules[name] || {},
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    ...globals,
  });
  return exports;
}

(async () => {
  // 1. Verify i18n keys for Automatic Updates exist in all 7 languages without adding storage reads
  const store = new Map();
  let reads = 0;
  const localStorage = {
    getItem: (k) => { reads++; return store.get(k) || null; },
    setItem: (k, v) => store.set(k, v),
  };
  const listeners = new Map();
  const win = {
    addEventListener: (n, fn) => { if (!listeners.has(n)) listeners.set(n, new Set()); listeners.get(n).add(fn); },
    removeEventListener: (n, fn) => listeners.get(n)?.delete(fn),
    dispatchEvent: (ev) => listeners.get(ev.type)?.forEach((fn) => fn(ev)),
  };
  class FakeEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } }
  const i18n = transpileLoad('src/services/i18n.ts', {}, {
    localStorage,
    window: win,
    navigator: { language: 'es-MX' },
    Event: FakeEvent,
    CustomEvent: FakeEvent,
  });
  const stopI18n = i18n.initI18nPreferences();
  assert.equal(i18n.translate('settings.updates'), 'Actualizaciones automáticas');
  assert.equal(i18n.translate('updates.toastReadyTitle', { version: '0.8.1' }), 'Actualización v0.8.1 lista');
  assert.equal(reads, 1, 'update translations do not add extra localStorage reads');
  for (const lang of ['en', 'es', 'fr', 'de', 'pt', 'it', 'ja']) {
    i18n.setLanguage(lang);
    assert.notEqual(i18n.translate('settings.updates'), 'settings.updates');
    assert.notEqual(i18n.translate('updates.statusStaged', { version: '0.8.1' }), 'updates.statusStaged');
  }
  i18n.setLanguage('es');

  // 2. Verify pluginUpdate.ts emits toast once per staged/available release and acknowledges notification
  const toasts = [];
  const acked = [];
  let backendStatus = {
    currentVersion: '0.8.0',
    latestVersion: '0.8.1',
    stagedVersion: '0.8.1',
    notifiedVersion: '',
    status: 'staged_for_restart',
    autoUpdate: true,
    notifyUpdates: true,
    lastChecked: 1000,
    error: '',
    releaseUrl: 'https://github.com/josejuanlr98/youtube-music-for-steam/releases/tag/v0.8.1',
    ytdlpVersion: '2026.12.12',
  };
  const pluginUpdate = transpileLoad('src/services/pluginUpdate.ts', {
    '@decky/api': {
      call: async (method, arg) => {
        if (method === 'get_plugin_update_status') return backendStatus;
        if (method === 'ack_plugin_update_notification') {
          acked.push(arg);
          backendStatus = { ...backendStatus, notifiedVersion: arg };
          return { success: true };
        }
        return {};
      },
    },
    './i18n': i18n,
    './notifications': {
      showSystemToast: (title, detail) => toasts.push({ title, detail }),
    },
  }, { window: win, CustomEvent: FakeEvent });

  const stopUpdater = pluginUpdate.initPluginUpdater();
  await pluginUpdate.pollPluginUpdateStatus();
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].title, 'Actualización v0.8.1 lista');
  assert.equal(toasts[0].detail, 'Se aplicará al reiniciar tu Steam Deck');
  assert.deepEqual(acked, ['staged:0.8.1']);

  // Second poll for same staged version must NOT duplicate toast
  await pluginUpdate.pollPluginUpdateStatus();
  assert.equal(toasts.length, 1, 'same staged version notifies only once');
  stopUpdater();
  stopI18n();

  // 3. Verify SettingsPage includes /youtube-music-settings/updates and controls update RPCs
  const slots = [];
  let cursor = 0, dirty = true, effects = [], renderFn, tree;
  const react = {
    useState: (init) => {
      const idx = cursor++;
      slots[idx] ??= { value: typeof init === 'function' ? init() : init };
      return [
        slots[idx].value,
        (next) => {
          const val = typeof next === 'function' ? next(slots[idx].value) : next;
          if (val !== slots[idx].value) { slots[idx].value = val; dirty = true; }
        },
      ];
    },
    useRef: (init) => { const idx = cursor++; slots[idx] ??= { current: init }; return slots[idx]; },
    useEffect: (fn, deps) => {
      const idx = cursor++, old = slots[idx];
      if (!old || deps?.some((v, i) => v !== old.deps?.[i])) {
        slots[idx] = { deps };
        effects.push(fn);
      }
    },
  };
  const rpcCalls = [];
  const settingsMod = transpileLoad('src/components/SettingsPage.tsx', {
    react,
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment },
    './ThemeScope': { ThemeScope: 'theme-scope' },
    '@decky/ui': { Focusable: 'focusable', DialogButton: 'button', ButtonItem: 'button', TextField: 'input', SidebarNavigation: 'sidebar' },
    '@decky/api': {
      call: async (method, payload) => {
        rpcCalls.push([method, payload]);
        if (method === 'get_plugin_update_status') return backendStatus;
        if (method === 'set_plugin_update_settings') {
          backendStatus = { ...backendStatus, ...payload };
          return backendStatus;
        }
        if (method === 'check_plugin_updates') return backendStatus;
        return {};
      },
    },
    '../services/i18n': { useI18n: () => ({ t: (k, vars) => (vars?.version ? `${k}:${vars.version}` : k) }), languageOptions: [] },
  }, { window: win, CustomEvent: FakeEvent });

  const pageTree = settingsMod.SettingsPage();
  const pages = walk(pageTree).find((n) => n.props?.pages).props.pages;
  const updatesPage = pages.find((p) => p.route === '/youtube-music-settings/updates');
  assert(updatesPage, 'SettingsPage exposes /youtube-music-settings/updates');

  renderFn = () => updatesPage.content.type(updatesPage.content.props);
  const pump = async () => {
    for (let i = 0; i < 8; i++) {
      while (dirty) {
        dirty = false;
        cursor = 0;
        tree = renderFn();
        const pending = effects;
        effects = [];
        pending.forEach((fn) => fn());
      }
      await new Promise((r) => setImmediate(r));
    }
  };
  await pump();

  const banner = walk(tree).find((n) => n.props?.className === 'ytm-update-banner');
  assert.equal(banner.props.children, 'updates.statusStaged:0.8.1');
  const toggles = walk(tree).filter((n) => n.props?.className === 'ytm-settings-toggle');
  assert.equal(toggles.length, 2, 'Updates tab renders automatic-update and notification toggles');
  await toggles[0].props.onClick();
  await pump();
  assert(rpcCalls.some(([m, p]) => m === 'set_plugin_update_settings' && p?.autoUpdate === false));

  const checkBtn = walk(tree).find((n) => n.type === 'button' && n.props?.children === 'updates.checkNow');
  assert(checkBtn, 'Updates tab renders Check for updates now button');
  await checkBtn.props.onClick();
  await pump();
  assert(rpcCalls.some(([m]) => m === 'check_plugin_updates'));

  // 4. Verify audioManager sets no-referrer on <audio> and reports stream errors on single-song failures
  const audioManagerSrc = fs.readFileSync('src/services/audioManager.ts', 'utf8');
  assert(audioManagerSrc.includes("referrerPolicy = 'no-referrer'"), 'audioManager sets referrerPolicy = no-referrer on <audio>');
  assert(audioManagerSrc.includes("notifyPlaybackError('Could not play audio stream from YouTube. Please retry.')"), 'audioManager surfaces stream failure notice');

  console.log('PASS v0.8.0 automatic GitHub plugin updates UI, localized notifications, and stream-error hardening');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
