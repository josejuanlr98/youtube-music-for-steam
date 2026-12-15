import { describe, it, expect, vi, beforeEach } from 'vitest';
import { extractAudioInfo, classifyAudioFailure, probeStreamUrl, DIRECT_AUDIO_FORMAT, PRIMARY_PLAYER_CLIENTS } from '../src/ytdlp.js';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Mock child_process.spawn
vi.mock('node:child_process', () => {
  return {
    spawn: vi.fn(),
  };
});

import { spawn } from 'node:child_process';
const mockSpawn = vi.mocked(spawn);

function createMockProcess(stdout: string, exitCode: number = 0): any {
  const proc = new EventEmitter();
  const stdoutStream = Readable.from([stdout]);
  const stderrStream = Readable.from([]);
  (proc as any).stdout = stdoutStream;
  (proc as any).stderr = stderrStream;
  setTimeout(() => proc.emit('close', exitCode), 10);
  return proc;
}

const sampleYtdlpOutput = JSON.stringify({
  id: 'dQw4w9WgXcQ',
  title: 'Rick Astley - Never Gonna Give You Up',
  uploader: 'Rick Astley',
  thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg',
  duration: 212,
  url: 'https://rr4---sn-example.googlevideo.com/videoplayback?expire=...',
  ext: 'm4a',
});

describe('extractAudioInfo', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it('passes the imported session through a private file on authenticated Stage 2 and removes it after extraction', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'ytm-extraction-test-'));
    try {
      const auth = join(directory, 'browser.json');
      writeFileSync(auth, JSON.stringify({cookie:'SID=synthetic'}));
      vi.stubEnv('YTCAST_BROWSER_AUTH_FILE', auth);

      let stage2CookieFile = '';
      mockSpawn.mockImplementation((_cmd, args) => {
        const argList = args as string[];
        if (mockSpawn.mock.calls.length === 1) {
          expect(argList).not.toContain('--cookies');
          expect(argList).toContain(PRIMARY_PLAYER_CLIENTS);
          const failProc = new EventEmitter() as any;
          failProc.stdout = Readable.from(['']);
          failProc.stderr = Readable.from(['ERROR: [youtube] song: Sign in to confirm your age']);
          setTimeout(() => failProc.emit('close', 1), 5);
          return failProc;
        }
        expect(argList[0]).toBe('--cookies');
        stage2CookieFile = argList[1];
        expect(existsSync(stage2CookieFile)).toBe(true);
        expect(argList.join(' ')).not.toContain('synthetic');
        return createMockProcess(sampleYtdlpOutput, 0);
      });

      await extractAudioInfo('song', '/path/to/yt-dlp');
      expect(mockSpawn).toHaveBeenCalledTimes(2);
      expect(stage2CookieFile).not.toBe('');
      expect(existsSync(stage2CookieFile)).toBe(false);
    } finally { vi.unstubAllEnvs(); rmSync(directory, {recursive:true, force:true}); }
  });

  it('extracts audio info from yt-dlp JSON output using direct JS-less primary stage', async () => {
    mockSpawn.mockImplementation(() => createMockProcess(sampleYtdlpOutput));

    const result = await extractAudioInfo('dQw4w9WgXcQ', '/path/to/yt-dlp');

    expect(result).toEqual({
      videoId: 'dQw4w9WgXcQ',
      title: 'Rick Astley - Never Gonna Give You Up',
      artist: 'Rick Astley',
      albumArt: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg',
      duration: 212,
      url: 'https://rr4---sn-example.googlevideo.com/videoplayback?expire=...',
    });

    expect(mockSpawn).toHaveBeenCalledTimes(1);
    expect(mockSpawn).toHaveBeenCalledWith(
      '/path/to/yt-dlp',
      ['--ignore-config', '--socket-timeout', '15', '--retries', '1', '--js-runtimes', `node:${process.execPath}`, '--remote-components', 'ejs:github', '--extractor-args', PRIMARY_PLAYER_CLIENTS, '-f', DIRECT_AUDIO_FORMAT, '-j', '--no-playlist', '--', 'dQw4w9WgXcQ'],
      expect.objectContaining({ stdio: ['ignore', 'pipe', 'pipe'] })
    );
  });

  it('rejects when yt-dlp exits with non-zero code', async () => {
    mockSpawn.mockImplementation(() => createMockProcess('', 1));

    await expect(extractAudioInfo('bad-id', '/path/to/yt-dlp'))
      .rejects.toMatchObject({code:'AUDIO_LOOKUP_FAILED', unavailable:false});
  });

  it('rejects when JSON output is invalid', async () => {
    mockSpawn.mockImplementation(() => createMockProcess('not json'));

    await expect(extractAudioInfo('test', '/path/to/yt-dlp'))
      .rejects.toThrow();
  });
  it('rejects missing audio URLs rather than reporting successful playback', async () => {
    mockSpawn.mockImplementation(() => createMockProcess(JSON.stringify({id:'song', title:'Song'})));
    await expect(extractAudioInfo('song', '/path/to/yt-dlp')).rejects.toThrow('No playable audio URL');
  });
  it('terminates hung extraction after a bounded wait', async () => {
    vi.useFakeTimers();
    try {
      const proc = new EventEmitter() as any;
      proc.stdout = new EventEmitter(); proc.stderr = new EventEmitter(); proc.kill = vi.fn();
      mockSpawn.mockReturnValue(proc);
      const result = expect(extractAudioInfo('song', '/path/to/yt-dlp')).rejects.toThrow('timed out');
      await vi.advanceTimersByTimeAsync(25000);
      await result;
      expect(proc.kill).toHaveBeenCalledWith('SIGKILL');
    } finally { vi.useRealTimers(); }
  });

  it('rejects unplayable HLS m3u8 manifest URLs in probeStreamUrl and falls back to Stage 2', async () => {
    expect(await probeStreamUrl('https://manifest.googlevideo.com/api/manifest/hls_playlist/id/1/index.m3u8', false)).toBe(false);
    const hlsOutput = JSON.stringify({
      ...JSON.parse(sampleYtdlpOutput),
      url: 'https://manifest.googlevideo.com/api/manifest/hls_playlist/id/1/index.m3u8',
    });
    mockSpawn
      .mockImplementationOnce(() => createMockProcess(hlsOutput, 0))
      .mockImplementationOnce(() => createMockProcess(sampleYtdlpOutput, 0));
    const result = await extractAudioInfo('dQw4w9WgXcQ', '/path/to/yt-dlp');
    expect(mockSpawn).toHaveBeenCalledTimes(2);
    expect(result.url).toContain('rr4---sn-example.googlevideo.com');
  });

  it('distinguishes global engine/provider failures from an unavailable song', () => {
    expect(classifyAudioFailure('HTTP Error 429: Too Many Requests').code).toBe('YOUTUBE_BLOCKED');
    expect(classifyAudioFailure('Sign in to confirm you are not a bot').code).toBe('YOUTUBE_VERIFICATION');
    expect(classifyAudioFailure('[youtube] abc429xyz: Requested format is not available').code).toBe('AUDIO_LOOKUP_FAILED');
    for (const text of ['No supported JavaScript runtime could be found', 'HTTP Error 429: Too Many Requests', 'Sign in to confirm you are not a bot', 'Connection timed out', 'Requested format is not available']) {
      expect(classifyAudioFailure(text).unavailable).toBe(false);
    }
    for (const text of ['Private video', 'Video unavailable', 'This video is not available in your country', 'Copyright removal']) {
      expect(classifyAudioFailure(text)).toMatchObject({code:'VIDEO_UNAVAILABLE',unavailable:true});
    }
  });
});
