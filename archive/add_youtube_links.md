Got it—here’s a clean, engineer-ready spec to add “Use YouTube Link” to the minimal slice sampler. It keeps the front end simple and pushes heavy lifting (fetch, decode, transcode) to a small backend. It also includes a compliance switch so you can ship safely.

1) Feature overview

Add an input where a user can paste a YouTube URL. On submit, we:
	1.	Validate the URL.
	2.	Hit a backend endpoint that turns the YouTube video’s audio into an MP3 (or straight PCM/WAV) and returns a browser-decodable audio file (or a signed URL).
	3.	Feed that audio into the existing Web Audio decode flow and auto-slice as usual.

2) Compliance / product guardrails
	•	Rights gate: Before processing, show a one-click confirmation: “I own this content or have permission to download/process the audio.” Store a boolean flag in the request.
	•	License checks (optional): Backend can detect Creative Commons (“CC BY”) via YouTube Data API and only proceed if CC or if the user authenticated and the video belongs to them.
	•	Feature flag: ENABLE_YT_IMPORT (off by default). Also REQUIRE_OAUTH_FOR_YT=true|false to enforce “only your own uploads.”
	•	Retention: Default: no persistent storage (stream-through or short-lived object, TTL ≤ 15 min).

3) UX / UI changes (front end)

New controls
	•	YouTube URL input: single line text + “Import” button.
	•	Status region: inline progress (“validating… downloading… transcoding… ready”), error messages.
	•	Checkbox: “I have rights to use this audio.” Must be checked to enable Import.
	•	Advanced (collapsed):
	•	Output format: mp3 (default) or wav (for fastest decode).
	•	Start offset (sec) + Max duration (sec) to limit server work (e.g., “import only first 5 minutes”).

States
	•	Idle → Validating → Downloading → Transcoding → Ready | Error
	•	While importing, disable Sensitivity/Knobs (optional), keep file loader usable.

4) High-level architecture

Front end (browser):
	•	Validates URL format.
	•	POSTs to backend POST /api/audio/import with JSON body:

{
  "source":"youtube",
  "url":"https://www.youtube.com/watch?v=...",
  "format":"mp3",
  "rights_confirmed":true,
  "start":0,
  "max_duration":600
}


	•	Receives either:
	•	200 + application/json with a signed URL to the audio (audio_url), or
	•	202 + job_id then polls GET /api/audio/jobs/{id} until ready with audio_url.
	•	Fetches audio_url (CORS enabled), turns into ArrayBuffer, calls existing decodeAudioData, then runs slice detection.

Backend (minimal service or serverless):
	•	Controller: validates input, optional license check.
	•	Worker: resolves the stream, extracts audio, normalizes, transcodes to target (mp3/wav), uploads to object storage (or returns in-memory stream), returns audio_url (signed, TTL).
	•	Store (optional): Redis/job table for async job status.

5) Backend API (precise)

POST /api/audio/import

Request JSON

{
  "source":"youtube",
  "url":"https://www.youtube.com/watch?v=VIDEO_ID",
  "format":"mp3",          // "mp3" | "wav"
  "start":0,               // seconds, optional
  "max_duration":900,      // seconds cap server work, optional
  "rights_confirmed":true  // must be true to proceed
}

Sync success (small files / warm path)

{
  "status":"ready",
  "audio_url":"https://signed.cdn.local/objects/abc123.mp3",
  "mime":"audio/mpeg",
  "duration_sec": 247.3,
  "sample_rate": 44100,
  "channels": 2
}

Async (default for > ~60s videos)

{
  "status":"queued",
  "job_id":"job_7QkY8..."
}

Errors

{"error_code":"INVALID_URL"|"NO_RIGHTS"|"NOT_ALLOWED"|"FETCH_FAILED"|"TRANSCODE_FAILED"|"TOO_LONG","message":"..."}

GET /api/audio/jobs/{job_id}

Success

{
  "status":"ready",
  "audio_url":"https://signed.cdn.local/objects/abc123.mp3",
  "mime":"audio/mpeg",
  "duration_sec": 247.3,
  "sample_rate": 44100,
  "channels": 2
}

Other statuses

{"status":"queued"|"running"|"failed","message":"...","progress":0.0}

CORS
	•	Allow GET from the app origin to audio_url.
	•	Signed URLs expire ≤ 15 minutes.

6) Audio pipeline (backend)
	1.	URL validation: hostname is youtube.com or youtu.be, extract VIDEO_ID.
	2.	(Optional) OAuth + ownership check: If REQUIRE_OAUTH_FOR_YT, confirm the video belongs to the authenticated user via YouTube Data API v3.
	3.	(Optional) License check: Accept only license=creativeCommon or skip if ownership established.
	4.	Fetch: resolve best audio-only stream.
	•	Implementation note: Pluggable extractor interface (IExtractor.resolve(url)->ReadableStream). An internal adapter could use a system tool (e.g., yt-dlp) if permitted by your legal review, or a first-party/partner API that returns a transcoding-permitted audio stream. If no allowed extractor available, return NOT_ALLOWED.
	5.	Trim (optional): -ss {start} -t {max_duration}.
	6.	Transcode:
	•	If format=mp3: ffmpeg -i input -vn -ac 2 -ar 44100 -codec:a libmp3lame -q:a 2 (or CBR 192k).
	•	If format=wav: -ac 2 -ar 44100 -f wav (faster decode client-side).
	•	Loudness (optional): loudnorm or simple peak normalization (-af dynaudnorm) for consistent slicing.
	7.	Output: upload to object storage (S3/GCS/etc.). Return a time-limited signed URL.
	8.	Cleanup: delete temp files; object lifecycle auto-deletes after TTL if desired.

7) Front-end integration (concrete)

New module shape

type ImportJob = {status:"queued"|"running"|"ready"|"failed", job_id?:string, audio_url?:string, message?:string}
async function importYouTube(url:string,format:"mp3"|"wav"="mp3",start=0,max=900):Promise<string>{
  const r=await fetch("/api/audio/import",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({source:"youtube",url,format,start,max_duration:max,rights_confirmed:true})});
  if(!r.ok) throw new Error((await r.json()).message||"Import failed");
  const j:ImportJob=await r.json();
  if(j.status==="ready"&&j.audio_url) return j.audio_url;
  if(!j.job_id) throw new Error("No job id");
  // poll
  for(let i=0;i<120;i++){ // up to ~120s
    await new Promise(r=>setTimeout(r,1000));
    const s=await fetch(`/api/audio/jobs/${j.job_id}`).then(r=>r.json());
    if(s.status==="ready"&&s.audio_url) return s.audio_url;
    if(s.status==="failed") throw new Error(s.message||"Transcode failed");
  }
  throw new Error("Timed out");
}

Flow in UI
	•	On “Import,” call importYouTube(), update status text per poll response.
	•	When audio_url is returned:

const buf = await (await fetch(audioUrl)).arrayBuffer();
const audioBuffer = await audioCtx.decodeAudioData(buf);
state.buf = audioBuffer;
computeSlices(); drawWave();


	•	Preserve existing file-loader behavior; you now have two sources: Local File or YouTube.

8) Limits / performance
	•	Video length cap: default 15 minutes (configurable).
	•	Server CPU: 1 vCPU per transcode is fine; MP3 should finish in near real-time or faster.
	•	Concurrency: queue length capped (e.g., 5 active jobs per IP).
	•	Result size: MP3 @192k ≈ 1.4 MB/min; WAV ≈ 10 MB/min. Consider MP3 unless super-fast decode is required.

9) Security & ops
	•	Input sanitation: strict URL parse + allowlist hostnames.
	•	Rate limit: e.g., 30 import attempts / hour / IP.
	•	Abuse prevention: require rights checkbox; optional hCaptcha on public deployments.
	•	Observability: log job lifecycle (queued → running → ready/failed), duration, exit codes.
	•	Error classes: INVALID_URL, NOT_ALLOWED, FETCH_FAILED, TRANSCODE_FAILED, TOO_LONG, RATE_LIMITED.

10) Testing checklist
	•	Valid CC video → success (mp3/wav).
	•	Invalid URL → INVALID_URL.
	•	Long video (> cap) → TOO_LONG.
	•	Network drop mid-download → FETCH_FAILED.
	•	FFmpeg error → TRANSCODE_FAILED.
	•	CORS misconfig on audio_url → browser decode fails → front end shows actionable error.
	•	Rights checkbox unchecked → NO_RIGHTS.

11) Deployment notes
	•	Backend runtime: Node.js or Python serverless works well.
	•	Dependencies (example, if permitted by legal):
	•	ffmpeg binary available in runtime.
	•	Optional extractor: pluggable. If using yt-dlp, lock to a vetted version and sandbox the process.
	•	Storage: S3/GCS with signed URLs; bucket CORS allows GET from your app origin.
	•	Config
	•	ENABLE_YT_IMPORT=true|false
	•	REQUIRE_OAUTH_FOR_YT=true|false
	•	MAX_DURATION_SEC=900
	•	SIGNED_URL_TTL_SEC=900

⸻

TL;DR for engineers
	•	Add a YouTube URL input + rights checkbox.
	•	POST to /api/audio/import; poll /api/audio/jobs/{id} if needed.
	•	Backend resolves audio, trims, transcodes (mp3 or wav), returns a signed URL.
	•	Front end fetches the file and feeds existing decode/slice pipeline.
	•	Ship with feature flag + compliance gates; no persistent storage by default.

If you want, I can also provide a reference Node/Express endpoint with FFmpeg wiring and the front-end diff against your current single-file HTML.
