import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApplication, createServerConfig } from '../../server/app.js';
import { SlidingWindowRateLimiter } from '../../server/rate-limiter.js';

function createFixture({ youtubeEnabled = true, trustProxyHops = 0 } = {}) {
  const jobs = new Map();
  const importService = {
    jobs,
    submit(parsed) {
      const job = {
        job_id: 'job-123',
        status: 'queued',
        progress: 0,
        message: 'Waiting to start'
      };
      jobs.set(job.job_id, job);
      return job;
    },
    get(id) {
      return jobs.get(id) ?? null;
    }
  };
  const config = {
    youtubeEnabled,
    maxDurationSec: 900,
    rateLimitPerHour: 1,
    trustProxyHops,
    outputDirectory: path.join(process.cwd(), 'temp_audio-test-does-not-exist'),
    frontendDirectory: null
  };
  return {
    app: createApplication({
      config,
      importService,
      rateLimiter: new SlidingWindowRateLimiter({ limit: 1 })
    }),
    jobs
  };
}

const validPayload = {
  source: 'youtube',
  url: 'https://youtu.be/dQw4w9WgXcQ',
  format: 'mp3',
  start: 0,
  max_duration: 60,
  rights_confirmed: true
};

describe('server application', () => {
  it('keeps proxy trust disabled unless an explicit hop count is configured', () => {
    const defaults = createServerConfig({}, '/tmp');
    expect(defaults.trustProxyHops).toBe(0);
    expect(defaults.ytDlpForceIpv4).toBe(false);
    const render = createServerConfig(
      {
        TRUST_PROXY_HOPS: '1',
        YT_DLP_EXTRACTOR_ARGS: 'youtube:player_client=mweb',
        YT_DLP_COOKIES_PATH: '/etc/secrets/youtube-cookies.txt',
        YT_DLP_PROXY: 'http://proxy.example:8080',
        YT_DLP_FORCE_IPV4: 'true'
      },
      '/tmp'
    );
    expect(render).toMatchObject({
      trustProxyHops: 1,
      ytDlpExtractorArgs: 'youtube:player_client=mweb',
      ytDlpCookiesPath: '/etc/secrets/youtube-cookies.txt',
      ytDlpProxy: 'http://proxy.example:8080',
      ytDlpForceIpv4: true
    });
  });

  it('exposes only safe capability information', async () => {
    const { app } = createFixture();
    const response = await request(app).get('/api/health').expect(200);
    expect(response.body).toEqual({
      status: 'ok',
      youtube_enabled: true,
      max_duration: 900
    });
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('preserves the import and job interfaces', async () => {
    const { app } = createFixture();
    const queued = await request(app)
      .post('/api/audio/import')
      .send(validPayload)
      .expect(202);
    expect(queued.body).toEqual({ status: 'queued', job_id: 'job-123' });

    const job = await request(app).get('/api/audio/jobs/job-123').expect(200);
    expect(job.body.status).toBe('queued');
    await request(app).get('/api/audio/jobs/missing').expect(404);
  });

  it('applies validation, feature flags, and rate limits', async () => {
    const disabled = createFixture({ youtubeEnabled: false }).app;
    const disabledResponse = await request(disabled)
      .post('/api/audio/import')
      .send(validPayload)
      .expect(403);
    expect(disabledResponse.body.error_code).toBe('NOT_ALLOWED');

    const { app } = createFixture();
    await request(app).post('/api/audio/import').send(validPayload).expect(202);
    const limited = await request(app)
      .post('/api/audio/import')
      .send(validPayload)
      .expect(429);
    expect(limited.body.error_code).toBe('RATE_LIMITED');
    expect(limited.headers['retry-after']).toBeDefined();
  });

  it('rate limits forwarded client addresses separately behind one trusted proxy', async () => {
    const { app } = createFixture({ trustProxyHops: 1 });
    await request(app)
      .post('/api/audio/import')
      .set('X-Forwarded-For', '203.0.113.10')
      .send(validPayload)
      .expect(202);
    await request(app)
      .post('/api/audio/import')
      .set('X-Forwarded-For', '203.0.113.11')
      .send(validPayload)
      .expect(202);
    await request(app)
      .post('/api/audio/import')
      .set('X-Forwarded-For', '203.0.113.10')
      .send(validPayload)
      .expect(429);
  });

  it('does not serve repository files', async () => {
    const { app } = createFixture();
    for (const pathname of [
      '/server.js',
      '/package.json',
      '/package-lock.json',
      '/src/main.js',
      '/archive/slice-sampler.html'
    ]) {
      const response = await request(app).get(pathname).expect(404);
      expect(response.body.error_code).toBe('NOT_FOUND');
    }
  });
});
