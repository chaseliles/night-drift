from __future__ import annotations

import re
from pathlib import Path

OUT = Path(__file__).resolve().parent / "scripts"


def split_speakable(raw: str) -> list[str]:
    """
    Split into speakable units without ever cutting mid-sentence.

    - `|` is an intentional hard break (author-provided).
    - Otherwise split only after . ! ? when the next clause starts a new sentence.
    - Ellipsis (…) is kept inside the sentence (dramatic pause for TTS, not a cut).
    """
    raw = re.sub(r"\s+", " ", (raw or "").strip())
    if not raw:
        return []

    units: list[str] = []
    for piece in raw.split("|"):
        piece = piece.strip()
        if not piece:
            continue
        # Sentence boundary: end punctuation + whitespace + new sentence start
        parts = re.split(r'(?<=[.!?])\s+(?=[A-Z"“‘])', piece)
        for p in parts:
            p = p.strip()
            if p:
                units.append(p)
    return units


# Rotate body/whisper cues after every Nth paragraph (breath-pair every paragraph).
_BODY_CUES = (
    "shoulders",
    "jaw",
    "hands",
    "belly",
    "forehead",
    "limbs",
)


def to_script(
    paragraphs: list[str],
    intro_lines: list[str],
    outro_lines: list[str],
    *,
    use_cues: bool = True,
    body_cue_every: int = 4,
) -> str:
    """
    Build a science narration script.

    Pauses / breath:
    - No mid-sentence cuts (split_speakable only breaks at sentence ends or `|`).
    - No [pause] after every sentence (generate.py already adds a short gap).
    - [pause] only between paragraphs / major sections.
    - After each paragraph: [cue:breath-pair] (or legacy spoken breath if use_cues=False).
    - Every body_cue_every paragraphs: an extra body cue (shoulders, jaw, …).
    - Length comes from content volume, not silence padding (~1100+ speech lines ≈ 90 min).
    """
    lines: list[str] = []

    def add_speech(s: str) -> None:
        s = (s or "").strip()
        if s:
            lines.append(s)

    def add_pause() -> None:
        if lines and lines[-1].lower() not in ("[pause]", "[long-pause]"):
            lines.append("[pause]")

    def add_cue(cue_id: str) -> None:
        lines.append(f"[cue:{cue_id}]")

    for s in intro_lines:
        add_speech(s)
    add_pause()

    body_i = 0
    for pi, para in enumerate(paragraphs, 1):
        for unit in split_speakable(para.replace("\n", " ")):
            add_speech(unit)
        if use_cues:
            add_cue("breath-pair")
            if body_cue_every > 0 and pi % body_cue_every == 0:
                add_cue(_BODY_CUES[body_i % len(_BODY_CUES)])
                body_i += 1
        else:
            add_speech("Breathing in… soft.")
            add_speech("Breathing out… a little longer if you wish.")
        add_pause()

    for s in outro_lines:
        add_speech(s)

    while lines and lines[-1].lower() in ("[pause]", "[long-pause]"):
        lines.pop()
    return "\n".join(lines) + "\n"


def count_speech(t: str) -> int:
    return sum(
        1
        for ln in t.splitlines()
        if ln.strip()
        and ln.strip().lower() not in ("[pause]", "[long-pause]")
        and not ln.strip().lower().startswith("[cue:")
    )


def soft_intro(topic_line: str) -> list[str]:
    """Science tracks start on the science. No welcome, posture, or 'lie however' opener."""
    return []


def soft_outro(whisper_a: str, whisper_b: str, whisper_c: str) -> list[str]:
    return [
        "If the mind wants nothing… that is better still.",
        "Empty space is not a problem to solve.",
        "Empty space is room.",
        "Room for breath.",
        "Room for rest.",
        "The day can dim when attention is switched low.",
        "Windows go dark one by one.",
        "Only a few points of light remain…",
        "and those too… can fade.",
        "Words grow a little quieter now…",
        "after a long true story… not empty padding.",
        "No need to arrive anywhere but here.",
        f"<whisper>{whisper_a}</whisper>",
        f"<whisper>{whisper_b}</whisper>",
        f"<whisper>{whisper_c}</whisper>",
        "You may forget the details and keep only the ease.",
        "That is the point of science told softly at night…",
        "curiosity without strain…",
        "wonder without work…",
        "facts that remain true while you sleep.",
        "<whisper>Rest when you like.</whisper>",
        "<whisper>The story continues.</whisper>",
        "<whisper>You may sleep.</whisper>",
        "Rest.",
        "Rest.",
        "Rest.",
    ]
