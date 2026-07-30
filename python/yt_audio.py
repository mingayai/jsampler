#!/usr/bin/env python3
import sys, subprocess

if len(sys.argv) < 2:
    print("Usage: python yt_audio.py <youtube_url> [wav|mp3]")
    sys.exit(1)

url = sys.argv[1]
fmt = sys.argv[2] if len(sys.argv) > 2 else "wav"  # default wav

# map extensions to ffmpeg audio format args
ext_map = {
    "wav": "wav",
    "mp3": "mp3"
}
if fmt not in ext_map:
    print("Format must be wav or mp3")
    sys.exit(1)

cmd = [
    "yt-dlp",
    "-x", "--audio-format", ext_map[fmt],
    "-o", "%(title)s.%(ext)s",  # output filename
    url
]

subprocess.run(cmd)
