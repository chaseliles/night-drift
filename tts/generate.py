#!/usr/bin/env python3
"""
Generate Night Drift narration with Grok / xAI Text-to-Speech.
Pads each track to TARGET_SECONDS (default 30 minutes) with silence.

Usage:
  python generate.py sample
  python generate.py all30
  python generate.py mind-racing
  python generate.py voices
"""

from __future__ import annotations

import argparse
import io
import os
import re
import subprocess
import sys
import time
import wave
from pathlib import Path

try:
    import requests
except ImportError:
    import subprocess as sp

    sp.check_call([sys.executable, "-m", "pip", "install", "requests", "-q"])
    import requests

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = Path(__file__).resolve().parent / "scripts"
AUDIO = ROOT / "audio"
CUES_AUDIO = AUDIO / "cues"
TTS_URL = "https://api.x.ai/v1/tts"
MAX_CHARS = 14000
TARGET_SECONDS = 30 * 60  # 30 minutes
SAMPLE_RATE = 24000
# Tiny pad around stitched cue clips to avoid clicks
CUE_EDGE_PAD_SEC = 0.2

DEFAULT_FEMALE = "ara"
DEFAULT_MALE = "leo"
# Calm "sleepy science" set: smooth male + warm female, British-leaning phrasing + en-GB
SCIENCE_FEMALE = "ara"
SCIENCE_MALE = "sal"
SCIENCE_LANG = "en-GB"

# Short sample (no pad to 30)
SAMPLE_JOB = {
    "script": "sample.txt",
    "pad": False,
    "outputs": [
        ("sample-female.mp3", DEFAULT_FEMALE),
        ("sample-male.mp3", DEFAULT_MALE),
    ],
}

# Full sessions: pad to 30 minutes
SESSION_JOBS = {
    "mind-racing": {
        "script": "mind-racing-30.txt",
        "pad": True,
        "outputs": [
            ("mind-racing-female.mp3", DEFAULT_FEMALE),
            ("mind-racing-male.mp3", DEFAULT_MALE),
        ],
    },
    "body-soften": {
        "script": "body-soften-30.txt",
        "pad": True,
        "outputs": [
            ("body-soften-female.mp3", DEFAULT_FEMALE),
            ("body-soften-male.mp3", DEFAULT_MALE),
        ],
    },
    "two-am": {
        "script": "two-am-30.txt",
        "pad": True,
        "outputs": [
            ("two-am-female.mp3", DEFAULT_FEMALE),
            ("two-am-male.mp3", DEFAULT_MALE),
        ],
    },
    "breath-release": {
        "script": "breath-release-30.txt",
        "pad": True,
        "outputs": [
            ("breath-release-female.mp3", DEFAULT_FEMALE),
            ("breath-release-male.mp3", DEFAULT_MALE),
        ],
    },
    "night-harbor": {
        "script": "night-harbor-30.txt",
        "pad": True,
        "outputs": [
            ("night-harbor-female.mp3", DEFAULT_FEMALE),
            ("night-harbor-male.mp3", DEFAULT_MALE),
        ],
    },
    "head-to-toes": {
        "script": "head-to-toes-30.txt",
        "pad": True,
        "outputs": [
            ("head-to-toes-female.mp3", DEFAULT_FEMALE),
            ("head-to-toes-male.mp3", DEFAULT_MALE),
        ],
    },
    # Long-form "sleepy science" sessions use the same shape plus
    # "language": SCIENCE_LANG, "style": "science", "minutes": 90.0
}

JOBS = {"sample": SAMPLE_JOB, **SESSION_JOBS}


def load_api_key() -> str:
    key = os.environ.get("XAI_API_KEY", "").strip()
    if key:
        return key
    env_path = ROOT / ".env"
    if env_path.is_file():
        for line in env_path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            if k.strip() == "XAI_API_KEY":
                return v.strip().strip('"').strip("'")
    return ""


def chunk_text(text: str, max_len: int = MAX_CHARS) -> list[str]:
    text = text.strip()
    if len(text) <= max_len:
        return [text]
    chunks: list[str] = []
    parts = text.split("\n\n")
    buf = ""
    for p in parts:
        candidate = (buf + "\n\n" + p).strip() if buf else p
        if len(candidate) <= max_len:
            buf = candidate
        else:
            if buf:
                chunks.append(buf)
            if len(p) <= max_len:
                buf = p
            else:
                for i in range(0, len(p), max_len):
                    chunks.append(p[i : i + max_len])
                buf = ""
    if buf:
        chunks.append(buf)
    return chunks


def synthesize(
    text: str,
    voice_id: str,
    api_key: str,
    speed: float = 0.85,
    language: str = "en",
) -> bytes:
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    # WAV is easier to pad with silence
    payload = {
        "text": text,
        "voice_id": voice_id,
        "language": language or "en",
        "speed": speed,
        "output_format": {
            "codec": "wav",
            "sample_rate": SAMPLE_RATE,
        },
    }
    last_err = None
    for attempt in range(5):
        try:
            r = requests.post(TTS_URL, headers=headers, json=payload, timeout=600)
        except requests.RequestException as e:
            last_err = f"TTS network: {e}"
            wait = 2 ** attempt
            print(f"    retry in {wait}s ({last_err[:120]})")
            time.sleep(wait)
            continue
        if r.status_code == 200 and r.content and len(r.content) >= 100:
            return r.content
        last_err = f"TTS HTTP {r.status_code}: {r.text[:400]}"
        if r.status_code in (429, 500, 503):
            wait = 2 ** attempt
            print(f"    retry in {wait}s ({last_err[:80]})")
            time.sleep(wait)
            continue
        raise RuntimeError(last_err)
    raise RuntimeError(last_err or "TTS failed")


def read_wav_pcm(data: bytes) -> tuple[int, int, int, bytes]:
    """Return sample_rate, channels, sample_width, pcm_frames."""
    with wave.open(io.BytesIO(data), "rb") as w:
        return w.getframerate(), w.getnchannels(), w.getsampwidth(), w.readframes(w.getnframes())


def write_wav(path: Path, rate: int, channels: int, width: int, pcm: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(width)
        w.setframerate(rate)
        w.writeframes(pcm)


def silent_pcm(seconds: float, rate: int, channels: int, width: int) -> bytes:
    n = int(seconds * rate)
    return b"\x00" * (n * channels * width)


def wav_duration_seconds(pcm: bytes, rate: int, channels: int, width: int) -> float:
    if rate <= 0 or channels <= 0 or width <= 0:
        return 0.0
    frames = len(pcm) // (channels * width)
    return frames / float(rate)


def pad_pcm_to(
    pcm: bytes, rate: int, channels: int, width: int, target_sec: float
) -> bytes:
    dur = wav_duration_seconds(pcm, rate, channels, width)
    if dur >= target_sec:
        return pcm
    return pcm + silent_pcm(target_sec - dur, rate, channels, width)


def find_ffmpeg() -> str | None:
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        pass
    for candidate in ("ffmpeg", r"C:\ffmpeg\bin\ffmpeg.exe"):
        try:
            subprocess.run([candidate, "-version"], capture_output=True, check=True)
            return candidate
        except Exception:
            continue
    return None


def wav_bytes_to_mp3(wav_path: Path, mp3_path: Path) -> bool:
    """Convert WAV → MP3 via ffmpeg (bundled imageio-ffmpeg if available)."""
    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        return False
    subprocess.run(
        [
            ffmpeg,
            "-y",
            "-i",
            str(wav_path),
            "-codec:a",
            "libmp3lame",
            "-b:a",
            "128k",
            str(mp3_path),
        ],
        capture_output=True,
        check=True,
    )
    return True


_CUE_RE = re.compile(r"^\[cue:([a-z0-9\-]+)\]$", re.IGNORECASE)


def parse_script_segments(
    text: str, style: str = "sleep"
) -> list[tuple[str, float | str]]:
    """
    Turn script into ('speech', text), ('silence', seconds), and ('cue', id) segments.
    Grok [pause] tags are short, so we insert real silence.
    [cue:id] inserts a pre-recorded clip from audio/cues/{id}-{voice}.mp3 at stitch time.

    style=sleep  — long, growing gaps (body / mind wind-down)
    style=science — short steady gaps (lecture-like sleepy science)
    """
    text = text.replace("\r\n", "\n")
    parts = re.split(r"(\[(?:long-pause|pause)\])", text, flags=re.IGNORECASE)
    segments: list[tuple[str, float | str]] = []
    speech_count = 0
    science = style == "science"

    def after_speech_gap() -> None:
        nonlocal speech_count
        speech_count += 1
        if science:
            gap = 0.55
        else:
            t = min(1.0, speech_count / 50.0)
            gap = 4.0 + t * 6.0
        segments.append(("silence", gap))

    for part in parts:
        if not part or not part.strip():
            continue
        low = part.strip().lower()
        if low == "[pause]":
            # Science: short section break only. Sleep: long rest.
            segments.append(("silence", 1.2 if science else 5.0))
            continue
        if low == "[long-pause]":
            segments.append(("silence", 2.5 if science else 12.0))
            continue

        lines = [ln.strip() for ln in part.split("\n") if ln.strip()]
        for ln in lines:
            cue_m = _CUE_RE.match(ln)
            if cue_m:
                segments.append(("cue", cue_m.group(1).lower()))
                after_speech_gap()
                continue
            if re.fullmatch(r"\[.*?\]", ln):
                continue
            segments.append(("speech", ln))
            after_speech_gap()

    return segments


def cue_path_for(cue_id: str, voice_id: str) -> Path:
    return CUES_AUDIO / f"{cue_id}-{voice_id}.mp3"


def load_cue_pcm(
    cue_id: str, voice_id: str, rate: int, channels: int, width: int
) -> bytes:
    """Decode audio/cues/{id}-{voice}.mp3 to PCM matching session WAV params."""
    path = cue_path_for(cue_id, voice_id)
    if not path.is_file():
        raise FileNotFoundError(
            f"Missing cue clip {path.name}. Run: python cues/generate_cues.py {cue_id}"
        )
    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        raise RuntimeError("ffmpeg required to stitch cue MP3s into sessions")
    # Decode to s16le mono at session sample rate
    cmd = [
        ffmpeg,
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(path),
        "-f",
        "s16le",
        "-acodec",
        "pcm_s16le",
        "-ac",
        str(channels),
        "-ar",
        str(rate),
        "pipe:1",
    ]
    proc = subprocess.run(cmd, capture_output=True, check=False)
    if proc.returncode != 0 or not proc.stdout:
        err = (proc.stderr or b"").decode("utf-8", errors="replace")[:300]
        raise RuntimeError(f"ffmpeg failed decoding {path.name}: {err}")
    # sample_width must be 2 for s16le
    if width != 2:
        raise RuntimeError(f"cue stitch expects 16-bit PCM (width=2), got {width}")
    return proc.stdout


def generate_file(
    script_path: Path,
    out_mp3: Path,
    voice_id: str,
    api_key: str,
    pad: bool,
    target_sec: float = TARGET_SECONDS,
    language: str = "en",
    style: str = "sleep",
) -> Path:
    text = script_path.read_text(encoding="utf-8")
    print(f"  Voice: {voice_id}  language: {language}  style: {style}")
    print(f"  Script: {script_path.name} ({len(text)} chars)")
    print(f"  Target: {'%.0f min' % (target_sec / 60) if pad else 'natural length'}")

    pcm_all = b""
    rate = SAMPLE_RATE
    channels = 1
    width = 2
    # Science closer to lecture pace; sleep stays slower
    tts_speed = 0.92 if style == "science" else 0.82

    if pad:
        segments = parse_script_segments(text, style=style)
        speech_bits = [s for s in segments if s[0] == "speech"]
        cue_bits = [s for s in segments if s[0] == "cue"]
        print(
            f"  Segments: {len(speech_bits)} spoken + {len(cue_bits)} cues + silence gaps"
        )
        for i, (kind, val) in enumerate(segments, 1):
            if kind == "silence":
                sec = float(val)
                pcm_all += silent_pcm(sec, rate, channels, width)
                continue
            if kind == "cue":
                cue_id = str(val)
                print(f"  … line {i}/{len(segments)}: [cue:{cue_id}] ({voice_id})")
                if CUE_EDGE_PAD_SEC > 0:
                    pcm_all += silent_pcm(CUE_EDGE_PAD_SEC, rate, channels, width)
                pcm = load_cue_pcm(cue_id, voice_id, rate, channels, width)
                pcm_all += pcm
                if CUE_EDGE_PAD_SEC > 0:
                    pcm_all += silent_pcm(CUE_EDGE_PAD_SEC, rate, channels, width)
                dur = wav_duration_seconds(pcm_all, rate, channels, width)
                print(f"    total {dur / 60:.1f} min (stitched cue)")
                continue
            # speech
            line = str(val)
            # Keep soft/slow wrappers if present in line; otherwise light wrap
            if "<soft>" not in line and "<slow>" not in line and "<whisper>" not in line:
                if style == "science":
                    speak = f"<soft>{line}</soft>"
                else:
                    speak = f"<soft><slow>{line}</slow></soft>"
            else:
                speak = line
            preview = line[:60] + ("…" if len(line) > 60 else "")
            # Windows consoles may be cp1252; never crash progress logs on Unicode
            safe = preview.encode(sys.stdout.encoding or "utf-8", errors="replace").decode(
                sys.stdout.encoding or "utf-8", errors="replace"
            )
            print(f"  … line {i}/{len(segments)}: {safe}")
            data = synthesize(speak, voice_id, api_key, speed=tts_speed, language=language)
            try:
                rate, channels, width, pcm = read_wav_pcm(data)
            except Exception as e:
                raise RuntimeError(f"Bad WAV from TTS: {e}") from e
            pcm_all += pcm
            dur = wav_duration_seconds(pcm_all, rate, channels, width)
            print(f"    total {dur / 60:.1f} min")
            time.sleep(0.25)
    else:
        # Short sample: one shot
        chunks = chunk_text(text)
        for i, chunk in enumerate(chunks, 1):
            print(f"  … chunk {i}/{len(chunks)}")
            data = synthesize(chunk, voice_id, api_key, language=language)
            rate, channels, width, pcm = read_wav_pcm(data)
            pcm_all += pcm

    spoken = wav_duration_seconds(pcm_all, rate, channels, width)
    print(f"  Guide+gaps length: {spoken / 60:.1f} min ({spoken:.0f}s)")

    if pad:
        pcm_all = pad_pcm_to(pcm_all, rate, channels, width, target_sec)
        print(f"  Padded to {target_sec / 60:.0f} min total")

    wav_path = out_mp3.with_suffix(".wav")
    write_wav(wav_path, rate, channels, width, pcm_all)
    print(f"  Wrote {wav_path} ({wav_path.stat().st_size / 1e6:.1f} MB)")

    try:
        if wav_bytes_to_mp3(wav_path, out_mp3):
            print(f"  Converted to {out_mp3} ({out_mp3.stat().st_size / 1e6:.1f} MB)")
            try:
                wav_path.unlink()
            except OSError:
                pass
            return out_mp3
    except Exception as e:
        print(f"  ffmpeg convert skipped/failed ({e}); keeping WAV")

    final = out_mp3.with_suffix(".wav")
    if final != wav_path:
        final.write_bytes(wav_path.read_bytes())
    print(f"  Using WAV for playback: {final}")
    return final


def list_voices(api_key: str) -> None:
    r = requests.get(
        "https://api.x.ai/v1/tts/voices",
        headers={"Authorization": f"Bearer {api_key}"},
        timeout=60,
    )
    print(r.status_code, r.text[:2000])


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "job",
        nargs="?",
        default="all30",
        help="sample | all30 | session-id | voices",
    )
    parser.add_argument("--female-voice", default=None, help="Override female voice id")
    parser.add_argument("--male-voice", default=None, help="Override male voice id")
    parser.add_argument("--language", default=None, help="Override TTS language (e.g. en, en-GB)")
    parser.add_argument("--minutes", type=float, default=30.0, help="Pad length for full sessions")
    parser.add_argument(
        "--only",
        choices=["male", "female"],
        default=None,
        help="Render only outputs whose filename contains this voice",
    )
    args = parser.parse_args()

    api_key = load_api_key()
    if not api_key:
        print("No API key. Set XAI_API_KEY in .env (or run tts/set-api-key.ps1) first.")
        return 1

    if args.job == "voices":
        list_voices(api_key)
        return 0

    if args.job == "all30":
        job_names = list(SESSION_JOBS.keys())
    elif args.job == "all":
        job_names = ["sample"] + list(SESSION_JOBS.keys())
    elif args.job in JOBS:
        job_names = [args.job]
    else:
        print(f"Unknown job: {args.job}")
        print("Known:", ", ".join(["sample", "all30"] + list(SESSION_JOBS.keys())))
        return 1

    results = []

    for job_name in job_names:
        job = JOBS[job_name]
        script_path = SCRIPTS / job["script"]
        if not script_path.is_file():
            print(f"Missing script: {script_path}")
            return 1
        print(f"\n========== {job_name} ==========")
        job_lang = args.language or job.get("language") or "en"
        job_style = str(job.get("style") or "sleep")
        # Per-job minutes (e.g. science 90) unless CLI --minutes differs from default
        # and was explicitly meant as override: use job minutes when set.
        job_minutes = float(job.get("minutes") or args.minutes)
        if args.minutes != 30.0:
            job_minutes = float(args.minutes)
        target = max(60.0, job_minutes * 60.0) if job.get("pad") else 0.0
        for filename, voice in job["outputs"]:
            if args.only and f"-{args.only}" not in filename:
                print(f"  skip {filename} (--only {args.only})")
                continue
            if "female" in filename and args.female_voice:
                voice = args.female_voice
            elif "male" in filename and args.male_voice:
                voice = args.male_voice
            out = AUDIO / filename
            try:
                path = generate_file(
                    script_path,
                    out,
                    voice,
                    api_key,
                    pad=bool(job.get("pad")),
                    target_sec=target if job.get("pad") else 0,
                    language=str(job_lang),
                    style=job_style,
                )
                results.append(path)
            except Exception as e:
                print(f"  FAILED {filename} ({voice}): {e}")
                return 1

    print("\n===== ALL DONE =====")
    for p in results:
        print(f"  {p} ({p.stat().st_size / 1e6:.1f} MB)")
    print("\nDone. Audio is in the audio/ folder.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
