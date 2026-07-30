import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ImportService } from '../../server/import-service.js';

const temporaryDirectories = [];

async function createService(overrides = {}, runCommand, dependencies = {}) {
  const outputDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'jsampler-test-'));
  temporaryDirectories.push(outputDirectory);
  return new ImportService(
    {
      outputDirectory,
      maxDurationSec: 900,
      maxQueuedImports: 4,
      maxConcurrentImports: 1,
      processTimeoutMs: 1000,
      fileTtlMs: 60_000,
      ytDlpPath: 'yt-dlp',
      ffmpegPath: 'ffmpeg',
      ...overrides
    },
    {
      createId: (() => {
        let id = 0;
        return () => `job-${++id}`;
      })(),
      runCommand,
      logError: () => {},
      ...dependencies
    }
  );
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true })
    )
  );
});

const parsedRequest = {
  source: 'youtube',
  url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  format: 'mp3',
  start: 0,
  maxDuration: 60,
  rightsConfirmed: true
};

async function waitForJob(service, id, expected) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const job = service.get(id);
    if (job?.status === expected) return job;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Job ${id} did not become ${expected}`);
}

describe('ImportService', () => {
  it('processes a job through the public status model', async () => {
    const ytDlpCalls = [];
    const service = await createService({}, async (command, args) => {
      if (command === 'yt-dlp') ytDlpCalls.push(args);
      if (command === 'yt-dlp' && args.includes('duration')) {
        return { stdout: '120', stderr: '' };
      }
      const outputIndex = args.indexOf('--output');
      if (outputIndex >= 0) {
        await fs.writeFile(args[outputIndex + 1], 'audio');
      }
      if (command === 'ffmpeg') {
        await fs.writeFile(args.at(-1), 'processed');
      }
      return { stdout: '', stderr: '' };
    });

    const queued = service.submit(parsedRequest);
    expect(queued).toMatchObject({
      job_id: 'job-1',
      status: 'queued',
      progress: 0
    });
    const ready = await waitForJob(service, 'job-1', 'ready');
    expect(ready).toMatchObject({
      status: 'ready',
      progress: 1,
      audio_url: '/media/job-1.mp3',
      duration_sec: 60,
      sample_rate: 44100,
      channels: 2
    });
    expect(ytDlpCalls[0]).not.toContain('--js-runtimes');
    service.close();
  });

  it('configures the requested JavaScript runtime for every yt-dlp call', async () => {
    const ytDlpCalls = [];
    const service = await createService(
      { ytDlpJsRuntime: 'node' },
      async (command, args) => {
        if (command === 'yt-dlp') {
          ytDlpCalls.push(args);
          if (args.includes('duration')) return { stdout: '120', stderr: '' };
          const outputIndex = args.indexOf('--output');
          await fs.writeFile(args[outputIndex + 1], 'audio');
        }
        if (command === 'ffmpeg') {
          await fs.writeFile(args.at(-1), 'processed');
        }
        return { stdout: '', stderr: '' };
      }
    );
    const queued = service.submit(parsedRequest);
    await waitForJob(service, queued.job_id, 'ready');
    expect(ytDlpCalls).toHaveLength(2);
    expect(
      ytDlpCalls.every(
        (args) => args[0] === '--js-runtimes' && args[1] === 'node'
      )
    ).toBe(true);
    service.close();
  });

  it('passes cloud access options to every yt-dlp call', async () => {
    const ytDlpCalls = [];
    const service = await createService(
      {
        ytDlpJsRuntime: 'node',
        ytDlpExtractorArgs: 'youtube:player_client=mweb',
        ytDlpCookiesPath: '/etc/secrets/youtube-cookies.txt',
        ytDlpProxy: 'http://proxy.example:8080',
        ytDlpForceIpv4: true
      },
      async (command, args) => {
        if (command === 'yt-dlp') {
          ytDlpCalls.push(args);
          if (args.includes('duration')) return { stdout: '120', stderr: '' };
          await fs.writeFile(args[args.indexOf('--output') + 1], 'audio');
        }
        if (command === 'ffmpeg') {
          await fs.writeFile(args.at(-1), 'processed');
        }
        return { stdout: '', stderr: '' };
      }
    );
    const queued = service.submit(parsedRequest);
    await waitForJob(service, queued.job_id, 'ready');
    for (const args of ytDlpCalls) {
      expect(args).toEqual(
        expect.arrayContaining([
          '--js-runtimes',
          'node',
          '--extractor-args',
          'youtube:player_client=mweb',
          '--cookies',
          '/etc/secrets/youtube-cookies.txt',
          '--proxy',
          'http://proxy.example:8080',
          '--force-ipv4'
        ])
      );
    }
    service.close();
  });

  it('returns a stable failure and continues the queue', async () => {
    let calls = 0;
    const service = await createService({}, async () => {
      calls += 1;
      if (calls === 1) {
        const error = new Error('yt-dlp missing');
        error.code = 'ENOENT';
        throw error;
      }
      return { stdout: '120', stderr: '' };
    });
    const first = service.submit(parsedRequest);
    const failed = await waitForJob(service, first.job_id, 'failed');
    expect(failed.error_code).toBe('DEPENDENCY_MISSING');
    expect(failed.message).toContain('not installed');
    service.close();
  });

  it('explains when yt-dlp must be updated', async () => {
    const service = await createService({}, async (command) => {
      const error = new Error(`${command} exited with code 1`);
      error.code = 'PROCESS_FAILED';
      error.command = command;
      error.stderr = 'ERROR: [youtube] h8NWqO85P6Y: The page needs to be reloaded.';
      throw error;
    });

    const queued = service.submit({
      ...parsedRequest,
      url: 'https://www.youtube.com/watch?v=h8NWqO85P6Y'
    });
    const failed = await waitForJob(service, queued.job_id, 'failed');
    expect(failed).toMatchObject({
      error_code: 'YTDLP_UPDATE_REQUIRED',
      message:
        'The installed yt-dlp is too old for YouTube. Update yt-dlp and restart JSampler.'
    });
    service.close();
  });

  it('reports and logs a YouTube cloud-network block', async () => {
    const logs = [];
    const service = await createService(
      { ytDlpProxy: 'http://user:secret@proxy.example:8080' },
      async (command) => {
        const error = new Error(`${command} exited with code 1`);
        error.code = 'PROCESS_FAILED';
        error.command = command;
        error.stderr =
          'ERROR: [youtube] Sign in to confirm you’re not a bot. Proxy http://user:secret@proxy.example:8080 failed. Use --cookies.';
        throw error;
      },
      { logError: (message) => logs.push(message) }
    );
    const queued = service.submit(parsedRequest);
    const failed = await waitForJob(service, queued.job_id, 'failed');
    expect(failed).toMatchObject({
      error_code: 'YOUTUBE_NETWORK_BLOCKED',
      message:
        'YouTube rejected this server network. Configure a proxy or cookie secret and redeploy.'
    });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('YOUTUBE_NETWORK_BLOCKED');
    expect(logs[0]).toContain('not a bot');
    expect(logs[0]).toContain('[redacted proxy]');
    expect(logs[0]).not.toContain('user:secret');
    service.close();
  });

  it('enforces queue capacity while one job is running', async () => {
    let release;
    const blocked = new Promise((resolve) => {
      release = resolve;
    });
    const service = await createService(
      { maxQueuedImports: 1 },
      async (_command, args) => {
        if (args.includes('duration')) {
          await blocked;
          return { stdout: '120', stderr: '' };
        }
        const outputIndex = args.indexOf('--output');
        if (outputIndex >= 0) await fs.writeFile(args[outputIndex + 1], 'audio');
        return { stdout: '', stderr: '' };
      }
    );
    service.submit(parsedRequest);
    await new Promise((resolve) => setTimeout(resolve, 0));
    service.submit(parsedRequest);
    expect(() => service.submit(parsedRequest)).toThrow(
      expect.objectContaining({ code: 'JOB_QUEUE_FULL' })
    );
    release();
    service.close();
  });
});
