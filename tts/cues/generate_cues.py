#!/usr/bin/env python3
"""
Generate reusable relax-cue MP3s (ara / leo / sal) into audio/cues/.

Usage:
  python cues/generate_cues.py           # missing only
  python cues/generate_cues.py --force   # regenerate all
  python cues/generate_cues.py breath-in shoulders
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

# Allow `python cues/generate_cues.py` from tts/ or repo root
TTS_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TTS_DIR))

from generate import (  # noqa: E402
    AUDIO,
    find_ffmpeg,
    load_api_key,
    read_wav_pcm,
    silent_pcm,
    synthesize,
    wav_bytes_to_mp3,
    wav_duration_seconds,
    write_wav,
)

CUES_DIR = Path(__file__).resolve().parent
CUES_JSON = CUES_DIR / "cues.json"
OUT_DIR = AUDIO / "cues"
SCRIPTS_DIR = CUES_DIR / "scripts"


def wrap_text(text: str, wrap: str) -> str:
    text = (text or "").strip()
    if wrap == "whisper":
        # One whisper block; keep internal newlines as brief pauses via "…"
        flat = " ".join(ln.strip() for ln in text.splitlines() if ln.strip())
        return f"<whisper>{flat}</whisper>"
    if wrap == "plain":
        return text
    # soft-slow: wrap each non-empty line
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    if not lines:
        return text
    if len(lines) == 1:
        return f"<soft><slow>{lines[0]}</slow></soft>"
    return "\n".join(f"<soft><slow>{ln}</slow></soft>" for ln in lines)


def load_registry() -> dict:
    return json.loads(CUES_JSON.read_text(encoding="utf-8"))


def sync_scripts(registry: dict) -> None:
    SCRIPTS_DIR.mkdir(parents=True, exist_ok=True)
    for cue in registry["cues"]:
        path = SCRIPTS_DIR / f"{cue['id']}.txt"
        path.write_text(cue["text"].rstrip() + "\n", encoding="utf-8")


def cue_mp3_path(cue_id: str, voice: str) -> Path:
    return OUT_DIR / f"{cue_id}-{voice}.mp3"


def cue_parts(text: str, wrap: str) -> list[tuple[str, str | float]]:
    """Split cue text on [pause] lines so breath-in and breath-out are not rushed together."""
    parts: list[tuple[str, str | float]] = []
    buf: list[str] = []

    def flush() -> None:
        chunk = "\n".join(buf).strip()
        if chunk:
            parts.append(("speech", wrap_text(chunk, wrap)))
        buf.clear()

    for ln in (text or "").splitlines():
        if ln.strip().lower() == "[pause]":
            flush()
            parts.append(("pause", 0))
        else:
            buf.append(ln)
    flush()
    return parts or [("speech", wrap_text(text, wrap))]


def generate_one(
    cue: dict,
    voice: str,
    api_key: str,
    *,
    force: bool,
    language: str,
) -> Path | None:
    out = cue_mp3_path(cue["id"], voice)
    if out.is_file() and not force:
        print(f"  skip {out.name} (exists)")
        return out

    wrap = cue.get("wrap") or "soft-slow"
    pause_sec = float(cue.get("pauseSeconds") or 2.8)
    parts = cue_parts(cue["text"], wrap)
    print(f"  TTS {cue['id']} / {voice}: {len(parts)} part(s)")
    pcm = b""
    rate = channels = width = None
    for kind, val in parts:
        if kind == "pause":
            if rate is None:
                continue
            pcm += silent_pcm(float(val or pause_sec), rate, channels, width)
            continue
        data = synthesize(str(val), voice, api_key, speed=0.78, language=language)
        rate, channels, width, piece = read_wav_pcm(data)
        pcm += piece
    if not pcm or rate is None:
        raise RuntimeError(f"empty cue {cue['id']}")
    dur = wav_duration_seconds(pcm, rate, channels, width)
    wav_path = out.with_suffix(".wav")
    write_wav(wav_path, rate, channels, width, pcm)
    if wav_bytes_to_mp3(wav_path, out):
        try:
            wav_path.unlink()
        except OSError:
            pass
    else:
        print(f"  WARNING: mp3 convert failed; left {wav_path.name}")
        return wav_path
    print(f"  wrote {out.name} ({dur:.1f}s)")
    time.sleep(0.2)
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate Night Drift relax cue clips")
    parser.add_argument("ids", nargs="*", help="Optional cue ids (default: all)")
    parser.add_argument("--force", action="store_true", help="Regenerate even if file exists")
    parser.add_argument("--language", default="en", help="TTS language (default en)")
    parser.add_argument(
        "--voices",
        default=None,
        help="Comma list of voices (default: from cues.json)",
    )
    args = parser.parse_args()

    if not find_ffmpeg():
        print("WARNING: ffmpeg not found — WAV may be kept instead of MP3")

    api_key = load_api_key()
    if not api_key:
        print("No API key. Set XAI_API_KEY in .env (or run tts/set-api-key.ps1) first.")
        return 1

    registry = load_registry()
    sync_scripts(registry)
    voices = (
        [v.strip() for v in args.voices.split(",") if v.strip()]
        if args.voices
        else list(registry.get("voices") or ["ara", "leo", "sal"])
    )
    wanted = set(args.ids) if args.ids else None
    cues = [c for c in registry["cues"] if wanted is None or c["id"] in wanted]
    if wanted:
        missing = wanted - {c["id"] for c in cues}
        if missing:
            print("Unknown cue ids:", ", ".join(sorted(missing)))
            return 1

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    print(f"Cues → {OUT_DIR}")
    print(f"Voices: {', '.join(voices)}  ({len(cues)} cues)")

    made = 0
    for cue in cues:
        for voice in voices:
            path = generate_one(
                cue, voice, api_key, force=args.force, language=args.language
            )
            if path:
                made += 1

    print(f"Done. {made} files touched/present.")
    # Duration table
    print("\nDurations:")
    for cue in cues:
        for voice in voices:
            p = cue_mp3_path(cue["id"], voice)
            if not p.is_file():
                print(f"  MISSING {p.name}")
                continue
            # quick size-based note; exact duration needs decode
            print(f"  {p.name:28} {p.stat().st_size / 1024:.1f} KB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
