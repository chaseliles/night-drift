# Night Drift — voice & script style

Rules for writing and generating session scripts. Apply to **new** sessions and to script edits before the next TTS regen.

## Address the listener as “you”

Always talk to the listener in **second person**.

When guiding breath (or any choice the listener makes), do **not** treat the breath or body as a separate “it”:

| Avoid | Prefer |
| --- | --- |
| Breathing out… a little longer **if it wishes**. | Breathing out… a little longer **if you wish**. |
| Breathing out… **whenever it wants**. | Breathing out… **whenever you want**. |
| …**if it chooses** / **if it wants to**. | …**if you choose** / **if you want to**. |

“It” is fine for objects, thoughts, problems, weather, science subjects — just not as a stand-in for the listener’s agency.

## Session flavors

- **Mind / body quiet** (30-45 min): clear offerings in warm, steady second person; stitched `[cue:...]` breath and body clips are welcome.
- **Back to sleep** (category `wake`): for waking in the night. Whisper tags are welcome and pauses matter; the idea is returning to sleep, not restarting the night.
- **Long "sleepy science"** (about 90 min of spoken substance, not silence padding): soft "you" framing, a breath reminder after paragraphs, no settle-in preamble. Start on the subject.
- **Factual bar (science):** Only established, mainstream ideas. No invented numbers, species, studies, or mechanisms. Hedge emerging topics. Never give medical advice.
- **NEW label:** Sessions sharing the latest `added` date show New.

Voices: `ara` (female) and `leo` (male) by default; `sal` with `en-GB` for science sessions.

## Breath cues

- Keep breath lines optional and light (“if you wish”, “whenever you want”).
- Do not demand matching the guide’s pace.
- Science sessions: prefer fewer automatic breath refrains between paragraphs than body/mind quiet tracks.

## Reusable relax cues (stitch at build)

Short breath/body reminders live in `tts/cues/cues.json` and as MP3s under `audio/cues/{id}-{voice}.mp3` for **ara**, **leo**, and **sal**.

In a session script, insert a cue on its own line:

```text
[cue:shoulders]
[cue:breath-pair]
[cue:jaw]
```

`generate.py` stitches the matching pre-recorded clip for the job’s voice — that line is **not** re-TTS’d. Generate or refresh clips with:

```text
python tts/cues/generate_cues.py
python tts/cues/generate_cues.py --force breath-in
```

**Breath cue wording:** plain only — “Breathe in.” / “Deep breath out.” — no “if you wish” / “whenever you want” commentary.

Known ids: `breath-in`, `breath-in-deep`, `breath-out`, `breath-out-deep`, `breath-pair`, `shoulders`, `jaw`, `hands`, `belly`, `forehead`, `limbs`. No `whisper-rest` (removed). `breath-pair` is “Take a deep breath in,” a real pause, then “Breathe out.” Avoid the word “soften.”

Smoke: after cues exist, `python tts/generate.py cue-stitch-smoke` writes short test MP3s under `audio/_smoke/`.

## After editing scripts

Script text changes do **not** update spoken MP3s until TTS is regenerated. Prefer fixing text first; regenerate audio when ready to deploy new voice takes. Cue MP3s only change when you run `generate_cues.py`.
