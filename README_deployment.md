# Deploying JSampler

JSampler can be deployed as a frontend-only static site or as a Docker web service with the YouTube import backend. The included default track works in both modes.

## Render Blueprint deployment

The root `render.yaml` defines one Docker web service. Render builds the root `Dockerfile`, runs the frontend and API together, and checks `/api/health`.

1. Push this repository to GitHub, GitLab, or Bitbucket.
2. In Render, choose **New → Blueprint**.
3. Connect the repository and select the branch to deploy.
4. Review the detected `jsampler` web service and apply the Blueprint.
5. Wait for `/api/health` to pass, then open the assigned `onrender.com` URL.

The service binds to `0.0.0.0` and the `PORT` injected by Render. `TRUST_PROXY_HOPS=1` trusts only Render's immediate load-balancer hop so per-IP import limits use the originating client address.

The Blueprint enables YouTube imports. Each user must still confirm that they own or have permission to process a video before the API accepts the request.

## Local Docker verification

Build the same image Render uses:

```bash
docker build -t jsampler .
```

Run it with the import service enabled:

```bash
docker run --rm \
  --name jsampler \
  -p 3001:3001 \
  -e PORT=3001 \
  -e ENABLE_YT_IMPORT=true \
  jsampler
```

In another terminal, verify the application and health endpoint:

```bash
curl -I http://127.0.0.1:3001/
curl http://127.0.0.1:3001/api/health
curl -I http://127.0.0.1:3001/audio/default-track.mp3
```

The container runs as a non-root user. Its `/app/temp_audio` directory is writable but ephemeral.

## Docker contents

The multi-stage image:

- builds the Vite frontend with Node.js 22 and pnpm 11.9.0;
- prunes development Node dependencies;
- installs FFmpeg and a pinned yt-dlp release;
- installs yt-dlp's recommended dependencies and uses Node for JavaScript signature solving;
- builds a pinned BgUtils proof-of-origin token provider and runs it beside JSampler;
- configures yt-dlp's YouTube `mweb` client to request tokens from that local provider;
- copies only the production server, frontend build, and runtime dependencies;
- runs both processes as the unprivileged `node` user.

The yt-dlp and provider versions are controlled by the `YT_DLP_VERSION` and `BGUTIL_PROVIDER_VERSION` Docker build arguments. To test newer releases before changing the pinned defaults:

```bash
docker build \
  --build-arg YT_DLP_VERSION=2026.7.4 \
  --build-arg BGUTIL_PROVIDER_VERSION=1.3.1 \
  -t jsampler .
```

YouTube changes independently of JSampler. Periodically check the [yt-dlp release history](https://pypi.org/project/yt-dlp/) and [BgUtils provider releases](https://pypi.org/project/bgutil-ytdlp-pot-provider/), update the pinned versions in `Dockerfile`, rebuild, test an authorized import, and redeploy.

## Production environment

| Variable | Render value | Purpose |
| --- | ---: | --- |
| `NODE_ENV` | `production` | Serves the built frontend from Express |
| `HOST` | `0.0.0.0` | Accepts Render load-balancer traffic |
| `PORT` | Render-provided | Public HTTP listener |
| `ENABLE_YT_IMPORT` | `true` | Enables the import API and interface |
| `TRUST_PROXY_HOPS` | `1` | Trusts Render's immediate proxy |
| `MAX_DURATION_SEC` | `900` | Maximum source and segment duration |
| `IMPORT_FILE_TTL_SEC` | `900` | Job and generated-media lifetime |
| `IMPORT_PROCESS_TIMEOUT_SEC` | `300` | yt-dlp and FFmpeg timeout |
| `IMPORT_RATE_LIMIT_PER_HOUR` | `5` | Accepted imports per client IP |
| `IMPORT_MAX_CONCURRENT` | `1` | Simultaneous processors |
| `IMPORT_MAX_QUEUED` | `4` | Waiting jobs |
| `YT_DLP_PATH` | image default | yt-dlp executable |
| `YT_DLP_JS_RUNTIME` | `node` | Signature-solving runtime |
| `YT_DLP_EXTRACTOR_ARGS` | `youtube:player_client=mweb` | Uses the client supported by the token provider |
| `YT_DLP_FORCE_IPV4` | `true` | Avoids cloud IPv6 routing inconsistencies |
| `YT_DLP_COOKIES_PATH` | unset | Optional path to a Netscape-format cookie secret |
| `YT_DLP_PROXY` | unset | Optional HTTP, HTTPS, or SOCKS proxy URL |
| `FFMPEG_PATH` | image default | FFmpeg executable |

Do not set `TRUST_PROXY_HOPS` for a directly exposed local server. Only enable it when the number of trusted reverse-proxy hops is known.

## YouTube import troubleshooting

After deploying the current image, Render's logs should contain both lines:

```text
Started POT server (v1.3.1) on address [::]:4416
YouTube import: enabled
```

Also open `https://YOUR-SERVICE.onrender.com/api/health` and confirm `youtube_enabled` is `true`. Each failed job now writes its yt-dlp diagnostic to the Render log with a `[youtube-import:...]` prefix and returns a specific error code to the browser.

`YOUTUBE_NETWORK_BLOCKED` means YouTube rejected Render's datacenter IP with a bot or sign-in challenge. The token provider cannot repair an IP-level block. The more durable workaround is to add a stable proxy:

1. In the Render Dashboard, open the web service and choose **Environment**.
2. Add a secret variable named `YT_DLP_PROXY`.
3. Set it to the provider URL, for example `http://username:password@proxy.example:8080` or `socks5://username:password@proxy.example:1080`.
4. Save and redeploy.

Treat the proxy URL as a credential. Prefer a provider whose terms allow this use, and keep its exit location stable.

Cookies are an optional, more brittle fallback:

1. Export cookies only from an account and media you are authorized to use, in Netscape cookie-file format.
2. In the Render service's **Environment** page, add a secret file named `youtube-cookies.txt` containing that file.
3. Add `YT_DLP_COOKIES_PATH=/etc/secrets/youtube-cookies.txt`.
4. Redeploy.

Never commit cookies to Git. YouTube may rotate them, invalidate the session, or require cookies and requests to originate from the same IP, so cookies alone may not solve a Render IP block.

`YOUTUBE_ACCESS_BLOCKED` means YouTube rejected the media request or proof-of-origin token. Confirm the POT server startup line is present, then rebuild with current pinned yt-dlp/provider releases. `YTDLP_UPDATE_REQUIRED` indicates signature behavior changed and yt-dlp should be bumped. For any other `YOUTUBE_IMPORT_FAILED`, inspect the matching `[youtube-import:...]` line rather than adding credentials speculatively.

The current setup follows yt-dlp's [PO Token Guide](https://github.com/yt-dlp/yt-dlp/wiki/PO-Token-Guide). Its [FAQ](https://github.com/yt-dlp/yt-dlp/wiki/FAQ) documents cookie and proxy behavior.

## Storage and scaling

Jobs, rate-limit counters, and generated audio are stored in memory or on the container's ephemeral filesystem. Generated files are removed after 15 minutes by default and also disappear whenever Render replaces or restarts the instance.

Keep the service at one instance. Scaling to multiple instances requires a shared queue, shared rate-limit store, and shared media storage so job polling and generated URLs reach the same state.

No persistent disk is required for the current temporary import model.

## Frontend-only deployment

Use this mode when the default track and local file loading are sufficient:

```bash
pnpm install --frozen-lockfile
pnpm build
```

Deploy `dist/` to a static host. The YouTube panel stays hidden when `/api/health` is unavailable, while sampling, keyboard and touch pads, the sequencer, and the included track continue to work.

## Non-Docker full deployment

A Node-capable host needs Node.js 20.12 or newer, pnpm 11, FFmpeg, and a current yt-dlp:

```bash
pnpm install --frozen-lockfile
pnpm build
NODE_ENV=production \
HOST=127.0.0.1 \
ENABLE_YT_IMPORT=true \
pnpm start
```

If the executables are not on `PATH`, set `YT_DLP_PATH` and `FFMPEG_PATH` to absolute paths. Set `YT_DLP_JS_RUNTIME=node` when Node is available on `PATH`, or include its absolute path in the yt-dlp runtime value.

## Pre-deployment checks

```bash
pnpm test
pnpm test:e2e
pnpm build
docker build -t jsampler .
```

Confirm:

- `/api/health` reports `youtube_enabled: true` on Render.
- `/audio/default-track.mp3` is reachable and the pads become usable without an upload.
- `/server.js`, `/package.json`, `/src/`, and `/archive/` return 404.
- temporary imports disappear after the configured TTL;
- desktop and mobile pages have no horizontal document overflow.

## Default-track rights

The included sample is “Al Green singing People Get Ready,” downloaded from [the authorized source video](https://www.youtube.com/watch?v=h8NWqO85P6Y) and normalized to stereo 44.1 kHz, 192 kbps MP3 audio. The repository and deployment may distribute this file only while the operator retains the necessary permission.

Render deployment requirements are documented in [Render web services](https://render.com/docs/web-services), the [Blueprint specification](https://render.com/docs/blueprint-spec), and [health checks](https://render.com/docs/health-checks).
