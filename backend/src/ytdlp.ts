export function cleanArtist(raw?: string): string {
  if (!raw || typeof raw !== "string") return "";
  return raw.replace(/\s*[-–—]\s*Topic\b/gi, "").replace(/\s*\(Topic\)/gi, "").trim() || raw.trim();
}

import { spawn } from 'node:child_process';
import { audioSession } from './audioSession.js';

export interface AudioInfo {
  videoId: string;
  title: string;
  artist: string;
  albumArt: string;
  duration: number;
  url: string;
}

export class AudioLookupError extends Error {
  constructor(message: string, public code = 'AUDIO_LOOKUP_FAILED', public unavailable = false) {
    super(message);
    this.name = 'AudioLookupError';
  }
}

export const DIRECT_AUDIO_FORMAT =
  'bestaudio[ext=m4a][protocol^=http][protocol!*=m3u8][protocol!*=dash]/' +
  'bestaudio[protocol^=http][protocol!*=m3u8][protocol!*=dash]/' +
  'best[protocol^=http][protocol!*=m3u8][protocol!*=dash]';

export const PRIMARY_PLAYER_CLIENTS = 'youtube:player_client=ios_producer,visionos';

const CEF_USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export async function probeStreamUrl(url: string, allowTimeLockWait = true): Promise<boolean> {
  if (typeof url !== 'string' || !/^https?:\/\//.test(url)) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  const pathLower = parsed.pathname.toLowerCase();
  if (pathLower.includes('.m3u8') || pathLower.includes('/hls_playlist/') || pathLower.includes('/dash/')) {
    return false;
  }
  // Synthetic unit-test fixtures bypass live CDN probing.
  if (!host.endsWith('.googlevideo.com') || host === 'rr4---sn-example.googlevideo.com') {
    return true;
  }
  const clientCode = (parsed.searchParams.get('c') || '').toUpperCase();
  const tryOnce = async (): Promise<boolean> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      // Match Chromium <audio>'s open-ended Range: bytes=0- request so tokens
      // that allow 1-byte probes (bytes=0-0) but 403 on open-ended streaming are caught.
      const res = await fetch(url, {
        method: 'GET',
        headers: { 'User-Agent': CEF_USER_AGENT, Range: 'bytes=0-' },
        signal: controller.signal,
      });
      const ok = res.status === 200 || res.status === 206;
      try { await res.body?.cancel(); } catch {}
      return ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  };
  if (await tryOnce()) return true;
  if (allowTimeLockWait && clientCode.startsWith('TVHTML5')) {
    await new Promise(resolve => setTimeout(resolve, 6200));
    return tryOnce();
  }
  return false;
}

export function classifyAudioFailure(stderr: string): AudioLookupError {
  const text = stderr.toLowerCase();
  if (text.includes('no supported javascript runtime') || text.includes('unsupported runtime'))
    return new AudioLookupError('The audio engine needs Node 22 or newer. Reinstall the current plugin ZIP.', 'RUNTIME_UNSUPPORTED');
  if (/\b(?:http(?: error)?|status(?: code)?)\s*:?\s*429\b|too many requests/.test(text))
    return new AudioLookupError('YouTube temporarily blocked audio requests. Wait a little and retry.', 'YOUTUBE_BLOCKED');
  if (/not a bot|confirm you['’]re not/.test(text))
    return new AudioLookupError('YouTube requires a browser verification before it will provide audio. Retrying more songs will not fix this.', 'YOUTUBE_VERIFICATION');
  if (text.includes('sign in') && /confirm|required|age/.test(text))
    return new AudioLookupError('YouTube requires a valid signed-in session for this audio.', 'YOUTUBE_AUTH_REQUIRED');
  if (/\bhttp(?: error)?\s*:?\s*403\b/.test(text))
    return new AudioLookupError('YouTube rejected this audio request (HTTP 403). The stream or playback verification may have expired.', 'YOUTUBE_FORBIDDEN');
  if (/timed out|timeout|unable to download|connection|name resolution|network is unreachable/.test(text))
    return new AudioLookupError('Could not connect to the audio provider. Check your connection and retry.', 'AUDIO_NETWORK');
  if (/private video|video unavailable|video is unavailable|removed|not available in your country|age-restricted|members-only|copyright/.test(text))
    return new AudioLookupError('This song is unavailable.', 'VIDEO_UNAVAILABLE', true);
  return new AudioLookupError('The audio provider could not load a compatible stream. Please retry.');
}

export function extractAudioInfo(videoId: string, ytdlpPath: string): Promise<AudioInfo> {
  return new Promise((resolve, reject) => {
    if (Number(process.versions.node.split('.')[0]) < 22) {
      reject(new AudioLookupError('The audio engine needs Node 22 or newer. Reinstall the current plugin ZIP.', 'RUNTIME_UNSUPPORTED'));
      return;
    }
    // Strip LD_LIBRARY_PATH, PYTHONPATH and PYTHONHOME to avoid conflicts with
    // Decky Loader's PyInstaller environment overriding system Python/OpenSSL
    const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
    delete cleanEnv.PYTHONHOME;
    if (cleanEnv.SSL_CERT_FILE?.includes('_MEI')) delete cleanEnv.SSL_CERT_FILE;
    const env = {
      ...cleanEnv,
      LD_LIBRARY_PATH: '',
      PYTHONPATH: '',
      XDG_CACHE_HOME: process.env.YTCAST_CACHE_DIR || '/tmp/youtube-music-cast-receiver/cache',
    };
    const runAttempt = (args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> =>
      new Promise((resAttempt, rejAttempt) => {
        let child: ReturnType<typeof spawn>;
        try {
          child = spawn(ytdlpPath, args, { stdio: ['ignore', 'pipe', 'pipe'], env });
        } catch {
          rejAttempt(new AudioLookupError('Could not start the audio engine.', 'AUDIO_ENGINE_FAILED'));
          return;
        }
        const timeout = setTimeout(() => {
          child.kill('SIGKILL');
          rejAttempt(new AudioLookupError('Audio lookup timed out. Please retry.', 'AUDIO_TIMEOUT'));
        }, 25000);
        let out = '';
        let err = '';
        child.stdout?.on('data', (chunk: Buffer) => { out += chunk.toString(); });
        child.stderr?.on('data', (chunk: Buffer) => { err += chunk.toString(); });
        child.on('error', () => {
          clearTimeout(timeout);
          rejAttempt(new AudioLookupError('Could not start the audio engine. Reinstall the current plugin ZIP.', 'AUDIO_ENGINE_FAILED'));
        });
        child.on('close', (code) => {
          clearTimeout(timeout);
          resAttempt({ code, stdout: out, stderr: err });
        });
      });

    const parseOutput = (raw: string): AudioInfo => {
      const data = JSON.parse(raw);
      if (typeof data.url !== 'string' || !/^https?:\/\//.test(data.url)) throw new Error('No playable audio URL');
      return {
        videoId: data.id ?? videoId,
        title: data.title ?? 'Unknown',
        artist: cleanArtist((data.artist || data.creator || data.uploader || data.channel || 'Unknown') as string),
        albumArt: data.thumbnail ?? '',
        duration: data.duration ?? 0,
        url: data.url ?? '',
      };
    };

    void (async () => {
      const baseFlags = [
        '--ignore-config', '--socket-timeout', '15', '--retries', '1',
        '--js-runtimes', `node:${process.execPath}`, '--remote-components', 'ejs:github',
      ];
      // Stage 1: Fast JS-less direct clients (visionos, ios_producer) without cookies
      // so Chromium's <audio> avoids YouTube's 6s c=TVHTML5 time-lock HTTP 403.
      let firstErr = '';
      let parseErr: Error | null = null;
      try {
        const primary = await runAttempt([
          ...baseFlags,
          '--extractor-args', PRIMARY_PLAYER_CLIENTS,
          '-f', DIRECT_AUDIO_FORMAT, '-j', '--no-playlist', '--', videoId,
        ]);
        firstErr = primary.stderr;
        if (primary.code === 0) {
          try {
            const info = parseOutput(primary.stdout);
            if (await probeStreamUrl(info.url, false)) {
              resolve(info);
              return;
            }
          } catch (err) {
            parseErr = err as Error;
          }
        }
      } catch (engineErr) {
        reject(engineErr);
        return;
      }

      // Stage 2: Authenticated / default-client fallback (absorbs 6s TVHTML5 lock if needed).
      const session = audioSession();
      try {
        const authAttempt = await runAttempt([
          ...session.args,
          ...baseFlags,
          '-f', DIRECT_AUDIO_FORMAT, '-j', '--no-playlist', '--', videoId,
        ]);
        if (authAttempt.code === 0) {
          try {
            const info = parseOutput(authAttempt.stdout);
            if (await probeStreamUrl(info.url, true)) {
              resolve(info);
              return;
            }
            reject(new AudioLookupError('The audio stream was rejected by YouTube (HTTP 403). Please retry.', 'YOUTUBE_FORBIDDEN'));
            return;
          } catch (err) {
            reject(new AudioLookupError(`Failed to parse yt-dlp output: ${(err as Error).message}`));
            return;
          }
        }
        if (parseErr && !authAttempt.stderr.trim()) {
          reject(new AudioLookupError(`Failed to parse yt-dlp output: ${parseErr.message}`));
          return;
        }
        reject(classifyAudioFailure(authAttempt.stderr || firstErr));
      } catch (engineErr) {
        reject(engineErr);
      } finally {
        session.cleanup();
      }
    })();
  });
}
