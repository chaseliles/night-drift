# audio/

Generated narration lives here and is **not** committed (each 30-90 minute track is tens of MB).

Create it with the xAI TTS pipeline:

```bash
cp .env.example .env              # add XAI_API_KEY
python tts/cues/generate_cues.py  # short breath/body cue clips -> audio/cues/
python tts/generate.py sample     # quick test -> audio/sample-*.mp3
python tts/generate.py all30      # every session in tts/scripts/ -> audio/<id>-<voice>.mp3
```

File names must match the `neural` paths in `js/sessions.js` (for example `audio/body-soften-female.mp3`).
