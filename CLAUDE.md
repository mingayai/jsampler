# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Browser-based audio slice sampler inspired by Ableton Live's Simpler. Users load audio (WAV/MP3), auto-detect slice points via RMS onset detection, and trigger slices with keyboard keys or mouse clicks. Optional Node.js backend enables YouTube audio import.

## Commands

```bash
# Frontend only — just open in browser, no build step
open enhanced-slice-sampler.html

# Backend (for YouTube import features)
npm install
npm start          # Express server on port 3001
npm run dev        # Development mode with nodemon

# Python utilities (require yt-dlp, ffmpeg, demucs installed)
python python/yt_audio.py <youtube-url>
python python/separate_stems.py <audio-file>
```

## Architecture

**Frontend** (`enhanced-slice-sampler.html` — single self-contained file, ~1900 lines):
- All HTML, CSS, and JS in one file. No framework, no build process.
- Uses Web Audio API: AudioContext → AudioBufferSourceNode → GainNode for low-latency playback (~15ms).
- RMS-based onset detection: mono conversion → sliding window RMS → high-pass filter → adaptive threshold (mean + k*std) → peak finding with debounce.
- Playback modes: Gate (hold to play) / Trigger (fire-and-forget), Mono (one voice) / Poly, Slice (stop at next marker) / Through (play to end).
- Keyboard mapping: A-K keys trigger consecutive slices.
- Interactive waveform with clickable slice markers.

**Backend** (`server.js` — optional, 380 lines):
- Express REST API with in-memory job queue.
- `POST /api/audio/import` — queues YouTube extraction via yt-dlp + FFmpeg transcoding.
- `GET /api/jobs/:id` — poll job status.
- `GET /static/:filename` — serve processed audio files.
- Auto-cleanup of processed files after 15 minutes.

**Python utilities** (`python/`):
- `yt_audio.py` — thin CLI wrapper around yt-dlp for YouTube audio extraction.
- `separate_stems.py` — CLI wrapper around Demucs for stem separation.

## System Dependencies

Backend and Python utilities require: `ffmpeg`, `yt-dlp`, `demucs` (Python package).
