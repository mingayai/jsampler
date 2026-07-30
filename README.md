# JSampler

JSampler is a responsive browser instrument for slicing audio into playable hits. It decodes audio locally with the Web Audio API, detects transients, maps slices to keyboard and touch pads, and records short performances onto a quantized timeline.

![JSampler desktop interface](docs/jsampler-desktop.png)

## What it does

- Opens with an included, ready-to-sample default track.
- Loads WAV, MP3, M4A, and FLAC files in the browser.
- Caches an RMS onset analysis so sensitivity and start-position adjustments are fast.
- Plays slices in Gate or Trigger, Mono or Poly, and Slice or Through modes.
- Maps 23 slices per bank to `Q`–`]` and `A`–`'`; `Z` and `X` change banks.
- Provides equivalent touch-friendly pads and visible bank controls.
- Records up to 30 seconds with configurable tempo, count-in, metronome, and timeline grid.
- Optionally imports a single YouTube video through a rate-limited Node service.

Local files remain in the active browser tab. They are not uploaded.

## Requirements

- Node.js 20.12 or newer
- pnpm 11 (install it separately using one of the options below)
- A current Chromium, Firefox, or Safari browser
- Optional YouTube importing: `yt-dlp` and `ffmpeg` available on the server `PATH`

## Development

First check that Node.js 20.12 or newer is available:

```bash
node --version
```

pnpm is not bundled with the repository. The recommended setup uses Corepack:

```bash
corepack enable
corepack prepare pnpm@11.9.0 --activate
```

If `corepack` is unavailable, install pnpm through npm:

```bash
npm install --global pnpm@11.9.0
```

Then install the project and start both development servers:

```bash
pnpm install
pnpm dev
```

The Vite frontend runs at `http://127.0.0.1:5173` and proxies API/media requests to the Express service at `http://127.0.0.1:3001`.

To avoid installing pnpm globally, prefix commands with `npx pnpm@11.9.0` instead:

```bash
npx pnpm@11.9.0 install
npx pnpm@11.9.0 dev
```

Other commands:

```bash
pnpm build       # production frontend in dist/
pnpm test        # unit and server integration tests
pnpm test:e2e    # desktop and mobile browser tests
pnpm test:all    # all automated tests
pnpm start       # serve the production build and API
```

## Playing the sampler

1. Start with the included default track, or drop another audio file onto the source panel.
2. Adjust **Detection start** and **Sensitivity** until the markers suit the material.
3. Trigger the current bank from the on-screen pads or keyboard.
4. **Gate** starts enabled and stops a slice on release. Disable **Mono** for overlapping voices, or enable **Through** to play past the next marker.
5. Choose tempo and count-in, press **Record**, perform a pattern, and drag timeline events to the active grid.

Keyboard controls:

| Keys | Action |
| --- | --- |
| `Q W E R T Y U I O P [ ]` | First pad row |
| `A S D F G H J K L ; '` | Second pad row |
| `Z` / `X` | Previous / next bank |
| `Escape` | Stop all audio and transport |

Sampler shortcuts are ignored while typing in form controls.

## Architecture

The frontend uses vanilla ES modules:

- `src/audio/` — Web Audio voice management and cached slice analysis
- `src/core/` — keyboard banking and cancellable sequencer state
- `src/ui/` — high-DPI waveform and timeline rendering
- `src/api/` — optional import API client

The server is intentionally narrow:

- `POST /api/audio/import`
- `GET /api/audio/jobs/:jobId`
- `GET /api/health`
- `/media/:filename` for temporary processed audio

It never serves the repository root. Production serves only `dist/` and the temporary media directory.

## Deploy to Render

The repository includes a production `Dockerfile` and a `render.yaml` Blueprint. Push the repository to GitHub, GitLab, or Bitbucket, choose **New → Blueprint** in Render, connect the repository, and apply the detected Blueprint.

The Blueprint builds the frontend and Express service in one image, enables the rights-confirmed YouTube import interface, binds to Render's assigned port, and checks `/api/health`. The image includes a pinned yt-dlp release, Node signature solving, and a BgUtils proof-of-origin token provider configured for YouTube's `mweb` client. Imported files are temporary and the service is intentionally configured as one instance.

For local Docker verification:

```bash
docker build -t jsampler .
docker run --rm -p 3001:3001 \
  -e PORT=3001 \
  -e ENABLE_YT_IMPORT=true \
  jsampler
curl http://127.0.0.1:3001/api/health
```

See [README_deployment.md](README_deployment.md) for environment settings, yt-dlp maintenance, health checks, and deployment limitations.

## Optional YouTube import

Importing is disabled by default, including production. Copy `.env.example` to `.env` and opt in:

```bash
cp .env.example .env
# Edit .env and set ENABLE_YT_IMPORT=true
pnpm dev
```

The server loads `.env` automatically. You can also export variables through your shell or process manager; exported values take precedence.

YouTube changes frequently, so keep `yt-dlp` current. If an import reports `YTDLP_UPDATE_REQUIRED`, update it using the method you originally installed it with, then restart JSampler:

```bash
brew upgrade yt-dlp              # Homebrew
python -m pip install -U yt-dlp  # pip
yt-dlp --version
```

Requests are restricted to one HTTPS YouTube video, a 15-minute source/segment maximum, one concurrent job by default, five accepted imports per IP per hour, and a 15-minute media/job lifetime. The browser and server both require the user to confirm content rights.

Environment options:

| Variable | Default | Purpose |
| --- | ---: | --- |
| `ENABLE_YT_IMPORT` | `false` | Enables the import API and UI |
| `PORT` | `3001` | Express port |
| `MAX_DURATION_SEC` | `900` | Source and segment limit |
| `IMPORT_FILE_TTL_SEC` | `900` | Job and media lifetime |
| `IMPORT_PROCESS_TIMEOUT_SEC` | `300` | Child-process timeout |
| `IMPORT_RATE_LIMIT_PER_HOUR` | `5` | Accepted imports per IP |
| `IMPORT_MAX_CONCURRENT` | `1` | Simultaneous processors |
| `IMPORT_MAX_QUEUED` | `4` | Waiting import jobs |
| `TRUST_PROXY_HOPS` | `0` | Trusted reverse-proxy hops; Render uses `1` |
| `YT_DLP_PATH` | `yt-dlp` | Downloader executable name or absolute path |
| `YT_DLP_JS_RUNTIME` | unset | JavaScript runtime passed to yt-dlp, such as `node` |
| `YT_DLP_EXTRACTOR_ARGS` | unset | yt-dlp extractor options; Docker uses `youtube:player_client=mweb` |
| `YT_DLP_FORCE_IPV4` | `false` | Passes `--force-ipv4` to yt-dlp |
| `YT_DLP_COOKIES_PATH` | unset | Optional Netscape-format YouTube cookie file |
| `YT_DLP_PROXY` | unset | Optional HTTP, HTTPS, or SOCKS proxy URL |
| `FFMPEG_PATH` | `ffmpeg` | Transcoder executable name or absolute path |

This service is intended for a small trusted deployment. It is not a multi-tenant media-downloading platform.

If Render reports `YOUTUBE_NETWORK_BLOCKED`, YouTube is rejecting the service's cloud IP rather than the import API being disabled. See [README_deployment.md](README_deployment.md#youtube-import-troubleshooting) for the exact Render proxy/cookie setup and log checks.

## Included default track

The startup sample is “Al Green singing People Get Ready,” sourced from [the authorized YouTube video](https://www.youtube.com/watch?v=h8NWqO85P6Y). It is stored at `public/audio/default-track.mp3` as stereo, 44.1 kHz, 192 kbps MP3 audio. Redistribute it only while you retain permission to do so.

## Testing

The unit suite covers transient detection, silence and offsets, banking, editable-field suppression, count-in cancellation, recording limits, timeline edits, playback cancellation, request validation, rate limiting, queueing, cleanup behavior, and static-file isolation.

The Playwright suite uploads a generated WAV fixture, exercises keyboard and transport behavior, checks console errors, and verifies both 1440px desktop and 390px mobile layouts have no document overflow.

## Repository hygiene

`node_modules/`, production builds, test artifacts, temporary imports, and generated audio are ignored. Historical experiments remain under `archive/` but are not served by the application.
