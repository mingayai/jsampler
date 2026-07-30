import { describe, expect, it } from 'vitest';
import {
  RequestValidationError,
  normalizeYouTubeUrl,
  parseImportRequest
} from '../../server/validation.js';

const config = {
  youtubeEnabled: true,
  maxDurationSec: 900
};

describe('YouTube request validation', () => {
  it.each([
    ['https://youtu.be/dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
    ['https://youtu.be/h8NWqO85P6Y', 'https://www.youtube.com/watch?v=h8NWqO85P6Y'],
    [
      'https://www.youtube.com/shorts/dQw4w9WgXcQ?feature=share',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
    ],
    [
      'https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=ignored',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
    ]
  ])('normalizes a single-video URL', (input, expected) => {
    expect(normalizeYouTubeUrl(input)).toBe(expected);
  });

  it.each([
    'http://youtube.com/watch?v=dQw4w9WgXcQ',
    'https://example.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com/playlist?list=abc',
    'not a url'
  ])('rejects invalid sources', (url) => {
    expect(() => normalizeYouTubeUrl(url)).toThrow(RequestValidationError);
  });

  it('returns a strictly typed request', () => {
    expect(
      parseImportRequest(
        {
          source: 'youtube',
          url: 'https://youtu.be/dQw4w9WgXcQ',
          format: 'wav',
          start: 5,
          max_duration: 60,
          rights_confirmed: true
        },
        config
      )
    ).toEqual({
      source: 'youtube',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      format: 'wav',
      start: 5,
      maxDuration: 60,
      rightsConfirmed: true
    });
  });

  it.each([
    [{}, 'INVALID_SOURCE'],
    [
      {
        source: 'youtube',
        url: 'https://youtu.be/dQw4w9WgXcQ',
        rights_confirmed: false
      },
      'NO_RIGHTS'
    ],
    [
      {
        source: 'youtube',
        url: 'https://youtu.be/dQw4w9WgXcQ',
        rights_confirmed: true,
        format: 'aac'
      },
      'INVALID_FORMAT'
    ],
    [
      {
        source: 'youtube',
        url: 'https://youtu.be/dQw4w9WgXcQ',
        rights_confirmed: true,
        start: '5'
      },
      'INVALID_START'
    ],
    [
      {
        source: 'youtube',
        url: 'https://youtu.be/dQw4w9WgXcQ',
        rights_confirmed: true,
        max_duration: Number.NaN
      },
      'INVALID_DURATION'
    ]
  ])('rejects invalid payloads with stable codes', (body, code) => {
    expect(() => parseImportRequest(body, config)).toThrow(
      expect.objectContaining({ code })
    );
  });
});
