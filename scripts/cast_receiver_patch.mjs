import { readFile } from 'node:fs/promises';

function replaceOnce(source, label, anchor, replacement) {
  if (source.split(anchor).length !== 2) {
    throw new Error(`Unexpected yt-cast-receiver ${label} implementation. Review the build patch before building.`);
  }
  return source.replace(anchor, replacement);
}

// yt-cast-receiver 2.1.0 drops options.uuid before constructing peer-dial.
// Transform only the bundled copy; clean installs must reproduce the fix.
export function patchDialServer(source) {
  const anchor = '            expressApp,';
  if (source.split(anchor).length !== 2 || source.includes('uuid: options.uuid')) {
    throw new Error('Unexpected yt-cast-receiver DialServer implementation. Review the UUID patch before building.');
  }
  return source.replace(anchor, `${anchor}\n            uuid: options.uuid,`);
}

// Since mid-December 2026, YouTube Lounge requires screen IDs to be generated
// with `?enable_screen_id_secret_generation=true` and requires `screenIdSecret`
// + `enforce_screen_id_secret_validation=true` on bind and pairing requests.
// Also fixes an upstream infinite retry loop when Session.end() tears down an
// unestablished session (missing SID/gsessionid or undefined oldRPC).
export function patchBindParams(source) {
  if (source.includes('enforce_screen_id_secret_validation')) {
    throw new Error('Unexpected yt-cast-receiver BindParams implementation (already patched).');
  }
  return replaceOnce(
    source,
    'BindParams.toQueryString',
    '            zx: __classPrivateFieldGet(this, _BindParams_instances, "m", _BindParams_generateZX).call(this),\n            t: this.t\n        };',
    `            zx: __classPrivateFieldGet(this, _BindParams_instances, "m", _BindParams_generateZX).call(this),
            t: this.t,
            ...(this.screenIdSecret ? {
                screenIdSecret: this.screenIdSecret,
                enforce_screen_id_secret_validation: 'true'
            } : {})
        };`
  );
}

export function patchPairingCodeRequestService(source) {
  if (source.includes('enforce_screen_id_secret_validation')) {
    throw new Error('Unexpected yt-cast-receiver PairingCodeRequestService implementation (already patched).');
  }
  return replaceOnce(
    source,
    'PairingCodeRequestService.getCodeAndEmit',
    `        'screen_name': __classPrivateFieldGet(this, _PairingCodeRequestService_screen, "f").name,
        'device_id': __classPrivateFieldGet(this, _PairingCodeRequestService_bindParams, "f").id
    });`,
    `        'screen_name': __classPrivateFieldGet(this, _PairingCodeRequestService_screen, "f").name,
        'device_id': __classPrivateFieldGet(this, _PairingCodeRequestService_bindParams, "f").id,
        ...(__classPrivateFieldGet(this, _PairingCodeRequestService_screen, "f").secret ? {
            screenIdSecret: __classPrivateFieldGet(this, _PairingCodeRequestService_screen, "f").secret,
            screenId: __classPrivateFieldGet(this, _PairingCodeRequestService_screen, "f").id,
            enforce_screen_id_secret_validation: 'true'
        } : {})
    });`
  );
}

export function patchSession(source) {
  if (source.includes('enable_screen_id_secret_generation')) {
    throw new Error('Unexpected yt-cast-receiver Session implementation (already patched).');
  }
  let out = source;

  // 1. Ignore legacy stored screenId entries that lack screenIdSecret so a
  //    fresh 64-char screenId + screenIdSecret pair is generated and persisted.
  out = replaceOnce(
    out,
    'Session.begin storedMdxContext',
    `            if (storedMdxContext?.screenId) {
                __classPrivateFieldGet(this, _Session_screen, "f").id = storedMdxContext.screenId;
                isScreenIdFromDataStore = true;
            }`,
    `            if (storedMdxContext?.screenId && storedMdxContext.screenIdSecret) {
                const storedScreen = __classPrivateFieldGet(this, _Session_screen, "f");
                storedScreen.id = storedMdxContext.screenId;
                storedScreen.secret = storedMdxContext.screenIdSecret;
                __classPrivateFieldGet(this, _Session_bindParams, "f").screenIdSecret = storedMdxContext.screenIdSecret;
                isScreenIdFromDataStore = true;
            }`
  );

  // 2. Unpack { screenId, screenIdSecret } from #generateScreenId().
  out = replaceOnce(
    out,
    'Session.begin generateScreenId',
    `            if (!__classPrivateFieldGet(this, _Session_screen, "f").id) {
                __classPrivateFieldGet(this, _Session_screen, "f").id = await __classPrivateFieldGet(this, _Session_instances, "m", _Session_generateScreenId).call(this);
            }
            let loungeToken;
            try {
                loungeToken = await __classPrivateFieldGet(this, _Session_instances, "m", _Session_getLoungeToken).call(this);
            }
            catch (error) {
                if (!isScreenIdFromDataStore) {
                    throw error;
                }
                // Maybe error was caused by using screenId from DataStore.
                // We generate a fresh screenId and try refetching lounge token.
                __classPrivateFieldGet(this, _Session_logger, "f").error(\`[yt-cast-receiver] (\${__classPrivateFieldGet(this, _Session_client, "f").name}) Failed to obtain lounge token with screen Id from stored MDX context (\${__classPrivateFieldGet(this, _Session_screen, "f").id}):\`, error, 'Going to generate fresh screen Id and try again...');
                __classPrivateFieldGet(this, _Session_screen, "f").id = await __classPrivateFieldGet(this, _Session_instances, "m", _Session_generateScreenId).call(this);
                loungeToken = await __classPrivateFieldGet(this, _Session_instances, "m", _Session_getLoungeToken).call(this);
            }`,
    `            const applyGeneratedScreen = ({ screenId, screenIdSecret }) => {
                const screenObj = __classPrivateFieldGet(this, _Session_screen, "f");
                screenObj.id = screenId;
                screenObj.secret = screenIdSecret;
                __classPrivateFieldGet(this, _Session_bindParams, "f").screenIdSecret = screenIdSecret;
            };
            if (!__classPrivateFieldGet(this, _Session_screen, "f").id) {
                applyGeneratedScreen(await __classPrivateFieldGet(this, _Session_instances, "m", _Session_generateScreenId).call(this));
            }
            let loungeToken;
            try {
                loungeToken = await __classPrivateFieldGet(this, _Session_instances, "m", _Session_getLoungeToken).call(this);
            }
            catch (error) {
                if (!isScreenIdFromDataStore) {
                    throw error;
                }
                __classPrivateFieldGet(this, _Session_logger, "f").error(\`[yt-cast-receiver] (\${__classPrivateFieldGet(this, _Session_client, "f").name}) Failed to obtain lounge token with screen Id from stored MDX context (\${__classPrivateFieldGet(this, _Session_screen, "f").id}):\`, error, 'Going to generate fresh screen Id and try again...');
                applyGeneratedScreen(await __classPrivateFieldGet(this, _Session_instances, "m", _Session_generateScreenId).call(this));
                isScreenIdFromDataStore = false;
                loungeToken = await __classPrivateFieldGet(this, _Session_instances, "m", _Session_getLoungeToken).call(this);
            }`
  );

  // 3. Self-heal if a stored screenId+secret passes loungeToken fetch but fails initSession (missing SID/gsessionid).
  out = replaceOnce(
    out,
    'Session.begin rpc query test',
    `            try {
                __classPrivateFieldGet(this, _Session_bindParams, "f").toQueryString('rpc');
            }
            catch (error) {
                if (error instanceof IncompleteAPIDataError) {
                    throw new IncompleteAPIDataError(\`(\${__classPrivateFieldGet(this, _Session_client, "f").name}) Query string test failed\`, (error).info?.missing);
                }
                throw error;
            }`,
    `            try {
                __classPrivateFieldGet(this, _Session_bindParams, "f").toQueryString('rpc');
            }
            catch (error) {
                if (isScreenIdFromDataStore && error instanceof IncompleteAPIDataError) {
                    __classPrivateFieldGet(this, _Session_logger, "f").warn(\`[yt-cast-receiver] (\${__classPrivateFieldGet(this, _Session_client, "f").name}) Stored screen Id failed session init; generating fresh screen Id with secret...\`);
                    isScreenIdFromDataStore = false;
                    __classPrivateFieldGet(this, _Session_bindParams, "f").reset();
                    applyGeneratedScreen(await __classPrivateFieldGet(this, _Session_instances, "m", _Session_generateScreenId).call(this));
                    const retryToken = await __classPrivateFieldGet(this, _Session_instances, "m", _Session_getLoungeToken).call(this);
                    __classPrivateFieldGet(this, _Session_bindParams, "f").updateWithLoungeToken(retryToken);
                    const retryInit = await __classPrivateFieldGet(this, _Session_instances, "m", _Session_getInitSessionMessages).call(this);
                    for (const cmd of retryInit) {
                        if (cmd.name === 'c' || cmd.name === 'S') {
                            __classPrivateFieldGet(this, _Session_bindParams, "f").updateWithMessage(cmd);
                        }
                        else if (cmd.name === 'loungeStatus') {
                            __classPrivateFieldGet(this, _Session_instances, "m", _Session_handleMessage).call(this, [cmd]);
                        }
                    }
                    __classPrivateFieldGet(this, _Session_bindParams, "f").toQueryString('rpc');
                }
                else if (error instanceof IncompleteAPIDataError) {
                    throw new IncompleteAPIDataError(\`(\${__classPrivateFieldGet(this, _Session_client, "f").name}) Query string test failed\`, (error).info?.missing);
                }
                else {
                    throw error;
                }
            }`
  );

  // 4. Only dispatch LoungeScreenDisconnected when bind parameters are actually established.
  out = replaceOnce(
    out,
    'Session.end disconnect guard',
    `            __classPrivateFieldGet(this, _Session_taskQueue, "f").clear();
            __classPrivateFieldGet(this, _Session_instances, "m", _Session_clearDeferredMessages).call(this);
            try {
                await this.sendMessage(new Message.LoungeScreenDisconnected());
                __classPrivateFieldGet(this, _Session_taskQueue, "f").start() // In case stopped elsewhere (e.g. \`#refreshLoungeToken()\`)
                    .catch((error) => __classPrivateFieldGet(this, _Session_logger, "f").error('[yt-cast-receiver] Caught error starting task queue:', error));
            }`,
    `            __classPrivateFieldGet(this, _Session_instances, "m", _Session_clearLoungeTokenRefreshTimer).call(this);
            __classPrivateFieldGet(this, _Session_taskQueue, "f").clear();
            __classPrivateFieldGet(this, _Session_instances, "m", _Session_clearDeferredMessages).call(this);
            try {
                const bp = __classPrivateFieldGet(this, _Session_bindParams, "f");
                if (bp.loungeIdToken && bp.SID && bp.gsessionid) {
                    await this.sendMessage(new Message.LoungeScreenDisconnected());
                    __classPrivateFieldGet(this, _Session_taskQueue, "f").start()
                        .catch((error) => __classPrivateFieldGet(this, _Session_logger, "f").error('[yt-cast-receiver] Caught error starting task queue:', error));
                }
            }`
  );

  // 5. Send screenIdSecret with DIAL registerPairingCode.
  out = replaceOnce(
    out,
    'Session.registerPairingCode',
    `            'screen_name': __classPrivateFieldGet(this, _Session_screen, "f").name,
            'device_id': __classPrivateFieldGet(this, _Session_bindParams, "f").id
        });`,
    `            'screen_name': __classPrivateFieldGet(this, _Session_screen, "f").name,
            'device_id': __classPrivateFieldGet(this, _Session_bindParams, "f").id,
            ...(__classPrivateFieldGet(this, _Session_screen, "f").secret ? {
                screenIdSecret: __classPrivateFieldGet(this, _Session_screen, "f").secret,
                enforce_screen_id_secret_validation: 'true'
            } : {})
        });`
  );

  // 6. Guard undefined oldRPC in #refreshLoungeToken() finally block.
  out = replaceOnce(
    out,
    'Session.refreshLoungeToken oldRPC guard',
    `        oldRPC.removeAllListeners();
        oldRPC.close();`,
    `        if (oldRPC) {
            oldRPC.removeAllListeners();
            oldRPC.close();
        }`
  );

  // 7. Request screenId with enable_screen_id_secret_generation=true and parse JSON.
  out = replaceOnce(
    out,
    'Session.generateScreenId',
    `}, _Session_generateScreenId = async function _Session_generateScreenId() {
    const url = URLS.GENERATE_SCREEN_ID;
    let response;
    try {
        response = await fetch(url);
    }
    catch (error) {
        throw new ConnectionError(\`(\${__classPrivateFieldGet(this, _Session_client, "f").name}) Connection error in generating screen Id\`, url, error);
    }
    try {
        const screenId = await response.text();
        __classPrivateFieldGet(this, _Session_logger, "f").debug(\`[yt-cast-receiver] (\${__classPrivateFieldGet(this, _Session_client, "f").name}) Obtained screen ID: \${screenId}\`);
        return screenId;
    }
    catch (error) {
        throw new DataError(\`(\${__classPrivateFieldGet(this, _Session_client, "f").name}) Screen Id data error\`, error);
    }
},`,
    `}, _Session_generateScreenId = async function _Session_generateScreenId() {
    const url = \`\${URLS.GENERATE_SCREEN_ID}?enable_screen_id_secret_generation=true\`;
    let response;
    try {
        response = await fetch(url);
    }
    catch (error) {
        throw new ConnectionError(\`(\${__classPrivateFieldGet(this, _Session_client, "f").name}) Connection error in generating screen Id\`, url, error);
    }
    try {
        const text = (await response.text()).trim();
        if (!text.startsWith('{')) {
            __classPrivateFieldGet(this, _Session_logger, "f").debug(\`[yt-cast-receiver] (\${__classPrivateFieldGet(this, _Session_client, "f").name}) Obtained screen ID (without secret): \${text}\`);
            return { screenId: text };
        }
        const { screenId, screenIdSecret } = JSON.parse(text);
        if (!screenId) {
            throw Error(\`Unexpected response: \${text}\`);
        }
        __classPrivateFieldGet(this, _Session_logger, "f").debug(\`[yt-cast-receiver] (\${__classPrivateFieldGet(this, _Session_client, "f").name}) Obtained screen ID: \${screenId}\${screenIdSecret ? ' (with secret)' : ''}\`);
        return { screenId, screenIdSecret };
    }
    catch (error) {
        throw new DataError(\`(\${__classPrivateFieldGet(this, _Session_client, "f").name}) Screen Id data error\`, error);
    }
},`
  );

  // 8. Never enter #refreshLoungeToken() retry loops while stopping/stopped or disconnecting.
  out = replaceOnce(
    out,
    'Session.createSendMessageTask onError guard',
    `        onError: (task, error) => {
            const smTask = task;
            __classPrivateFieldGet(this, _Session_logger, "f").error(\`[yt-cast-receiver] (\${this.client.name}) Error occurred in SendMessageTask:\`, smTask.message, error);`,
    `        onError: (task, error) => {
            const smTask = task;
            const curStatus = __classPrivateFieldGet(this, _Session_status, "f");
            if (curStatus === STATUSES.STOPPING || curStatus === STATUSES.STOPPED || smTask.message?.name === 'loungeScreenDisconnected') {
                reject(error);
                return;
            }
            __classPrivateFieldGet(this, _Session_logger, "f").error(\`[yt-cast-receiver] (\${this.client.name}) Error occurred in SendMessageTask:\`, smTask.message, error);`
  );

  // 9. Persist screenIdSecret in mdxContext.
  out = replaceOnce(
    out,
    'Session.mdxContext getter',
    `}, _Session_mdxContext_get = function _Session_mdxContext_get() {
    return {
        deviceId: __classPrivateFieldGet(this, _Session_bindParams, "f").id,
        screenId: __classPrivateFieldGet(this, _Session_screen, "f").id
    };
};`,
    `}, _Session_mdxContext_get = function _Session_mdxContext_get() {
    return {
        deviceId: __classPrivateFieldGet(this, _Session_bindParams, "f").id,
        screenId: __classPrivateFieldGet(this, _Session_screen, "f").id,
        screenIdSecret: __classPrivateFieldGet(this, _Session_screen, "f").secret
    };
};`
  );

  return out;
}

export const persistentDialIdentity = {
  name: 'persistent-dial-identity',
  setup(build) {
    let patched = false;
    build.onStart(() => { patched = false; });
    build.onLoad({ filter: /[/\\]yt-cast-receiver[/\\]dist[/\\]lib[/\\]dial[/\\]DialServer\.js$/ }, async ({ path }) => {
      const contents = patchDialServer(await readFile(path, 'utf8'));
      patched = true;
      return { contents, loader: 'js' };
    });
    build.onEnd(result => {
      if (!result.errors.length && !patched) throw new Error('DialServer UUID patch was not applied. Refusing to ship a receiver with random identity.');
    });
  },
};

export const loungeScreenSecretPatch = {
  name: 'lounge-screen-secret-patch',
  setup(build) {
    let patchedBind = false;
    let patchedPairing = false;
    let patchedSession = false;
    build.onStart(() => {
      patchedBind = false;
      patchedPairing = false;
      patchedSession = false;
    });
    build.onLoad({ filter: /[/\\]yt-cast-receiver[/\\]dist[/\\]lib[/\\]app[/\\]BindParams\.js$/ }, async ({ path }) => {
      const contents = patchBindParams(await readFile(path, 'utf8'));
      patchedBind = true;
      return { contents, loader: 'js' };
    });
    build.onLoad({ filter: /[/\\]yt-cast-receiver[/\\]dist[/\\]lib[/\\]app[/\\]PairingCodeRequestService\.js$/ }, async ({ path }) => {
      const contents = patchPairingCodeRequestService(await readFile(path, 'utf8'));
      patchedPairing = true;
      return { contents, loader: 'js' };
    });
    build.onLoad({ filter: /[/\\]yt-cast-receiver[/\\]dist[/\\]lib[/\\]app[/\\]Session\.js$/ }, async ({ path }) => {
      const contents = patchSession(await readFile(path, 'utf8'));
      patchedSession = true;
      return { contents, loader: 'js' };
    });
    build.onEnd(result => {
      if (!result.errors.length && (!patchedBind || !patchedPairing || !patchedSession)) {
        throw new Error(
          `Lounge screenIdSecret patch was not fully applied (BindParams=${patchedBind}, PairingCodeRequestService=${patchedPairing}, Session=${patchedSession}).`
        );
      }
    });
  },
};
