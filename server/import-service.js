import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

export class ImportServiceError extends Error {
  constructor(code, message, status = 500) {
    super(message);
    this.name = 'ImportServiceError';
    this.code = code;
    this.status = status;
  }
}

export function runCommand(command, args, { timeoutMs = 300_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let finished = false;

    const timeout = setTimeout(() => {
      if (finished) return;
      finished = true;
      child.kill('SIGKILL');
      const error = new Error(`${command} timed out`);
      error.code = 'PROCESS_TIMEOUT';
      reject(error);
    }, timeoutMs);
    timeout.unref?.();

    child.stdout.on('data', (data) => {
      stdout += data.toString();
    });
    child.stderr.on('data', (data) => {
      stderr += data.toString();
    });
    child.on('error', (error) => {
      finished = true;
      clearTimeout(timeout);
      error.command = command;
      error.stderr = stderr.trim();
      reject(error);
    });
    child.on('close', (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      if (code === 0) {
        resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
      } else {
        const error = new Error(`${command} exited with code ${code}: ${stderr.trim()}`);
        error.code = 'PROCESS_FAILED';
        error.command = command;
        error.stdout = stdout.trim();
        error.stderr = stderr.trim();
        reject(error);
      }
    });
  });
}

export class ImportService {
  constructor(config, dependencies = {}) {
    this.config = config;
    this.runCommand = dependencies.runCommand ?? runCommand;
    this.fs = dependencies.fs ?? fs;
    this.createId = dependencies.createId ?? randomUUID;
    this.logError = dependencies.logError ?? console.error;
    this.jobs = new Map();
    this.queue = [];
    this.running = 0;
    this.cleanupTimers = new Set();
    this.closed = false;
  }

  async initialize() {
    await this.fs.mkdir(this.config.outputDirectory, { recursive: true });
  }

  submit(request) {
    if (this.closed) {
      throw new ImportServiceError('SERVICE_UNAVAILABLE', 'Import service is stopping', 503);
    }
    if (this.queue.length >= this.config.maxQueuedImports) {
      throw new ImportServiceError(
        'JOB_QUEUE_FULL',
        'The import queue is full; try again later',
        503
      );
    }

    const id = this.createId();
    const job = {
      id,
      request,
      status: 'queued',
      progress: 0,
      message: 'Waiting to start',
      errorCode: null,
      createdAt: Date.now(),
      audioUrl: null,
      mime: null,
      durationSec: null,
      sampleRate: null,
      channels: null,
      outputPath: null
    };
    this.jobs.set(id, job);
    this.queue.push(job);
    queueMicrotask(() => this.#drain());
    return this.toPublicJob(job);
  }

  get(id) {
    const job = this.jobs.get(id);
    return job ? this.toPublicJob(job) : null;
  }

  toPublicJob(job) {
    const response = {
      job_id: job.id,
      status: job.status,
      progress: job.progress,
      message: job.message
    };
    if (job.status === 'ready') {
      Object.assign(response, {
        audio_url: job.audioUrl,
        mime: job.mime,
        duration_sec: job.durationSec,
        sample_rate: job.sampleRate,
        channels: job.channels
      });
    }
    if (job.status === 'failed') response.error_code = job.errorCode;
    return response;
  }

  close() {
    this.closed = true;
    for (const timer of this.cleanupTimers) clearTimeout(timer);
    this.cleanupTimers.clear();
  }

  async #drain() {
    if (this.closed) return;
    while (
      this.running < this.config.maxConcurrentImports &&
      this.queue.length > 0
    ) {
      const job = this.queue.shift();
      this.running += 1;
      this.#process(job)
        .catch(() => {})
        .finally(() => {
          this.running -= 1;
          this.#drain();
        });
    }
  }

  async #process(job) {
    const { request } = job;
    const outputPath = path.join(
      this.config.outputDirectory,
      `${job.id}.${request.format}`
    );
    job.outputPath = outputPath;

    try {
      await this.initialize();
      this.#update(job, 'running', 0.08, 'Reading video details');
      const durationResult = await this.runCommand(
        this.config.ytDlpPath,
        this.#ytDlpArgs([
          '--print',
          'duration',
          '--no-playlist',
          request.url
        ]),
        { timeoutMs: this.config.processTimeoutMs }
      );
      const sourceDuration = Number.parseFloat(durationResult.stdout);
      if (!Number.isFinite(sourceDuration) || sourceDuration <= 0) {
        throw new ImportServiceError(
          'INVALID_MEDIA',
          'The source duration could not be determined'
        );
      }
      if (sourceDuration > this.config.maxDurationSec) {
        throw new ImportServiceError(
          'SOURCE_TOO_LONG',
          `The source exceeds the ${this.config.maxDurationSec}-second limit`,
          400
        );
      }
      if (request.start >= sourceDuration) {
        throw new ImportServiceError(
          'INVALID_START',
          'Start must be before the end of the source',
          400
        );
      }

      this.#update(job, 'running', 0.25, 'Downloading audio');
      await this.runCommand(
        this.config.ytDlpPath,
        this.#ytDlpArgs([
          '--extract-audio',
          '--audio-format',
          request.format,
          '--audio-quality',
          '0',
          '--no-playlist',
          '--output',
          outputPath,
          request.url
        ]),
        { timeoutMs: this.config.processTimeoutMs }
      );

      const outputDuration = Math.min(
        request.maxDuration,
        sourceDuration - request.start
      );
      const needsTranscode =
        request.start > 0 ||
        outputDuration < sourceDuration ||
        request.format === 'wav';

      if (needsTranscode) {
        this.#update(job, 'running', 0.72, 'Preparing audio');
        const temporaryPath = path.join(
          this.config.outputDirectory,
          `${job.id}.processed.${request.format}`
        );
        const ffmpegArgs = [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          String(request.start),
          '-i',
          outputPath,
          '-t',
          String(outputDuration),
          '-vn',
          '-ac',
          '2',
          '-ar',
          '44100'
        ];
        if (request.format === 'mp3') ffmpegArgs.push('-b:a', '192k');
        ffmpegArgs.push(temporaryPath);
        await this.runCommand(this.config.ffmpegPath, ffmpegArgs, {
          timeoutMs: this.config.processTimeoutMs
        });
        await this.fs.rename(temporaryPath, outputPath);
      }

      await this.fs.stat(outputPath);
      job.status = 'ready';
      job.progress = 1;
      job.message = 'Audio is ready';
      job.audioUrl = `/media/${path.basename(outputPath)}`;
      job.mime = request.format === 'wav' ? 'audio/wav' : 'audio/mpeg';
      job.durationSec = outputDuration;
      job.sampleRate = 44_100;
      job.channels = 2;
      this.#scheduleCleanup(job);
    } catch (error) {
      const failure = this.#classifyFailure(error);
      this.#logProcessFailure(job.id, error, failure);
      job.status = 'failed';
      job.progress = 1;
      job.message = failure.message;
      job.errorCode = failure.code;
      await this.#removeOutputFiles(job.id);
      this.#scheduleCleanup(job);
      throw failure;
    }
  }

  #update(job, status, progress, message) {
    job.status = status;
    job.progress = progress;
    job.message = message;
  }

  #ytDlpArgs(args) {
    const options = [];
    if (this.config.ytDlpJsRuntime) {
      options.push('--js-runtimes', this.config.ytDlpJsRuntime);
    }
    if (this.config.ytDlpExtractorArgs) {
      options.push('--extractor-args', this.config.ytDlpExtractorArgs);
    }
    if (this.config.ytDlpCookiesPath) {
      options.push('--cookies', this.config.ytDlpCookiesPath);
    }
    if (this.config.ytDlpProxy) {
      options.push('--proxy', this.config.ytDlpProxy);
    }
    if (this.config.ytDlpForceIpv4) options.push('--force-ipv4');
    return [...options, ...args];
  }

  #classifyFailure(error) {
    if (error instanceof ImportServiceError) return error;
    const details = `${error.stderr || ''}\n${error.message || ''}`;
    const isYtDlp = error.command === this.config.ytDlpPath;

    if (error.code === 'ENOENT') {
      const dependency = isYtDlp ? 'yt-dlp' : 'ffmpeg';
      return new ImportServiceError(
        'DEPENDENCY_MISSING',
        `${dependency} is not installed or is not available on the server PATH`
      );
    }
    if (error.code === 'PROCESS_TIMEOUT') {
      return new ImportServiceError(
        'PROCESS_TIMEOUT',
        'Audio processing timed out'
      );
    }
    if (
      isYtDlp &&
      /sign in to confirm|not a bot|cookies-from-browser|authentication required/i.test(
        details
      )
    ) {
      return new ImportServiceError(
        'YOUTUBE_NETWORK_BLOCKED',
        'YouTube rejected this server network. Configure a proxy or cookie secret and redeploy.'
      );
    }
    if (
      isYtDlp &&
      /po token|proof of origin|http error 403|forbidden|requested format is not available/i.test(
        details
      )
    ) {
      return new ImportServiceError(
        'YOUTUBE_ACCESS_BLOCKED',
        'YouTube blocked this download. Check the Render logs and PO-token, proxy, or cookie configuration.'
      );
    }
    if (
      isYtDlp &&
      /page needs to be reloaded|signature solving failed|nsig extraction failed/i.test(
        details
      )
    ) {
      return new ImportServiceError(
        'YTDLP_UPDATE_REQUIRED',
        'The installed yt-dlp is too old for YouTube. Update yt-dlp and restart JSampler.'
      );
    }
    if (isYtDlp) {
      return new ImportServiceError(
        'YOUTUBE_IMPORT_FAILED',
        'YouTube import failed. Check the Render logs for yt-dlp details.'
      );
    }
    return new ImportServiceError(
      'TRANSCODE_FAILED',
      'Audio transcoding failed'
    );
  }

  #logProcessFailure(jobId, error, failure) {
    let details = String(error.stderr || error.message || error).trim();
    if (this.config.ytDlpProxy) {
      details = details.replaceAll(this.config.ytDlpProxy, '[redacted proxy]');
    }
    details = details.slice(-8000);
    this.logError(
      `[youtube-import:${jobId}] ${failure.code}: ${details || failure.message}`
    );
  }

  #scheduleCleanup(job) {
    const timer = setTimeout(async () => {
      this.cleanupTimers.delete(timer);
      await this.#removeOutputFiles(job.id);
      this.jobs.delete(job.id);
    }, this.config.fileTtlMs);
    timer.unref?.();
    this.cleanupTimers.add(timer);
  }

  async #removeOutputFiles(id) {
    const files = await this.fs.readdir(this.config.outputDirectory).catch(() => []);
    await Promise.all(
      files
        .filter((file) => file.startsWith(`${id}.`))
        .map((file) =>
          this.fs
            .unlink(path.join(this.config.outputDirectory, file))
            .catch(() => {})
        )
    );
  }
}
