const VIDEO_ID_PATTERN = /^[a-zA-Z0-9_-]{6,20}$/;
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be'
]);

export class RequestValidationError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'RequestValidationError';
    this.code = code;
    this.status = status;
  }
}

export function normalizeYouTubeUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new RequestValidationError('INVALID_URL', 'Enter a valid YouTube URL');
  }

  const hostname = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || !YOUTUBE_HOSTS.has(hostname)) {
    throw new RequestValidationError('INVALID_URL', 'Enter a valid HTTPS YouTube URL');
  }

  let videoId;
  if (hostname === 'youtu.be') {
    videoId = url.pathname.split('/').filter(Boolean)[0];
  } else if (url.pathname === '/watch') {
    videoId = url.searchParams.get('v');
  } else {
    const [kind, candidate] = url.pathname.split('/').filter(Boolean);
    if (kind === 'shorts' || kind === 'embed') videoId = candidate;
  }

  if (!videoId || !VIDEO_ID_PATTERN.test(videoId)) {
    throw new RequestValidationError(
      'INVALID_URL',
      'The URL must identify one YouTube video'
    );
  }

  return `https://www.youtube.com/watch?v=${videoId}`;
}

export function parseImportRequest(body, config) {
  if (!config.youtubeEnabled) {
    throw new RequestValidationError(
      'NOT_ALLOWED',
      'YouTube import is disabled',
      403
    );
  }
  if (!body || body.source !== 'youtube') {
    throw new RequestValidationError(
      'INVALID_SOURCE',
      'Only the youtube source is supported'
    );
  }
  if (body.rights_confirmed !== true) {
    throw new RequestValidationError(
      'NO_RIGHTS',
      'Confirm that you have permission to process this media'
    );
  }

  const format = body.format ?? 'mp3';
  if (format !== 'mp3' && format !== 'wav') {
    throw new RequestValidationError('INVALID_FORMAT', 'Format must be mp3 or wav');
  }

  const start = body.start ?? 0;
  const maxDuration = body.max_duration ?? config.maxDurationSec;
  if (!Number.isFinite(start) || start < 0 || start >= config.maxDurationSec) {
    throw new RequestValidationError(
      'INVALID_START',
      `Start must be between 0 and ${config.maxDurationSec - 1} seconds`
    );
  }
  if (
    !Number.isFinite(maxDuration) ||
    maxDuration < 10 ||
    maxDuration > config.maxDurationSec
  ) {
    throw new RequestValidationError(
      'INVALID_DURATION',
      `Max duration must be between 10 and ${config.maxDurationSec} seconds`
    );
  }

  return {
    source: 'youtube',
    url: normalizeYouTubeUrl(body.url),
    format,
    start,
    maxDuration,
    rightsConfirmed: true
  };
}
