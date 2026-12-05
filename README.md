# Night Drift

A calm, installable web app (PWA) of **Grok-voiced wind-down and back-to-sleep sessions**. Scripts are written as plain text with pause, whisper, and cue markup, rendered to audio with the **xAI Text-to-Speech API**, and played in a dark, lock-screen-friendly player with optional ambient sound.

## What's in it

**Player (static web app)**
- Session library with categories, durations, "New" labels, and a Random button
- Female or male guide per session; continues playing with the screen locked (real MP3 tracks plus a keep-awake helper)
- Ambient sound layer, a cues page for previewing breath/body clips, and an offline-capable service worker
- Optional rating/notes feedback posted to a tiny local Python server (`tools/feedback_server.py`)

**TTS pipeline (`tts/`)**
- `generate.py` turns a script into speech, silence, and cue segments, calls `https://api.x.ai/v1/tts` in chunks, stitches the results, and pads each session to its target length (30, 45, or 90 minutes)
- Script markup: `[pause]`, `[long-pause]`, `<soft>`, `<slow>`, `<whisper>`, and `[cue:breath-pair]`, which stitches a pre-recorded clip instead of re-synthesizing it
- `cues/generate_cues.py` builds the reusable breath and body cue clips per voice
- `VOICE-STYLE.md` is the writing guide for new sessions
- `_science_script_lib.py` contains helpers for long-form "sleepy science" scripts

## Run it

```bash
# 1. Generate audio (needs an xAI API key with TTS access)
cp .env.example .env            # then set XAI_API_KEY
pip install requests
python tts/cues/generate_cues.py
python tts/generate.py all30

# 2. Serve the app
python -m http.server 8765
```

Open http://127.0.0.1:8765/. Any static host works; add it to a phone home screen as an app.

## Audio

No audio is committed. The original tracks are 3+ GB of generated MP3s. `audio/README.md` explains how to generate them; output names must match `js/sessions.js`. The repo includes six sample session scripts in `tts/scripts/` and the cue scripts in `tts/cues/scripts/`.

## Layout

| Path | Purpose |
|------|---------|
| `index.html`, `css/`, `js/` | Player UI (`sessions.js` is the library) |
| `cues.html`, `js/cues.js` | Cue preview page |
| `sw.js`, `manifest.json` | PWA offline and install support |
| `tts/` | Script-to-speech pipeline |
| `tools/feedback_server.py` | Optional local feedback receiver |

## License

MIT
