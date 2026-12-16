const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const esbuild = require('esbuild');

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

async function testLoungeScreenIdSecretAndNoInfiniteLoop() {
  const {
    patchBindParams,
    patchPairingCodeRequestService,
    patchSession,
    loungeScreenSecretPatch,
  } = await import('../scripts/cast_receiver_patch.mjs');

  assert.throws(() => patchBindParams('changed upstream'), /Unexpected/);
  assert.throws(() => patchPairingCodeRequestService('changed upstream'), /Unexpected/);
  assert.throws(() => patchSession('changed upstream'), /Unexpected/);

  // Fail-closed check if Session/BindParams/PairingCodeRequestService were not loaded
  await assert.rejects(
    esbuild.build({
      stdin: { contents: 'export const noop = 1;' },
      bundle: true,
      write: false,
      plugins: [loungeScreenSecretPatch],
      logLevel: 'silent',
    }),
    /Lounge screenIdSecret patch was not fully applied/
  );

  // Bundle the real installed Session.js (which imports BindParams & PairingCodeRequestService)
  const receiverEntry = require.resolve('yt-cast-receiver');
  const sessionFile = path.join(path.dirname(receiverEntry), 'lib/app/Session.js');
  const built = await esbuild.build({
    entryPoints: [sessionFile],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    plugins: [loungeScreenSecretPatch],
    logLevel: 'silent',
  });
  const bundleCode = built.outputFiles[0].text;
  assert(bundleCode.includes('enable_screen_id_secret_generation=true'));
  assert(bundleCode.includes('enforce_screen_id_secret_validation'));

  const requests = [];
  let failInitSessionCount = 0;
  let generatedCount = 0;

  const fakeFetch = async (url, init = {}) => {
    const urlStr = String(url);
    const bodyStr = init.body ? init.body.toString() : '';
    requests.push({ url: urlStr, method: init.method || 'GET', body: bodyStr });

    if (urlStr.includes('generate_screen_id')) {
      generatedCount++;
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          screenId: `fresh-screen-id-${generatedCount}`,
          screenIdSecret: `fresh-secret-${generatedCount}`,
        }),
      };
    }
    if (urlStr.includes('get_lounge_token_batch')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          screens: [{ screenId: 'ok', loungeToken: `lounge-tok-${generatedCount}`, refreshIntervalInMillis: 3600000 }],
        }),
      };
    }
    if (urlStr.includes('/bc/bind')) {
      if (urlStr.includes('RID=rpc')) {
        // Real WHATWG ReadableStream for Readable.fromWeb(response.body) in RPCConnection
        return {
          ok: true,
          status: 200,
          body: new ReadableStream({
            start(controller) {
              const chunk = '[[0,["noop"]]]';
              controller.enqueue(Buffer.from(`${chunk.length}\n${chunk}\n`));
            },
          }),
        };
      }
      if (failInitSessionCount > 0 && !urlStr.includes('SID=')) {
        failInitSessionCount--;
        return {
          ok: true,
          status: 200,
          text: async () => '10\n[[0,["noop"]]]\n',
        };
      }
      if (!urlStr.includes('SID=')) {
        const payload = '[[0,["c","sid-123","",8]],[1,["S","gsess-456"]]]';
        return {
          ok: true,
          status: 200,
          text: async () => `${payload.length}\n${payload}`,
        };
      }
      return { ok: true, status: 200, text: async () => '2\n[]' };
    }
    if (urlStr.includes('register_pairing_code')) {
      return { ok: true, status: 200, text: async () => '' };
    }
    if (urlStr.includes('get_pairing_code')) {
      return { ok: true, status: 200, text: async () => '123-456-789-012' };
    }
    throw new Error(`Unexpected fetch URL: ${urlStr}`);
  };

  const mod = { exports: {} };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    require,
    fetch: fakeFetch,
    URL,
    URLSearchParams,
    TextDecoder,
    Buffer,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    setImmediate,
    clearImmediate,
    console,
    process,
  };
  sandbox.global = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(bundleCode, sandbox);
  const Session = mod.exports.default;

  const logger = {
    info() {},
    debug() {},
    warn() {},
    error(...args) { logger.errors.push(args.map(String).join(' ')); },
    errors: [],
  };

  // Case A: Legacy stored screenId WITHOUT screenIdSecret is replaced with a secret-backed screenId
  const storeMap = new Map([
    ['mdxContext.cl', { deviceId: 'persisted-dev-id', screenId: 'legacy-plain-26char-screen' }],
  ]);
  const dataStore = {
    get: async (k) => storeMap.get(k) || null,
    set: async (k, v) => { storeMap.set(k, v); },
  };

  const sessionA = new Session({
    screenName: 'YouTube on SteamDeck',
    screenApp: 'ytcr',
    brand: 'Valve',
    model: 'Steam Deck',
    dataStore,
    logger,
  });
  await sessionA.begin();

  assert(
    requests.some((r) => r.url.endsWith('/generate_screen_id?enable_screen_id_secret_generation=true')),
    'requests screenId with enable_screen_id_secret_generation=true'
  );
  const initBindReq = requests.find((r) => r.url.includes('/bc/bind?') && !r.url.includes('RID=rpc'));
  assert(initBindReq && initBindReq.url.includes('screenIdSecret=fresh-secret-1'), 'initSession carries screenIdSecret');
  assert(initBindReq.url.includes('enforce_screen_id_secret_validation=true'), 'initSession carries enforce_screen_id_secret_validation=true');

  await sessionA.registerPairingCode('999888777666');
  const regReq = requests.find((r) => r.url.includes('register_pairing_code'));
  assert(regReq && regReq.body.includes('screenIdSecret=fresh-secret-1'), 'DIAL registerPairingCode carries screenIdSecret');
  assert(regReq.body.includes('enforce_screen_id_secret_validation=true'));

  const savedCtx = storeMap.get('mdxContext.cl');
  assert.equal(savedCtx.deviceId, 'persisted-dev-id');
  assert.equal(savedCtx.screenId, 'fresh-screen-id-1');
  assert.equal(savedCtx.screenIdSecret, 'fresh-secret-1');
  await sessionA.end();

  // Case B: Failed initSession (missing SID/gsessionid) does NOT trigger LoungeScreenDisconnected or infinite refresh loop
  requests.length = 0;
  logger.errors.length = 0;
  failInitSessionCount = 5;
  const sessionB = new Session({
    screenName: 'YouTube on SteamDeck',
    screenApp: 'ytcr',
    brand: 'Valve',
    model: 'Steam Deck',
    dataStore: { get: async () => null, set: async () => {} },
    logger,
  });
  await assert.rejects(() => sessionB.begin(), /Failed to establish session/);
  await tick(60);
  assert.equal(
    requests.length,
    3,
    'failed session teardown stops cleanly after generate_screen_id + lounge_token + initSession with zero runaway retries'
  );
  assert(
    !logger.errors.some((e) => e.includes('removeAllListeners') || e.includes('loungeScreenDisconnected')),
    'no undefined oldRPC TypeError or LoungeScreenDisconnected error storm'
  );

  // Case C: Stale stored screenId+secret that fails initSession once self-heals by generating a fresh secret screenId
  requests.length = 0;
  failInitSessionCount = 1;
  const staleStore = new Map([
    ['mdxContext.cl', { deviceId: 'persisted-dev-id', screenId: 'stale-64-id', screenIdSecret: 'stale-secret' }],
  ]);
  const sessionC = new Session({
    screenName: 'YouTube on SteamDeck',
    screenApp: 'ytcr',
    brand: 'Valve',
    model: 'Steam Deck',
    dataStore: {
      get: async (k) => staleStore.get(k) || null,
      set: async (k, v) => { staleStore.set(k, v); },
    },
    logger,
  });
  await sessionC.begin();
  assert.notEqual(staleStore.get('mdxContext.cl').screenId, 'stale-64-id', 'stale stored screenId is replaced automatically');
  await sessionC.end();

  console.log('PASS Lounge screenIdSecret generation, legacy mdxContext upgrade, stale screen self-healing, and zero infinite retry loop');
}

async function testSingleGenerationStreamErrorRecovery() {
  const events = {};
  const calls = [];
  const errors = [];
  const timers = [];
  let playBehavior = async () => {};
  let rpcBehavior = async () => ({ success: true });

  const audio = {
    style: {},
    src: '',
    ended: false,
    paused: true,
    duration: 200,
    currentTime: 0,
    error: { code: 4 },
    setAttribute() {},
    getAttribute: () => audio.src,
    play: () => { audio.paused = false; return playBehavior(); },
    pause: () => { audio.paused = true; },
    removeAttribute: () => { audio.src = ''; },
    load() {},
    remove() {},
    addEventListener: (name, fn) => { events[name] = fn; },
    removeEventListener: (name) => { delete events[name]; },
  };

  class FakeSocket {
    static OPEN = 1;
    readyState = 1;
    send() {}
    close() {}
  }

  const api = {};
  const code = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, '../src/services/audioManager.ts'), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
  ).outputText;

  vm.runInNewContext(code, {
    exports: api,
    require: () => ({
      call: async (name, ...args) => {
        calls.push(name);
        return rpcBehavior(name, ...args);
      },
    }),
    console: { ...console, error() {} },
    document: { getElementById: () => audio },
    WebSocket: FakeSocket,
    AbortController,
    Date,
    fetch: async () => ({ ok: true, json: async () => null }),
    setTimeout: (fn, ms) => { if (ms !== 45000 && ms !== 20000) timers.push(fn); return timers.length; },
    clearTimeout() {},
    setInterval: () => 1,
    clearInterval() {},
  });

  api.initAudio();
  api.addPlaybackErrorListener((msg) => errors.push(msg));

  // Simulate Chromium firing BOTH the media 'error' event AND rejecting play() on the first attempt:
  let attempt = 0;
  playBehavior = async () => {
    attempt++;
    if (attempt === 1) {
      events.error();
      const domErr = new Error('Failed to load because no supported source was found.');
      domErr.name = 'NotSupportedError';
      throw domErr;
    }
  };
  rpcBehavior = async (name) => {
    if (name === 'get_current_track') {
      return { videoId: 'ojhuTz2uMwU', title: 'Recovered Song', url: 'https://audio.test/recovered-fresh', duration: 200 };
    }
    if (name === 'skip_unplayable') {
      return { stopped: true };
    }
    return { success: true };
  };

  await api.playTrack({ videoId: 'ojhuTz2uMwU', title: 'Recovered Song', url: 'https://audio.test/bad-initial', duration: 200 });
  while (timers.length) timers.shift()();
  await tick(20);

  assert.equal(calls.filter((c) => c === 'get_current_track').length, 1, 'fetches fresh stream URL once');
  assert(!calls.includes('skip_unplayable'), 'must not prematurely skip or fail on single-attempt dual error+rejection');
  assert.equal(api.getIsPlaying(), true, 'recovers and plays automatically on the first user click');
  assert.equal(api.getPlaybackError(), '', 'no false Could not play audio stream error shown');

  // Verify AbortError from interrupted play() never triggers error recovery
  calls.length = 0;
  playBehavior = async () => {
    const abortErr = new Error('The play() request was interrupted');
    abortErr.name = 'AbortError';
    throw abortErr;
  };
  await api.playTrack({ videoId: 'second-song', title: 'Second', url: 'https://audio.test/second', duration: 180 });
  while (timers.length) timers.shift()();
  await tick(10);
  assert(!calls.includes('get_current_track') && !calls.includes('skip_unplayable'), 'AbortError does not trigger stream retry/skip');

  api.destroyAudio();
  console.log('PASS single-generation dual error+rejection stream recovery and AbortError guard');
}

(async () => {
  await testLoungeScreenIdSecretAndNoInfiniteLoop();
  await testSingleGenerationStreamErrorRecovery();
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
