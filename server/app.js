import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { RequestValidationError, parseImportRequest } from './validation.js';
import { ImportServiceError } from './import-service.js';
import { SlidingWindowRateLimiter } from './rate-limiter.js';

function envNumber(environment, name, fallback) {
  const value = Number(environment[name]);
  return Number.isFinite(value) ? value : fallback;
}

function envBoolean(environment, name, fallback = false) {
  if (!(name in environment)) return fallback;
  return String(environment[name]).toLowerCase() === 'true';
}

export function createServerConfig(environment = process.env, rootDirectory = process.cwd()) {
  const production = environment.NODE_ENV === 'production';
  return {
    host: environment.HOST || '127.0.0.1',
    port: envNumber(environment, 'PORT', 3001),
    youtubeEnabled: envBoolean(environment, 'ENABLE_YT_IMPORT', false),
    maxDurationSec: envNumber(environment, 'MAX_DURATION_SEC', 900),
    fileTtlMs: envNumber(environment, 'IMPORT_FILE_TTL_SEC', 900) * 1000,
    processTimeoutMs:
      envNumber(environment, 'IMPORT_PROCESS_TIMEOUT_SEC', 300) * 1000,
    rateLimitPerHour: envNumber(environment, 'IMPORT_RATE_LIMIT_PER_HOUR', 5),
    maxConcurrentImports: envNumber(environment, 'IMPORT_MAX_CONCURRENT', 1),
    maxQueuedImports: envNumber(environment, 'IMPORT_MAX_QUEUED', 4),
    ytDlpPath: environment.YT_DLP_PATH || 'yt-dlp',
    ytDlpJsRuntime: environment.YT_DLP_JS_RUNTIME || null,
    ytDlpExtractorArgs: environment.YT_DLP_EXTRACTOR_ARGS || null,
    ytDlpCookiesPath: environment.YT_DLP_COOKIES_PATH || null,
    ytDlpProxy: environment.YT_DLP_PROXY || null,
    ytDlpForceIpv4: envBoolean(environment, 'YT_DLP_FORCE_IPV4', false),
    ffmpegPath: environment.FFMPEG_PATH || 'ffmpeg',
    trustProxyHops: Math.max(
      0,
      Math.floor(envNumber(environment, 'TRUST_PROXY_HOPS', 0))
    ),
    outputDirectory: path.join(rootDirectory, 'temp_audio'),
    frontendDirectory: production ? path.join(rootDirectory, 'dist') : null
  };
}

export function createApplication({
  config,
  importService,
  rateLimiter = new SlidingWindowRateLimiter({
    limit: config.rateLimitPerHour
  })
}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxyHops || false);
  app.use(express.json({ limit: '32kb', strict: true }));

  app.get('/api/health', (_request, response) => {
    response.json({
      status: 'ok',
      youtube_enabled: config.youtubeEnabled,
      max_duration: config.maxDurationSec
    });
  });

  app.post('/api/audio/import', (request, response, next) => {
    try {
      const parsed = parseImportRequest(request.body, config);
      const rate = rateLimiter.consume(request.ip || 'unknown');
      if (!rate.allowed) {
        response.set('Retry-After', String(rate.retryAfterSec));
        return response.status(429).json({
          error_code: 'RATE_LIMITED',
          message: 'Import limit reached; try again later'
        });
      }
      const job = importService.submit(parsed);
      return response.status(202).json({
        status: job.status,
        job_id: job.job_id
      });
    } catch (error) {
      return next(error);
    }
  });

  app.get('/api/audio/jobs/:jobId', (request, response) => {
    const job = importService.get(request.params.jobId);
    if (!job) {
      return response.status(404).json({
        error_code: 'JOB_NOT_FOUND',
        message: 'Job not found'
      });
    }
    return response.json(job);
  });

  app.use(
    '/media',
    express.static(config.outputDirectory, {
      dotfiles: 'deny',
      fallthrough: false,
      index: false,
      maxAge: 0,
      setHeaders(response) {
        response.setHeader('Cache-Control', 'private, no-store');
        response.setHeader('X-Content-Type-Options', 'nosniff');
      }
    })
  );

  if (config.frontendDirectory && fs.existsSync(config.frontendDirectory)) {
    app.use(
      express.static(config.frontendDirectory, {
        dotfiles: 'deny',
        index: 'index.html',
        maxAge: '1h'
      })
    );
  }

  app.use((request, response) => {
    response.status(404).json({
      error_code: 'NOT_FOUND',
      message: 'Not found'
    });
  });

  app.use((error, _request, response, _next) => {
    if (
      error instanceof RequestValidationError ||
      error instanceof ImportServiceError
    ) {
      return response.status(error.status).json({
        error_code: error.code,
        message: error.message
      });
    }
    if (error instanceof SyntaxError && error.status === 400) {
      return response.status(400).json({
        error_code: 'INVALID_JSON',
        message: 'Request body must be valid JSON'
      });
    }
    console.error(error);
    return response.status(500).json({
      error_code: 'INTERNAL_ERROR',
      message: 'Internal server error'
    });
  });

  return app;
}
