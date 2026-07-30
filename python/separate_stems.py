#!/usr/bin/env python3

from pathlib import Path
import subprocess
import os
import argparse

def separate_demucs(inp, out="stems_demucs", device="cpu", model="htdemucs"):
    p = Path(inp)
    src = str(p)

    if p.suffix.lower() in [".mp3", ".flac"]:  # convert to wav for consistency
        src = str(p.with_suffix(".wav"))
        subprocess.run(["ffmpeg", "-y", "-i", inp, "-ac", "2", "-ar", "44100", src], check=True)

    os.makedirs(out, exist_ok=True)
    env = dict(os.environ, TORCHAUDIO_AUDIO_IO_BACKEND="SoundFile")  # key line
    subprocess.run(["demucs", "-d", device, "-n", model, "-o", out, src], check=True, env=env)

def main():
    parser = argparse.ArgumentParser(description="Separate audio stems using Demucs")
    parser.add_argument("input_file", help="Path to the audio file to separate")
    parser.add_argument("--outdir", help="Output directory for stems (optional)")
    parser.add_argument("--device", default="cpu", help="Device to use (cpu/cuda)")
    parser.add_argument("--model", default="htdemucs", help="Demucs model to use")

    args = parser.parse_args()

    input_path = Path(args.input_file)
    if not input_path.exists():
        print(f"Error: Input file '{args.input_file}' does not exist")
        return 1

    # Generate output directory name from input filename if not specified
    if args.outdir:
        output_dir = args.outdir
    else:
        output_dir = f"{input_path.stem}_stems"

    print(f"Separating stems from: {args.input_file}")
    print(f"Output directory: {output_dir}")

    try:
        separate_demucs(args.input_file, out=output_dir, device=args.device, model=args.model)
        print(f"Stems successfully saved to: {output_dir}")
    except subprocess.CalledProcessError as e:
        print(f"Error during separation: {e}")
        return 1
    except Exception as e:
        print(f"Unexpected error: {e}")
        return 1

    return 0

if __name__ == "__main__":
    exit(main())
